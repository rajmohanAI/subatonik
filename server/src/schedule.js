// Works out when each task is due, from its Frequency, Due Date and Last Done.
// All times are the laptop's local time.
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function atTime(d, hhmm = '18:00') {
  const [h, m] = String(hhmm).split(':').map(Number);
  const x = new Date(d); x.setHours(h || 0, m || 0, 0, 0); return x;
}
export function parseDate(v, defTime) {
  if (!v) return null;
  if (typeof v === 'number') { // Google Sheets serial number (local wall time)
    const u = new Date(Math.round((v - 25569) * 864e5));
    const d = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes());
    return Number.isInteger(v) ? atTime(d, defTime) : d;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/); // dd/mm/yyyy (India)
  if (m) { const d = new Date(+m[3], +m[2] - 1, +m[1]); return m[4] ? atTime(d, `${m[4]}:${m[5]}`) : atTime(d, defTime); }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); return m[4] ? atTime(d, `${m[4]}:${m[5]}`) : atTime(d, defTime); }
  const d = new Date(s); return isNaN(d) ? null : d;
}

function period(freq, ref, s) {
  const time = s.daily_due_time || '18:00';
  const r = new Date(ref);
  if (freq === 'Daily') {
    const start = new Date(r); start.setHours(0, 0, 0, 0);
    const end = new Date(start); end.setDate(end.getDate() + 1);
    return { start, end, due: atTime(start, time) };
  }
  if (freq === 'Weekly') {
    const start = new Date(r); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // Monday
    const end = new Date(start); end.setDate(end.getDate() + 7);
    const dayIdx = Math.max(0, DAYS.indexOf(String(s.weekly_due_day || 'fri').slice(0, 3).toLowerCase()));
    const due = new Date(start); due.setDate(due.getDate() + ((dayIdx + 6) % 7));
    return { start, end, due: atTime(due, time) };
  }
  if (freq === 'Monthly' || freq === 'Quarterly') {
    const q = freq === 'Quarterly';
    const startMonth = q ? Math.floor(r.getMonth() / 3) * 3 : r.getMonth();
    const start = new Date(r.getFullYear(), startMonth, 1);
    const end = new Date(r.getFullYear(), startMonth + (q ? 3 : 1), 1);
    const dueMonth = q ? startMonth + 2 : startMonth;
    const lastDay = new Date(r.getFullYear(), dueMonth + 1, 0).getDate();
    const due = new Date(r.getFullYear(), dueMonth, Math.min(Number(s.monthly_due_day) || 28, lastDay));
    return { start, end, due: atTime(due, time) };
  }
  return null;
}

/** Returns { due: Date|null, done: boolean } for the task's current cycle. */
export function nextDue(task, settings = {}, now = new Date()) {
  const time = settings.daily_due_time || '18:00';
  if (!task.frequency || task.frequency === 'One-time') {
    return { due: parseDate(task.dueDate, time), done: task.status === 'Done' };
  }
  const explicit = parseDate(task.dueDate, time);
  const lastDone = parseDate(task.lastDone);
  if (explicit && (!lastDone || lastDone < explicit)) return { due: explicit, done: false };
  const p = period(task.frequency, now, settings);
  if (lastDone && lastDone >= p.start) return { due: period(task.frequency, p.end, settings).due, done: true };
  return { due: p.due, done: false };
}

export function parseLeadTimes(str) {
  return String(str || '').split(/[,;\s]+/).map((x) => {
    const m = x.trim().match(/^(\d+(?:\.\d+)?)\s*([dhm])$/i); if (!m) return null;
    return { label: x.trim(), ms: Number(m[1]) * { d: 864e5, h: 36e5, m: 6e4 }[m[2].toLowerCase()] };
  }).filter(Boolean).sort((a, b) => b.ms - a.ms);
}

export function inQuietHours(settings, now = new Date()) {
  const m = String(settings.quiet_hours || '').match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/); if (!m) return false;
  const cur = now.getHours() * 60 + now.getMinutes(), a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

export function humanDue(due, now = new Date()) {
  if (!due) return 'no due date';
  const diff = due - now, abs = Math.abs(diff);
  const unit = abs >= 864e5 ? [Math.round(abs / 864e5), 'day'] : abs >= 36e5 ? [Math.round(abs / 36e5), 'hour'] : [Math.max(1, Math.round(abs / 6e4)), 'minute'];
  const s = `${unit[0]} ${unit[1]}${unit[0] > 1 ? 's' : ''}`;
  return diff >= 0 ? `due in ${s}` : `overdue by ${s}`;
}

const pad = (n) => String(n).padStart(2, '0');
/** Local 'YYYY-MM-DD' or 'YYYY-MM-DD HH:mm' — the format written to the sheet. */
export function fmtLocal(d, withTime = true) {
  if (!d) return '';
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return withTime ? `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}` : day;
}
/** Normalises any date-ish cell/input into the sheet format, keeping date-only values date-only. */
export function normDateCell(v) {
  if (v === '' || v === null || v === undefined) return '';
  const dateOnly = (typeof v === 'number' && Number.isInteger(v)) || /^\d{4}-\d{2}-\d{2}$/.test(String(v).trim()) || /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(String(v).trim());
  const d = parseDate(v, '00:00');
  return d ? fmtLocal(d, !dateOnly) : String(v);
}
