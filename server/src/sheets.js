// Two-way sync between the local store and the Google Sheet.
//  - App edits are written to the sheet ~1.5 s later.
//  - The sheet is re-read every SYNC_INTERVAL_SEC; rows edited there flow into the app.
//  - Rows are matched by the ID column. Rows added in the sheet without an ID get one.
import fs from 'node:fs';
import path from 'node:path';
import { google } from 'googleapis';
import { config, PROJECT_COLS, TASK_COLS, RULE_COLS, SETTING_COLS, PROJECT_MAP, TASK_MAP, RULE_MAP } from './config.js';
import { store, normalizeTask, sheetTabName } from './store.js';
import { normDateCell } from './schedule.js';

let api = null;
export const syncState = { enabled: false, status: 'offline', lastPull: null, lastPush: null, error: null };

const q = (tab) => `'${tab.replace(/'/g, "''")}'`;
const colLetter = (n) => { let s = ''; for (n++; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const iso = () => new Date().toISOString();

/** Test hook: use an in-memory Sheets API. */
export function useApi(fake) { api = fake; syncState.enabled = true; }

export async function initSheets() {
  if (!config.sheetId) { syncState.status = 'local only (no SHEET_ID)'; return false; }
  if (!fs.existsSync(config.credentials)) {
    // Accept a key saved under another name (e.g. "service-account.json.json" when Windows hides extensions)
    const dir = path.dirname(config.credentials);
    const found = fs.existsSync(dir) && fs.readdirSync(dir).find((f) => /\.json$/i.test(f) && /"type"\s*:\s*"service_account"/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
    if (!found) { syncState.status = `local only (missing ${config.credentials})`; return false; }
    console.log(`[sheets] using key file ${found}`);
    config.credentials = path.join(dir, found);
  }
  const auth = new google.auth.GoogleAuth({ keyFile: config.credentials, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  api = google.sheets({ version: 'v4', auth });
  syncState.enabled = true; syncState.status = 'connecting';
  return true;
}

function rowsToObjects(values = [], map) {
  const [head = [], ...rows] = values;
  const idx = head.map((h) => map[String(h).trim()]);
  return rows.map((r, i) => {
    const o = { _row: i + 2 };
    idx.forEach((field, c) => { if (field) o[field] = r[c] ?? ''; });
    return o;
  });
}
function objectToRow(o, cols, map) { return cols.map((c) => { const v = o[map[c]]; return v === undefined || v === null ? '' : v; }); }
const FIELDS_T = Object.values(TASK_MAP).filter((f) => f !== 'updatedAt' && f !== 'id');
const FIELDS_P = Object.values(PROJECT_MAP).filter((f) => !['updatedAt', 'id', 'tab'].includes(f));
const same = (a, b, fields) => fields.every((f) => String(a[f] ?? '').trim() === String(b[f] ?? '').trim());

async function meta() {
  const r = await api.spreadsheets.get({ spreadsheetId: config.sheetId, fields: 'sheets.properties(sheetId,title)' });
  return Object.fromEntries(r.data.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
}

// ------------------------------------------------------------------ pull
export async function pull() {
  const tabs = await meta();
  const db = store.db;
  const ranges = [`Projects!A1:Z`, `${q('Reminder Rules')}!A1:Z`, `Settings!A1:C`];
  const projectTabs = [];
  const res1 = await api.spreadsheets.values.batchGet({ spreadsheetId: config.sheetId, ranges: ranges.filter((r) => tabs[r.split('!')[0].replace(/'/g, '')] !== undefined),
    valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
  const byRange = {}; for (const vr of res1.data.valueRanges || []) byRange[vr.range.split('!')[0].replace(/'/g, '')] = vr.values;
  let changed = false;

  // projects
  if (byRange.Projects) {
    const sheetProjects = rowsToObjects(byRange.Projects, PROJECT_MAP).filter((p) => String(p.name || '').trim() || p.id);
    const seen = new Set();
    for (const sp of sheetProjects) {
      for (const k of ['startDate', 'targetDate']) sp[k] = normDateCell(sp[k]);
      if (!sp.id) { // added in the sheet
        const p = store.createProject({ ...strip(sp) }); seen.add(p.id); changed = true;
        store.dirty.projects.delete(p.id); store.dirty.idWrites.push({ tab: 'Projects', row: sp._row, id: p.id, tabName: p.tab }); continue;
      }
      seen.add(sp.id);
      const local = store.project(sp.id);
      if (!local) { db.projects.push({ ...strip(sp), id: sp.id, tab: sp.tab || sheetTabName(sp.name, db.projects), updatedAt: iso() }); changed = true; continue; }
      if (store.dirty.projects.has(sp.id)) continue;
      if (!same(local, sp, FIELDS_P)) { Object.assign(local, strip(sp), { tab: local.tab, updatedAt: iso() }); changed = true; }
    }
    const pendingDeletes = new Set(store.dirty.deletedProjects.map((d) => d.id));
    for (const p of [...db.projects]) if (!seen.has(p.id) && !store.dirty.projects.has(p.id) && !pendingDeletes.has(p.id)) {
      db.projects = db.projects.filter((x) => x.id !== p.id); db.tasks = db.tasks.filter((t) => t.projectId !== p.id); changed = true;
    }
  }
  // rules + settings (sheet is the source of truth unless edited locally)
  if (byRange['Reminder Rules'] && !store.dirty.rules) {
    const rules = rowsToObjects(byRange['Reminder Rules'], RULE_MAP).filter((r) => r.severity).map(strip);
    if (JSON.stringify(rules) !== JSON.stringify(db.rules.map(strip))) { db.rules = rules; changed = true; }
  }
  if (byRange.Settings && !store.dirty.settings) {
    const s = {}; for (const [k, v] of (byRange.Settings || []).slice(1)) if (k) s[String(k).trim()] = typeof v === 'number' && v < 1 ? fracToTime(v) : String(v ?? '');
    if (Object.entries(s).some(([k, v]) => String(db.settings[k] ?? '') !== v)) { db.settings = { ...db.settings, ...s }; changed = true; }
  }

  // tasks, one tab per project
  for (const p of db.projects) if (tabs[p.tab] !== undefined) projectTabs.push(p);
  if (projectTabs.length) {
    const res2 = await api.spreadsheets.values.batchGet({ spreadsheetId: config.sheetId, ranges: projectTabs.map((p) => `${q(p.tab)}!A1:Z`),
      valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
    const pendingDeletes = new Set(store.dirty.deletedTasks.map((d) => d.id));
    (res2.data.valueRanges || []).forEach((vr, i) => {
      const p = projectTabs[i];
      const rows = rowsToObjects(vr.values, TASK_MAP).filter((t) => String(t.title || '').trim() || t.id);
      const seen = new Set();
      for (const st of rows) {
        normalizeTask(st);
        if (!st.id) {
          const t = store.createTask(p.id, strip(st)); seen.add(t.id); changed = true;
          store.dirty.tasks.delete(t.id); store.dirty.idWrites.push({ tab: p.tab, row: st._row, id: t.id }); continue;
        }
        seen.add(st.id);
        const local = store.task(st.id);
        if (!local) { db.tasks.push({ ...strip(st), id: st.id, projectId: p.id, updatedAt: st.updatedAt || iso() }); changed = true; continue; }
        if (store.dirty.tasks.has(st.id)) continue;
        if (!same(local, st, FIELDS_T)) {
          const completedInSheet = (st.status === 'Done' && local.status !== 'Done') || (st.lastDone && st.lastDone !== local.lastDone);
          Object.assign(local, strip(st), { updatedAt: iso() }); changed = true;
          if (completedInSheet) store.logCompletion(local, 'sheet');
        }
      }
      for (const t of db.tasks.filter((t) => t.projectId === p.id)) {
        if (!seen.has(t.id) && !store.dirty.tasks.has(t.id) && !pendingDeletes.has(t.id)) { db.tasks = db.tasks.filter((x) => x.id !== t.id); changed = true; }
      }
    });
  }
  // a project whose tab is missing gets one on the next push
  for (const p of db.projects) if (tabs[p.tab] === undefined) store.dirty.projects.add(p.id);

  syncState.lastPull = iso(); syncState.status = 'synced'; syncState.error = null;
  if (changed) store.changed('sync', {});
  return changed;
}

// ------------------------------------------------------------------ push
export async function push() {
  const d = store.dirty;
  if (!d.idWrites.length && !d.projects.size && !d.tasks.size && !d.deletedTasks.length && !d.deletedProjects.length && !d.rules && !d.settings) return false;
  let tabs = await meta();
  const db = store.db;
  const snapshot = { idWrites: [...d.idWrites], projects: [...d.projects], tasks: [...d.tasks], deletedTasks: [...d.deletedTasks], deletedProjects: [...d.deletedProjects], rules: d.rules, settings: d.settings };

  // 1. create missing tabs
  const newTabs = snapshot.projects.map((id) => store.project(id)).filter((p) => p && tabs[p.tab] === undefined);
  if (newTabs.length) {
    await api.spreadsheets.batchUpdate({ spreadsheetId: config.sheetId, requestBody: { requests: newTabs.map((p) => ({ addSheet: { properties: { title: p.tab, gridProperties: { frozenRowCount: 1 } } } })) } });
    await api.spreadsheets.values.batchUpdate({ spreadsheetId: config.sheetId, requestBody: { valueInputOption: 'RAW', data: newTabs.map((p) => ({ range: `${q(p.tab)}!A1`, values: [TASK_COLS] })) } });
    tabs = await meta();
  }

  // 2. read ID columns once
  const idCols = {};
  const needTabs = new Set(['Projects']);
  for (const id of snapshot.tasks) { const t = store.task(id); const p = t && store.project(t.projectId); if (p) needTabs.add(p.tab); }
  for (const x of snapshot.deletedTasks) { const p = store.project(x.projectId); if (p) needTabs.add(p.tab); }
  for (const w of snapshot.idWrites) needTabs.add(w.tab);
  const tabList = [...needTabs].filter((t) => tabs[t] !== undefined);
  const idsRes = await api.spreadsheets.values.batchGet({ spreadsheetId: config.sheetId, ranges: tabList.map((t) => `${q(t)}!A:A`) });
  (idsRes.data.valueRanges || []).forEach((vr, i) => { idCols[tabList[i]] = (vr.values || []).map((r) => String(r[0] ?? '')); });

  const data = []; const appends = {};
  // IDs for rows that were typed straight into the sheet
  for (const w of snapshot.idWrites) {
    data.push({ range: `${q(w.tab)}!A${w.row}`, values: [[w.id]] });
    if (w.tabName) data.push({ range: `Projects!K${w.row}`, values: [[w.tabName]] });
    if (idCols[w.tab]) idCols[w.tab][w.row - 1] = w.id;
  }
  const upsert = (tab, id, row, cols) => {
    const ids = idCols[tab] || (idCols[tab] = ['ID']);
    const r = ids.indexOf(id);
    if (r >= 0) data.push({ range: `${q(tab)}!A${r + 1}:${colLetter(cols.length - 1)}${r + 1}`, values: [row] });
    else { (appends[tab] ||= []).push(row); ids.push(id); }
  };
  for (const id of snapshot.projects) { const p = store.project(id); if (p) upsert('Projects', id, objectToRow(p, PROJECT_COLS, PROJECT_MAP), PROJECT_COLS); }
  for (const id of snapshot.tasks) {
    const t = store.task(id); const p = t && store.project(t.projectId); if (!p) continue;
    upsert(p.tab, id, objectToRow(t, TASK_COLS, TASK_MAP), TASK_COLS);
  }
  if (snapshot.rules) data.push({ range: `${q('Reminder Rules')}!A1:F${db.rules.length + 20}`, values: [RULE_COLS, ...db.rules.map((r) => objectToRow(r, RULE_COLS, RULE_MAP)), ...Array(19).fill(Array(6).fill(''))] });
  if (snapshot.settings) data.push({ range: `Settings!A2:B${Object.keys(db.settings).length + 1}`, values: Object.entries(db.settings) });

  if (data.length) await api.spreadsheets.values.batchUpdate({ spreadsheetId: config.sheetId, requestBody: { valueInputOption: 'USER_ENTERED', data } });
  for (const [tab, rows] of Object.entries(appends)) {
    await api.spreadsheets.values.append({ spreadsheetId: config.sheetId, range: `${q(tab)}!A1`, valueInputOption: 'USER_ENTERED', insertDataOption: 'INSERT_ROWS', requestBody: { values: rows } });
  }

  // 3. deletions (bottom-up so row numbers stay valid)
  const dels = [];
  for (const x of snapshot.deletedTasks) { const p = store.project(x.projectId); const tab = p?.tab; const r = tab ? (idCols[tab] || []).indexOf(x.id) : -1; if (r > 0) dels.push({ sheetId: tabs[tab], r }); }
  for (const x of snapshot.deletedProjects) { const r = (idCols.Projects || []).indexOf(x.id); if (r > 0) dels.push({ sheetId: tabs.Projects, r }); }
  dels.sort((a, b) => b.r - a.r);
  if (dels.length) await api.spreadsheets.batchUpdate({ spreadsheetId: config.sheetId, requestBody: { requests: dels.map(({ sheetId, r }) => ({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: r, endIndex: r + 1 } } })) } });

  // clear only what we pushed (edits made meanwhile stay dirty)
  d.idWrites = d.idWrites.slice(snapshot.idWrites.length);
  snapshot.projects.forEach((id) => d.projects.delete(id));
  snapshot.tasks.forEach((id) => d.tasks.delete(id));
  d.deletedTasks = d.deletedTasks.slice(snapshot.deletedTasks.length);
  d.deletedProjects = d.deletedProjects.slice(snapshot.deletedProjects.length);
  if (snapshot.rules) d.rules = false; if (snapshot.settings) d.settings = false;
  syncState.lastPush = iso();
  return true;
}

function strip(o) { const { _row, ...rest } = o; return rest; }
function fracToTime(f) { const m = Math.round(f * 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

// ------------------------------------------------------------------ loop
let busy = false, pushTimer = null;
async function cycle(kind) {
  if (!syncState.enabled || busy) return;
  busy = true; syncState.status = 'syncing';
  try { await push(); if (kind === 'full') await pull(); syncState.status = 'synced'; }
  catch (e) { syncState.status = 'error'; syncState.error = e?.errors?.[0]?.message || e.message; console.error('[sheets]', syncState.error); }
  finally { busy = false; store.emit('sync-state', { ...syncState }); }
}
export function requestPush() { clearTimeout(pushTimer); pushTimer = setTimeout(() => cycle('push'), 1500); }
export function syncNow() { return cycle('full'); }
export function startSync() {
  if (!syncState.enabled) return;
  cycle('full');
  setInterval(() => cycle('full'), config.syncIntervalSec * 1000);
}
