// Every minute: compare each open task's due time with the Reminder Rules for its
// severity (or the task's own Reminder column) and raise alerts once per window.
import { store } from './store.js';
import { nextDue, parseLeadTimes, inQuietHours, humanDue } from './schedule.js';
import { config } from './config.js';

const SEV_ORDER = { Critical: 0, High: 1, Medium: 2, Low: 3 };

export function enrich(task, now = new Date()) {
  const { due, done } = nextDue(task, store.db.settings, now);
  const open = !done && task.status !== 'Done';
  return { ...task, nextDue: due ? due.toISOString() : null, cycleDone: done,
    overdue: open && !!due && due < now, dueLabel: open ? humanDue(due, now) : 'done for this cycle' };
}

export function agenda(now = new Date()) {
  const proj = Object.fromEntries(store.db.projects.map((p) => [p.id, p]));
  const items = store.db.tasks.map((t) => enrich(t, now)).filter((t) => !t.cycleDone && t.status !== 'Done' && proj[t.projectId]);
  const endToday = new Date(now); endToday.setHours(23, 59, 59, 999);
  const week = new Date(now.getTime() + 7 * 864e5);
  const sort = (a, b) => (SEV_ORDER[a.severity] - SEV_ORDER[b.severity]) || (new Date(a.nextDue || 8e15) - new Date(b.nextDue || 8e15));
  const withP = (t) => ({ ...t, projectName: proj[t.projectId].name, projectColor: proj[t.projectId].color });
  return {
    overdue: items.filter((t) => t.overdue).sort(sort).map(withP),
    today: items.filter((t) => !t.overdue && t.nextDue && new Date(t.nextDue) <= endToday).sort(sort).map(withP),
    upcoming: items.filter((t) => t.nextDue && new Date(t.nextDue) > endToday && new Date(t.nextDue) <= week).sort(sort).map(withP),
  };
}

export function briefingText(now = new Date()) {
  const a = agenda(now);
  const name = store.db.settings.owner_name || 'there';
  const h = now.getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const parts = [`${greet}, ${name}.`];
  if (!a.overdue.length && !a.today.length) parts.push('Nothing is due today. All systems are clear.');
  else {
    if (a.overdue.length) parts.push(`${a.overdue.length} task${a.overdue.length > 1 ? 's are' : ' is'} overdue.`);
    if (a.today.length) parts.push(`${a.today.length} task${a.today.length > 1 ? 's are' : ' is'} due today.`);
    const top = [...a.overdue, ...a.today][0];
    if (top) parts.push(`Top priority: ${top.title}, for ${top.projectName}, ${top.dueLabel}.`);
  }
  if (a.upcoming.length) parts.push(`${a.upcoming.length} more this week.`);
  return parts.join(' ');
}

function rule(sev) { return store.db.rules.find((r) => r.severity === sev) || store.db.rules.find((r) => r.severity === 'Medium') || {}; }

export function checkReminders(now = new Date()) {
  const sent = store.db.sentAlerts;
  const settings = store.db.settings;
  const quiet = inQuietHours(settings, now);
  const proj = Object.fromEntries(store.db.projects.map((p) => [p.id, p]));
  for (const t of store.db.tasks) {
    const p = proj[t.projectId]; if (!p || ['Completed', 'Archived', 'On Hold'].includes(p.status)) continue;
    const e = enrich(t, now); if (e.cycleDone || t.status === 'Done' || !e.nextDue) continue;
    const due = new Date(e.nextDue); const r = rule(t.severity);
    if (quiet && t.severity !== 'Critical') continue;
    const snooze = store.db.snoozes?.[t.id]; if (snooze && new Date(snooze) > now) continue;
    const cycle = `${t.id}@${e.nextDue}`;
    const base = { taskId: t.id, projectId: t.projectId, projectName: p.name, title: t.title, severity: t.severity,
      sound: r.sound || 'chime', channels: String(r.channels || 'desktop').split(/[,\s]+/).filter(Boolean), due: e.nextDue };
    if (due > now) {
      // fire the tightest lead window we are inside of, once
      const leads = parseLeadTimes(t.reminder || r.leadTimes);
      const hit = leads.filter((l) => due - now <= l.ms).pop();
      if (hit && !sent[`${cycle}#${hit.label}`]) {
        for (const l of leads) if (l.ms >= hit.ms) sent[`${cycle}#${l.label}`] = now.toISOString();
        store.pushAlert({ ...base, kind: 'reminder', message: `${t.title} (${p.name}) is ${humanDue(due, now)}.` });
      }
    } else {
      const every = Number(r.overdueRepeatHours || 12) * 36e5;
      const last = sent[`${cycle}#overdue`];
      if (!last || now - new Date(last) >= every) {
        sent[`${cycle}#overdue`] = now.toISOString();
        store.pushAlert({ ...base, kind: 'overdue', message: `${t.title} (${p.name}) is ${humanDue(due, now)}.` });
      }
    }
  }
  // daily briefing
  const [bh, bm] = String(settings.morning_briefing || '09:00').split(':').map(Number);
  const key = `briefing@${now.toDateString()}`;
  if (!sent[key] && (now.getHours() > bh || (now.getHours() === bh && now.getMinutes() >= bm))) {
    sent[key] = now.toISOString();
    store.pushAlert({ kind: 'briefing', severity: 'Low', title: 'Daily briefing', message: briefingText(now), sound: 'chime', channels: ['phone', 'watch', 'desktop', 'voice'] });
  }
  // prune keys older than 60 days
  const cutoff = now - 60 * 864e5;
  for (const [k, v] of Object.entries(sent)) if (new Date(v) < cutoff) delete sent[k];
  store.save();
}

export function startReminders() {
  checkReminders();
  return setInterval(() => { try { checkReminders(); } catch (e) { console.error('[reminders]', e); } }, config.reminderIntervalSec * 1000);
}
