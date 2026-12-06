// Exercises two-way sync against an in-memory fake of the Google Sheets API.
// Run: node test/sync.test.js   (uses a throwaway data folder)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sbk-'));
const { config } = await import('../src/config.js');
config.dataDir = tmp;
const { store } = await import('../src/store.js');
const { useApi, pull, push } = await import('../src/sheets.js');
const { TASK_COLS, PROJECT_COLS } = await import('../src/config.js');

// ---- fake sheet
const tabs = { Projects: [PROJECT_COLS, ...store.db.projects.map((p) => PROJECT_COLS.map((c) => ({ ID: p.id, Project: p.name, Category: p.category, Status: 'Active', Priority: 'Medium', Owner: 'Raja', Color: p.color, Tab: p.tab }[c] ?? '')))],
  'Reminder Rules': [['Severity', 'Lead Times', 'Overdue Repeat (hours)', 'Channels', 'Sound', 'Notes'], ['Critical', '3d,1d', 2, 'phone', 'alarm', '']],
  Settings: [['Key', 'Value', 'Notes'], ['owner_name', 'Raja', '']] };
for (const p of store.db.projects) tabs[p.tab] = [TASK_COLS];
const ids = {}; let nextSheet = 1; for (const t of Object.keys(tabs)) ids[t] = nextSheet++;
const tabOf = (r) => r.split('!')[0].replace(/^'|'$/g, '').replace(/''/g, "'");
const cellRef = (r) => { const m = r.split('!')[1]?.match(/^([A-Z]+)(\d+)/); return m ? { col: m[1].charCodeAt(0) - 65, row: +m[2] - 1 } : { col: 0, row: 0 }; };
const fake = { spreadsheets: {
  get: async () => ({ data: { sheets: Object.keys(tabs).map((t) => ({ properties: { title: t, sheetId: ids[t] } })) } }),
  batchUpdate: async ({ requestBody }) => { for (const r of requestBody.requests) {
    if (r.addSheet) { tabs[r.addSheet.properties.title] = []; ids[r.addSheet.properties.title] = nextSheet++; }
    if (r.deleteDimension) { const t = Object.keys(ids).find((k) => ids[k] === r.deleteDimension.range.sheetId); tabs[t].splice(r.deleteDimension.range.startIndex, 1); }
  } return {}; },
  values: {
    batchGet: async ({ ranges }) => ({ data: { valueRanges: ranges.map((r) => ({ range: r, values: (tabs[tabOf(r)] || []).map((row) => (r.endsWith('A:A') ? [row[0]] : [...row])) })) } }),
    batchUpdate: async ({ requestBody }) => { for (const d of requestBody.data) { const t = tabOf(d.range), { row, col } = cellRef(d.range);
      d.values.forEach((vals, i) => { const rr = (tabs[t][row + i] ||= []); vals.forEach((v, j) => { rr[col + j] = v; }); }); } return {}; },
    append: async ({ range, requestBody }) => { tabs[tabOf(range)].push(...requestBody.values.map((r) => [...r])); return {}; },
  } } };
useApi(fake);

// 1. task created in app -> appears in the sheet tab
const t = store.createTask('P002', { title: 'Release beta', severity: 'Critical', dueDate: '2026-12-10' });
await push();
assert.equal(tabs.Camoron.length, 2); assert.equal(tabs.Camoron[1][0], t.id); assert.equal(tabs.Camoron[1][1], 'Release beta');

// 2. edit in the sheet -> flows into the app
tabs.Camoron[1][5] = 'In Progress'; tabs.Camoron[1][6] = 40;
await pull();
assert.equal(store.task(t.id).status, 'In Progress'); assert.equal(store.task(t.id).progress, 40);

// 3. row typed into the sheet without an ID -> gets an ID written back, no duplicate
tabs.Saarm.push(['', 'GST filing', '', 'Quarterly', 'Critical', '', '', '', '', '', '', '', '', '']);
await pull(); await push();
assert.equal(tabs.Saarm.length, 2); assert.match(String(tabs.Saarm[1][0]), /^T\d+/);
const gst = store.db.tasks.find((x) => x.title === 'GST filing'); assert.equal(gst.frequency, 'Quarterly');
await pull(); assert.equal(store.db.tasks.filter((x) => x.title === 'GST filing').length, 1);

// 4. edit in app -> sheet row updated in place
store.updateTask(t.id, { progress: 90 }); await push();
assert.equal(tabs.Camoron.length, 2); assert.equal(tabs.Camoron[1][6], 90);

// 5. delete row in sheet -> removed from app
tabs.Saarm.splice(1, 1); await pull();
assert.ok(!store.db.tasks.find((x) => x.title === 'GST filing'));

// 6. delete in app -> row removed from sheet
store.deleteTask(t.id); await push();
assert.equal(tabs.Camoron.length, 1);

// 7. new project in app -> Projects row + new tab with headers
const p = store.createProject({ name: 'Copper Labs', category: 'R&D' }); await push();
assert.ok(tabs['Copper Labs']); assert.deepEqual(tabs['Copper Labs'][0], TASK_COLS);
assert.equal(tabs.Projects.at(-1)[1], 'Copper Labs');

// 8. project added in the sheet -> created in app, ID + tab written back, tab created
tabs.Projects.push(['', 'Copper Studio', 'Design', '', 'Active', 'High', '', '', 'Raja', '#ff0000', '', '']);
await pull(); await push(); await push();
const cs = store.db.projects.find((x) => x.name === 'Copper Studio');
assert.ok(cs); assert.equal(tabs.Projects.at(-1)[0], cs.id); assert.ok(tabs['Copper Studio']);
await pull(); assert.equal(store.db.projects.filter((x) => x.name === 'Copper Studio').length, 1);

// 9. recurring task done -> logs Last Done, reopens next cycle
const d = store.createTask('P001', { title: 'Post reel', frequency: 'Daily' });
store.updateTask(d.id, { status: 'Done' });
assert.equal(store.task(d.id).status, 'Not Started'); assert.ok(store.task(d.id).lastDone);

// 10. SQLite: everything survives a restart, including the offline outbox and completion history
const { openBackend } = await import('../src/db.js');
store.createTask('P003', { title: 'Queued while offline' });       // not pushed yet -> outbox
store.flush();
const re = openBackend(tmp); const loaded = re.load();
assert.equal(re.kind, 'sqlite');
assert.equal(loaded.tasks.length, store.db.tasks.length);
assert.equal(loaded.projects.length, store.db.projects.length);
assert.ok(loaded.outbox.tasks.length >= 1, 'pending sheet writes are persisted');
assert.ok(re.completions(30).some((c) => c.title === 'Post reel'), 'completion history is logged');

// 11. completion made in the sheet is logged too
const r2 = store.db.tasks.find((x) => x.title === 'Release beta') || store.createTask('P002', { title: 'Sheet-done task' });
await push(); const tab = store.project(r2.projectId).tab; const row = tabs[tab].findIndex((r) => r[0] === r2.id);
tabs[tab][row][5] = 'Done'; await pull();
assert.ok(store.completions(1).some((c) => c.taskId === r2.id), 'sheet completion logged');

// 12. migration from the old db.json
const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'sbk-mig-'));
fs.writeFileSync(path.join(tmp2, 'db.json'), JSON.stringify({ projects: [{ id: 'P001', name: 'Old' }], tasks: [{ id: 'T0001', projectId: 'P001', title: 'Old task', lastDone: '2026-12-01 10:00' }], rules: [], settings: { owner_name: 'Raja' }, alerts: [] }));
const mig = openBackend(tmp2); const m = mig.load();
assert.equal(m.tasks[0].title, 'Old task'); assert.equal(m.settings.owner_name, 'Raja');
assert.ok(!fs.existsSync(path.join(tmp2, 'db.json')), 'db.json renamed after migration');
assert.equal(mig.completions(3650).length, 1);

console.log('sync + sqlite tests passed');
process.exit(0);
