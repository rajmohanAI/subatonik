import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { config, FREQUENCIES, SEVERITIES, STATUSES } from './config.js';
import { fmtLocal, normDateCell } from './schedule.js';

const DB_FILE = path.join(config.dataDir, 'db.json');

const SEED_PROJECTS = [
  ['WeftonCopper', 'Fashion Brand'], ['Camoron', 'Mobile Apps'], ['Carowsle', 'Mobile Apps'], ['Lazyposter', 'Mobile Apps'],
  ['Saarm', 'Finance'], ['IMAK Writing', 'Social Service'], ['Agsus De Corp', 'Social Service'], ['R.E.A', 'Engineering'],
  ['A D Intech', 'Engineering Company'], ['SE In AI Era', 'Book Publishing'], ['ARKSMEN', 'Novel'], ['ARISAM', 'Journalism'],
  ['Man Power Consultancy', 'Human Resources'], ['IMAK Manifesto', 'Book Publishing'], ['MAK Trust', 'Non Profit Organization'],
  ['Herbi', 'Non Profit Organization'], ['Healtheme', 'Mobile Apps'],
];
const COLORS = ['#B87333', '#4F8CFF', '#7C5CFF', '#00C2A8', '#2EB872', '#F2A93B', '#E8618C', '#5AC8FA', '#8E8E93', '#FF7A45', '#9B59B6', '#E74C3C', '#16A085', '#D4A017', '#3FA7D6', '#6AB04C', '#FF6B9A'];

export const DEFAULT_RULES = [
  { severity: 'Critical', leadTimes: '3d,1d,4h,1h', overdueRepeatHours: 2, channels: 'phone,watch,desktop,voice', sound: 'alarm' },
  { severity: 'High', leadTimes: '2d,1d,3h', overdueRepeatHours: 4, channels: 'phone,watch,desktop', sound: 'alert' },
  { severity: 'Medium', leadTimes: '1d,2h', overdueRepeatHours: 12, channels: 'phone,desktop', sound: 'chime' },
  { severity: 'Low', leadTimes: '1d', overdueRepeatHours: 24, channels: 'desktop', sound: 'soft' },
];
export const DEFAULT_SETTINGS = {
  owner_name: 'Raja', timezone: 'Asia/Kolkata', morning_briefing: '09:00', quiet_hours: '23:00-07:00',
  daily_due_time: '18:00', weekly_due_day: 'Fri', monthly_due_day: '28',
};

const now = () => new Date().toISOString();

function seed() {
  return {
    projects: SEED_PROJECTS.map(([name, category], i) => ({
      id: `P${String(i + 1).padStart(3, '0')}`, name, category, description: '', status: 'Active', priority: 'Medium',
      startDate: '', targetDate: '', owner: 'Raja', color: COLORS[i], tab: name, updatedAt: now(),
    })),
    tasks: [], rules: DEFAULT_RULES.map((r) => ({ ...r })), settings: { ...DEFAULT_SETTINGS },
    alerts: [], sentAlerts: {}, devices: {}, meta: { lastPull: null, lastPush: null },
  };
}

class Store extends EventEmitter {
  constructor() {
    super();
    fs.mkdirSync(config.dataDir, { recursive: true });
    this.db = fs.existsSync(DB_FILE) ? JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) : seed();
    this.db.alerts ??= []; this.db.sentAlerts ??= {}; this.db.devices ??= {}; this.db.meta ??= {};
    // ids of rows changed locally and not yet written to the sheet
    this.dirty = { projects: new Set(), tasks: new Set(), deletedTasks: [], deletedProjects: [], idWrites: [], rules: false, settings: false };
    this.save();
  }
  save() {
    clearTimeout(this._t);
    this._t = setTimeout(() => fs.writeFileSync(DB_FILE, JSON.stringify(this.db, null, 2)), 200);
  }
  changed(kind, payload) { this.save(); this.emit('change', { kind, ...payload }); }

  // ---------- ids
  nextId(prefix, list) {
    const max = list.reduce((m, x) => Math.max(m, parseInt(String(x.id).replace(/\D/g, ''), 10) || 0), 0);
    return `${prefix}${String(max + 1).padStart(prefix === 'P' ? 3 : 4, '0')}`;
  }

  // ---------- projects
  project(id) { return this.db.projects.find((p) => p.id === id); }
  createProject(data) {
    const p = { id: this.nextId('P', this.db.projects), name: 'Untitled', category: '', description: '', status: 'Active', priority: 'Medium',
      startDate: '', targetDate: '', owner: this.db.settings.owner_name || '', color: COLORS[this.db.projects.length % COLORS.length], ...clean(data) };
    p.tab = sheetTabName(p.name, this.db.projects);
    p.updatedAt = now();
    this.db.projects.push(p); this.dirty.projects.add(p.id);
    this.changed('project', { project: p }); return p;
  }
  updateProject(id, data) {
    const p = this.project(id); if (!p) return null;
    Object.assign(p, clean(data), { id, tab: p.tab, updatedAt: now() });
    for (const k of ['startDate', 'targetDate']) p[k] = normDateCell(p[k]);
    this.dirty.projects.add(id); this.changed('project', { project: p }); return p;
  }
  deleteProject(id) {
    const p = this.project(id); if (!p) return false;
    this.db.projects = this.db.projects.filter((x) => x.id !== id);
    this.db.tasks = this.db.tasks.filter((t) => t.projectId !== id);
    this.dirty.deletedProjects.push({ id, tab: p.tab });
    this.changed('project-deleted', { id }); return true;
  }

  // ---------- tasks
  task(id) { return this.db.tasks.find((t) => t.id === id); }
  createTask(projectId, data) {
    if (!this.project(projectId)) return null;
    const t = { id: this.nextId('T', this.db.tasks), projectId, title: 'New task', description: '', frequency: 'One-time', severity: 'Medium',
      status: 'Not Started', progress: 0, startDate: '', dueDate: '', lastDone: '', reminder: '', owner: this.db.settings.owner_name || '', notes: '', ...clean(data) };
    normalizeTask(t); t.updatedAt = now();
    this.db.tasks.push(t); this.dirty.tasks.add(t.id);
    this.changed('task', { task: t }); return t;
  }
  updateTask(id, data) {
    const t = this.task(id); if (!t) return null;
    const wasDone = t.status === 'Done';
    Object.assign(t, clean(data), { id, projectId: t.projectId });
    // completing a recurring task logs Last Done and re-opens it for the next cycle
    if (t.status === 'Done' && !wasDone) {
      t.lastDone = fmtLocal(new Date()); t.progress = 100;
      if (t.frequency && t.frequency !== 'One-time') { t.status = 'Not Started'; t.progress = 0; t.dueDate = ''; }
    }
    normalizeTask(t); t.updatedAt = now();
    this.dirty.tasks.add(id); this.changed('task', { task: t }); return t;
  }
  deleteTask(id) {
    const t = this.task(id); if (!t) return false;
    this.db.tasks = this.db.tasks.filter((x) => x.id !== id);
    this.dirty.deletedTasks.push({ id, projectId: t.projectId });
    this.changed('task-deleted', { id }); return true;
  }

  // ---------- rules & settings
  updateRules(rules) { this.db.rules = rules; this.dirty.rules = true; this.changed('rules', {}); }
  updateSettings(s) { this.db.settings = { ...this.db.settings, ...s }; this.dirty.settings = true; this.changed('settings', {}); }

  // ---------- alerts feed
  pushAlert(a) {
    const alert = { id: `A${Date.now()}${Math.floor(Math.random() * 1000)}`, at: now(), read: false, ...a };
    this.db.alerts.unshift(alert); this.db.alerts = this.db.alerts.slice(0, 300);
    this.save(); this.emit('alert', alert); return alert;
  }
}

export function clean(data = {}) {
  const out = {};
  for (const [k, v] of Object.entries(data)) if (v !== undefined && !['id', 'projectId', 'updatedAt'].includes(k)) out[k] = v;
  return out;
}
export function normalizeTask(t) {
  t.progress = Math.max(0, Math.min(100, Number(String(t.progress ?? 0).replace('%', '')) || 0));
  if (t.progress <= 1 && String(t.progress).includes('.')) t.progress = Math.round(t.progress * 100);
  if (!FREQUENCIES.includes(t.frequency)) t.frequency = matchOne(t.frequency, FREQUENCIES) || 'One-time';
  if (!SEVERITIES.includes(t.severity)) t.severity = matchOne(t.severity, SEVERITIES) || 'Medium';
  if (!STATUSES.includes(t.status)) t.status = matchOne(t.status, STATUSES) || 'Not Started';
  if (t.status === 'Done') t.progress = 100;
  for (const k of ['startDate', 'dueDate', 'lastDone']) t[k] = normDateCell(t[k]);
  return t;
}
function matchOne(v, list) { const s = String(v || '').toLowerCase().trim(); return list.find((x) => x.toLowerCase() === s || x.toLowerCase().startsWith(s) && s.length > 2); }
export function sheetTabName(name, projects = []) {
  let base = String(name).replace(/[\[\]\*\?\/\\:]/g, ' ').trim().slice(0, 31) || 'Project';
  let tab = base, i = 2;
  while (projects.some((p) => p.tab === tab)) tab = `${base.slice(0, 28)} ${i++}`;
  return tab;
}

export const store = new Store();
