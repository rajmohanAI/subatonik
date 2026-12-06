// Local persistence for Subatonik.
// Primary: SQLite (built into Node.js 22.13+ as node:sqlite) in data/subatonik.db
// Fallback: data/db.json, used only if this Node.js has no SQLite.
// Google Sheets sync sits on top of this and is unchanged.
import fs from 'node:fs';
import path from 'node:path';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* older Node.js — JSON fallback */ }

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT, description TEXT, status TEXT, priority TEXT,
  start_date TEXT, target_date TEXT, owner TEXT, color TEXT, tab TEXT, updated_at TEXT);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT, frequency TEXT, severity TEXT, status TEXT, progress INTEGER DEFAULT 0,
  start_date TEXT, due_date TEXT, last_done TEXT, reminder TEXT, owner TEXT, notes TEXT, updated_at TEXT);
CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id);
CREATE TABLE IF NOT EXISTS rules (severity TEXT PRIMARY KEY, lead_times TEXT, overdue_repeat_hours REAL, channels TEXT, sound TEXT, notes TEXT);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS alerts (id TEXT PRIMARY KEY, at TEXT, read INTEGER DEFAULT 0, data TEXT);
CREATE INDEX IF NOT EXISTS alerts_at ON alerts(at);
-- every completion ever logged (drives history charts, streaks and future insights)
CREATE TABLE IF NOT EXISTS completions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT, project_id TEXT, title TEXT, frequency TEXT, severity TEXT,
  done_at TEXT NOT NULL, source TEXT);
CREATE INDEX IF NOT EXISTS completions_done ON completions(done_at);
-- small key/value state: reminder log, snoozes, pending sheet writes (outbox)
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
`;

const P = { id: 'id', name: 'name', category: 'category', description: 'description', status: 'status', priority: 'priority',
  startDate: 'start_date', targetDate: 'target_date', owner: 'owner', color: 'color', tab: 'tab', updatedAt: 'updated_at' };
const T = { id: 'id', projectId: 'project_id', title: 'title', description: 'description', frequency: 'frequency', severity: 'severity',
  status: 'status', progress: 'progress', startDate: 'start_date', dueDate: 'due_date', lastDone: 'last_done', reminder: 'reminder',
  owner: 'owner', notes: 'notes', updatedAt: 'updated_at' };
const R = { severity: 'severity', leadTimes: 'lead_times', overdueRepeatHours: 'overdue_repeat_hours', channels: 'channels', sound: 'sound', notes: 'notes' };

const toRow = (o, map) => Object.fromEntries(Object.entries(map).map(([k, c]) => [c, o[k] === undefined || o[k] === null ? null : (typeof o[k] === 'object' ? JSON.stringify(o[k]) : o[k])]));
const fromRow = (r, map) => Object.fromEntries(Object.entries(map).map(([k, c]) => [k, r[c] ?? '']));

function upsertSql(table, cols, key = 'id') {
  return `INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((c) => '@' + c).join(',')})
    ON CONFLICT(${key}) DO UPDATE SET ${cols.filter((c) => c !== key).map((c) => `${c}=excluded.${c}`).join(',')}`;
}

class SqliteBackend {
  constructor(dir) {
    this.kind = 'sqlite';
    this.file = path.join(dir, 'subatonik.db');
    this.db = new DatabaseSync(this.file);
    this.db.exec(SCHEMA);
    const pc = Object.values(P), tc = Object.values(T), rc = Object.values(R);
    this.q = {
      upP: this.db.prepare(upsertSql('projects', pc)), upT: this.db.prepare(upsertSql('tasks', tc)),
      upR: this.db.prepare(upsertSql('rules', rc, 'severity')), upS: this.db.prepare(upsertSql('settings', ['key', 'value'], 'key')),
      upA: this.db.prepare(upsertSql('alerts', ['id', 'at', 'read', 'data'])), upKV: this.db.prepare(upsertSql('kv', ['key', 'value'], 'key')),
      addC: this.db.prepare('INSERT INTO completions (task_id, project_id, title, frequency, severity, done_at, source) VALUES (?,?,?,?,?,?,?)'),
    };
  }
  isEmpty() { return this.db.prepare('SELECT COUNT(*) n FROM projects').get().n === 0; }
  load() {
    const kv = Object.fromEntries(this.db.prepare('SELECT key, value FROM kv').all().map((r) => [r.key, JSON.parse(r.value)]));
    return {
      projects: this.db.prepare('SELECT * FROM projects ORDER BY id').all().map((r) => fromRow(r, P)),
      tasks: this.db.prepare('SELECT * FROM tasks ORDER BY id').all().map((r) => ({ ...fromRow(r, T), progress: Number(r.progress) || 0 })),
      rules: this.db.prepare('SELECT * FROM rules').all().map((r) => fromRow(r, R))
        .sort((a, b) => ['Critical', 'High', 'Medium', 'Low'].indexOf(a.severity) - ['Critical', 'High', 'Medium', 'Low'].indexOf(b.severity)),
      settings: Object.fromEntries(this.db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value])),
      alerts: this.db.prepare('SELECT * FROM alerts ORDER BY at DESC LIMIT 300').all().map((r) => ({ ...JSON.parse(r.data), id: r.id, at: r.at, read: !!r.read })),
      sentAlerts: kv.sentAlerts || {}, snoozes: kv.snoozes || {}, devices: kv.devices || {}, meta: kv.meta || {}, outbox: kv.outbox || null,
    };
  }
  /** Writes the whole in-memory state in one transaction (the data set is small: hundreds of rows). */
  save(state, outbox) {
    const d = this.db;
    d.exec('BEGIN');
    try {
      const keep = (table, ids, key = 'id') => {
        const existing = d.prepare(`SELECT ${key} k FROM ${table}`).all().map((r) => r.k);
        const set = new Set(ids); const del = d.prepare(`DELETE FROM ${table} WHERE ${key} = ?`);
        for (const k of existing) if (!set.has(k)) del.run(k);
      };
      for (const p of state.projects) this.q.upP.run(toRow(p, P));
      for (const t of state.tasks) this.q.upT.run({ ...toRow(t, T), progress: Number(t.progress) || 0 });
      keep('tasks', state.tasks.map((t) => t.id));
      keep('projects', state.projects.map((p) => p.id));
      for (const r of state.rules) this.q.upR.run({ ...toRow(r, R), overdue_repeat_hours: Number(r.overdueRepeatHours) || null });
      keep('rules', state.rules.map((r) => r.severity), 'severity');
      for (const [key, value] of Object.entries(state.settings)) this.q.upS.run({ key, value: String(value ?? '') });
      keep('settings', Object.keys(state.settings), 'key');
      for (const a of state.alerts) { const { id, at, read, ...rest } = a; this.q.upA.run({ id, at, read: read ? 1 : 0, data: JSON.stringify(rest) }); }
      d.prepare("DELETE FROM alerts WHERE at < datetime('now', '-90 days')").run();
      for (const [key, value] of Object.entries({ sentAlerts: state.sentAlerts, snoozes: state.snoozes || {}, devices: state.devices, meta: state.meta, outbox }))
        this.q.upKV.run({ key, value: JSON.stringify(value ?? null) });
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
  }
  addCompletion(c) { this.q.addC.run(...[c.taskId, c.projectId, c.title, c.frequency, c.severity, c.doneAt, c.source || 'app'].map((v) => v ?? null)); }
  completions(days = 120) {
    return this.db.prepare("SELECT task_id taskId, project_id projectId, title, frequency, severity, done_at doneAt FROM completions WHERE done_at >= ? ORDER BY done_at")
      .all(new Date(Date.now() - days * 864e5).toISOString());
  }
  /** Consistent copy of the database file (safe while running). */
  backup(target) { this.db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`); }
}

class JsonBackend {
  constructor(dir) { this.kind = 'json'; this.file = path.join(dir, 'db.json'); }
  isEmpty() { return !fs.existsSync(this.file); }
  load() { const d = JSON.parse(fs.readFileSync(this.file, 'utf8')); d.completions ??= []; this._c = d.completions; return d; }
  save(state, outbox) { fs.writeFileSync(this.file, JSON.stringify({ ...state, outbox, completions: this._c || [] }, null, 2)); }
  addCompletion(c) { (this._c ||= []).push(c); if (this._c.length > 5000) this._c.shift(); }
  completions(days = 120) { const since = new Date(Date.now() - days * 864e5).toISOString(); return (this._c || []).filter((c) => c.doneAt >= since); }
  backup(target) { fs.copyFileSync(this.file, target); }
}

export function openBackend(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (!DatabaseSync) { console.warn('[db] This Node.js has no built-in SQLite (needs 22.13+). Using data/db.json instead.'); return new JsonBackend(dir); }
  const b = new SqliteBackend(dir);
  // one-time migration from the earlier JSON store
  const legacy = path.join(dir, 'db.json');
  if (b.isEmpty() && fs.existsSync(legacy)) {
    const old = JSON.parse(fs.readFileSync(legacy, 'utf8'));
    b.save({ projects: old.projects || [], tasks: old.tasks || [], rules: old.rules || [], settings: old.settings || {}, alerts: old.alerts || [],
      sentAlerts: old.sentAlerts || {}, snoozes: old.snoozes || {}, devices: old.devices || {}, meta: old.meta || {} }, null);
    for (const t of old.tasks || []) if (t.lastDone) b.addCompletion({ taskId: t.id, projectId: t.projectId, title: t.title, frequency: t.frequency, severity: t.severity, doneAt: new Date(String(t.lastDone).replace(' ', 'T')).toISOString(), source: 'migrated' });
    fs.renameSync(legacy, path.join(dir, `db.json.migrated-${Date.now()}`));
    console.log('[db] Moved existing data from db.json into SQLite (subatonik.db).');
  }
  return b;
}
