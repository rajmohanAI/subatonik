import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import express from 'express';
import { WebSocketServer } from 'ws';
import selfsigned from 'selfsigned';
import { config } from './config.js';
import { store } from './store.js';
import { initSheets, startSync, requestPush, syncNow, syncState } from './sheets.js';
import { startReminders, agenda, enrich, briefingText } from './reminders.js';
import { handleCommand, projectProgress } from './assistant.js';

const app = express();
app.use(express.json({ limit: '1mb' }));

// optional PIN for devices on the network
app.use('/api', (req, res, next) => {
  if (!config.accessPin) return next();
  if (req.get('x-pin') === config.accessPin || req.query.pin === config.accessPin) return next();
  res.status(401).json({ error: 'PIN required' });
});

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
}
function state() {
  const now = new Date();
  return {
    projects: store.db.projects.map((p) => ({ ...p, progress: projectProgress(p.id) })),
    tasks: store.db.tasks.map((t) => ({ ...enrich(t, now), snoozedUntil: store.db.snoozes?.[t.id] || null })),
    rules: store.db.rules, settings: store.db.settings, sync: syncState, agenda: agenda(now),
    completions: store.completions(120), storage: store.backend.kind,
    alerts: store.db.alerts.slice(0, 60), unread: store.db.alerts.filter((a) => !a.read).length,
    server: { hostname: os.hostname(), addresses: lanAddresses(), port: config.port, httpsPort: config.httpsPort, sheetId: config.sheetId, time: now.toISOString() },
  };
}
const ok = (res, v) => (v ? res.json(v) : res.status(404).json({ error: 'Not found' }));

app.get('/api/state', (_q, res) => res.json(state()));
app.get('/api/agenda', (_q, res) => res.json({ ...agenda(), briefing: briefingText(), voice: store.db.settings.assistant_voice || 'male', unread: store.db.alerts.filter((a) => !a.read).length }));
app.get('/api/briefing', (_q, res) => res.json({ speech: briefingText(), voice: store.db.settings.assistant_voice || 'male' }));

app.post('/api/projects', (q, res) => res.json(store.createProject(q.body)));
app.put('/api/projects/:id', (q, res) => ok(res, store.updateProject(q.params.id, q.body)));
app.delete('/api/projects/:id', (q, res) => ok(res, store.deleteProject(q.params.id) && { ok: true }));
app.post('/api/projects/:id/tasks', (q, res) => ok(res, store.createTask(q.params.id, q.body)));
app.put('/api/tasks/:id', (q, res) => ok(res, store.updateTask(q.params.id, q.body)));
app.delete('/api/tasks/:id', (q, res) => ok(res, store.deleteTask(q.params.id) && { ok: true }));
app.post('/api/tasks/:id/done', (q, res) => ok(res, store.updateTask(q.params.id, { status: 'Done' })));
app.post('/api/tasks/:id/snooze', (q, res) => {
  if (!store.task(q.params.id)) return res.status(404).json({ error: 'Not found' });
  store.db.snoozes ??= {};
  store.db.snoozes[q.params.id] = new Date(Date.now() + (Number(q.body?.minutes) || 60) * 6e4).toISOString();
  store.changed('snooze', {}); res.json({ ok: true, until: store.db.snoozes[q.params.id] });
});
app.put('/api/rules', (q, res) => { store.updateRules(q.body); res.json({ ok: true }); });
app.put('/api/settings', (q, res) => { store.updateSettings(q.body); res.json({ ok: true }); });
app.post('/api/sync', async (_q, res) => { await syncNow(); res.json(syncState); });
app.post('/api/assistant', async (q, res) => res.json(await handleCommand(String(q.body?.text || ''))));
app.post('/api/alerts/read-all', (_q, res) => { store.db.alerts.forEach((a) => (a.read = true)); store.changed('alerts', {}); res.json({ ok: true }); });
app.post('/api/alerts/:id/read', (q, res) => { const a = store.db.alerts.find((x) => x.id === q.params.id); if (a) a.read = true; store.changed('alerts', {}); res.json({ ok: !!a }); });
app.post('/api/alerts/test', (_q, res) => res.json(store.pushAlert({ kind: 'test', severity: 'High', title: 'Test alert', message: 'This is how Subatonik alerts will look on your devices.', sound: 'alert', channels: ['phone', 'watch', 'desktop'] })));

app.use(express.static(config.webDir, { extensions: ['html'] }));
app.get(/^\/(?!api|ws).*/, (_q, res) => res.sendFile(path.join(config.webDir, 'index.html')));

// ---------------------------------------------------------------- servers
const servers = [http.createServer(app).listen(config.port, config.host)];
try {
  const certDir = path.join(config.dataDir, 'cert'); fs.mkdirSync(certDir, { recursive: true });
  const keyFile = path.join(certDir, 'key.pem'), certFile = path.join(certDir, 'cert.pem');
  if (!fs.existsSync(keyFile)) {
    const alt = [{ type: 2, value: 'localhost' }, { type: 2, value: os.hostname() }, { type: 7, ip: '127.0.0.1' }, ...lanAddresses().map((ip) => ({ type: 7, ip }))];
    const pems = await selfsigned.generate([{ name: 'commonName', value: 'subatonik.local' }], { days: 3650, keySize: 2048, extensions: [{ name: 'subjectAltName', altNames: alt }] });
    fs.writeFileSync(keyFile, pems.private); fs.writeFileSync(certFile, pems.cert);
  }
  servers.push(https.createServer({ key: fs.readFileSync(keyFile), cert: fs.readFileSync(certFile) }, app).listen(config.httpsPort, config.host));
} catch (e) { console.warn('[https] disabled:', e.message); }

const sockets = new Set();
for (const srv of servers) {
  const wss = new WebSocketServer({ server: srv, path: '/ws' });
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, 'http://x');
    if (config.accessPin && url.searchParams.get('pin') !== config.accessPin) return ws.close(4001, 'PIN required');
    ws.client = url.searchParams.get('client') || 'web';
    sockets.add(ws); ws.on('close', () => sockets.delete(ws));
    ws.send(JSON.stringify({ type: 'hello', sync: syncState }));
  });
}
const broadcast = (msg) => { const s = JSON.stringify(msg); for (const ws of sockets) if (ws.readyState === 1) ws.send(s); };

let stateTimer;
store.on('change', (c) => {
  if (!['sync', 'alerts', 'snooze'].includes(c.kind)) requestPush();
  clearTimeout(stateTimer); stateTimer = setTimeout(() => broadcast({ type: 'state-changed' }), 150);
});
store.on('alert', (alert) => broadcast({ type: 'alert', alert }));
store.on('sync-state', (s) => broadcast({ type: 'sync', sync: s }));

await initSheets();
startSync();
startReminders();

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { store.flush(); process.exit(0); });

const addrs = lanAddresses();
console.log(`\n  SUBATONIK is online\n  Local:    http://localhost:${config.port}\n${addrs.map((a) => `  Network:  http://${a}:${config.port}   (voice: https://${a}:${config.httpsPort})`).join('\n')}\n  Storage:  ${store.backend.kind === 'sqlite' ? store.backend.file : 'data/db.json (Node.js without SQLite)'}\n  Sheets:   ${syncState.status}\n`);
