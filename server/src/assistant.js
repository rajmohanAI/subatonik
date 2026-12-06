// "Subatonik" voice/text command parser. Shared by the web dashboard and the Android app.
import { store } from './store.js';
import { agenda, briefingText, enrich } from './reminders.js';
import { syncNow } from './sheets.js';
import { fmtLocal } from './schedule.js';

const THEMES = { glass: 'glass', glassmorphism: 'glass', minimal: 'minimal', minimalism: 'minimal', skeuomorphism: 'skeuo', skeuo: 'skeuo', skeumorphism: 'skeuo',
  clay: 'clay', claymorphism: 'clay', flat: 'flat', 'flat design': 'flat', material: 'material', 'material design': 'material' };
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function score(query, name) {
  const a = norm(query), b = norm(name);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (b.includes(a) || a.includes(b)) return 0.85;
  const at = new Set(a.split(' ')), bt = b.split(' ');
  const hit = bt.filter((w) => at.has(w) || [...at].some((x) => x.length > 3 && (w.startsWith(x) || x.startsWith(w)))).length;
  return hit / Math.max(bt.length, 1) * 0.8;
}
export function findProject(text) {
  let best = null, bs = 0;
  for (const p of store.db.projects) { const s = score(text, p.name); if (s > bs) { bs = s; best = p; } }
  return bs >= 0.5 ? best : null;
}
function findTask(text, projectId) {
  let best = null, bs = 0;
  for (const t of store.db.tasks) { if (projectId && t.projectId !== projectId) continue; const s = score(text, t.title); if (s > bs) { bs = s; best = t; } }
  return bs >= 0.45 ? best : null;
}

export function projectProgress(projectId) {
  const tasks = store.db.tasks.filter((t) => t.projectId === projectId).map((t) => enrich(t));
  if (!tasks.length) return { percent: 0, total: 0, done: 0, overdue: 0 };
  const val = (t) => (t.frequency === 'One-time' ? Number(t.progress) || 0 : t.cycleDone ? 100 : Number(t.progress) || 0);
  return { percent: Math.round(tasks.reduce((s, t) => s + val(t), 0) / tasks.length), total: tasks.length,
    done: tasks.filter((t) => val(t) >= 100).length, overdue: tasks.filter((t) => t.overdue).length };
}

function parseWhen(text) {
  const t = norm(text); const d = new Date();
  if (/\btoday\b/.test(t)) return fmtLocal(d, false);
  if (/\btomorrow\b/.test(t)) { d.setDate(d.getDate() + 1); return fmtLocal(d, false); }
  let m = t.match(/\bin (\d+) (day|days|week|weeks)\b/);
  if (m) { d.setDate(d.getDate() + Number(m[1]) * (m[2].startsWith('week') ? 7 : 1)); return fmtLocal(d, false); }
  m = t.match(/\bnext (monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (m) { const idx = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].indexOf(m[1]); d.setDate(d.getDate() + ((idx - d.getDay() + 7) % 7 || 7)); return fmtLocal(d, false); }
  return '';
}

const list = (items, n = 3) => items.slice(0, n).map((t) => `${t.title} for ${t.projectName}`).join('; ');

export async function handleCommand(raw) {
  const r = await route(raw);
  return { ...r, voice: store.db.settings.assistant_voice || 'male' };
}

async function route(raw) {
  const text = norm(raw).replace(/^(hey |ok |okay )?(subatonik|subatomic|suba tonic|sabatonik)\b ?/, '');
  const say = (speech, extra = {}) => ({ speech, ...extra });
  if (!text) return say('Yes? I am listening.');

  if (/\b(help|what can you do)\b/.test(text))
    return say('You can say: briefing. Switch to female voice. What is overdue. Open Camoron. Add task design logo to WeftonCopper, high, due tomorrow. Mark design logo done. How is Saarm going. Switch theme to clay. Sync now.');

  const v = text.match(/\b(male|female|man|woman|boy|girl|guy|lady)\b.*\bvoice\b|\bvoice\b.*\b(male|female|man|woman|boy|girl|guy|lady)\b|\b(switch|change|toggle) (your )?voice\b/);
  if (v) {
    const word = v[1] || v[2];
    const want = word ? (/^(female|woman|girl|lady)$/.test(word) ? 'female' : 'male') : (store.db.settings.assistant_voice === 'female' ? 'male' : 'female');
    store.updateSettings({ assistant_voice: want });
    return say(want === 'female' ? 'Switched to my female voice.' : 'Switched to my male voice.', { action: { type: 'voice', voice: want } });
  }

  if (/\b(sync|refresh)\b/.test(text)) { await syncNow(); return say('Sync complete.', { action: { type: 'refresh' } }); }

  const theme = text.match(/\b(?:theme|mode|switch to|change to|use)\b.*?\b(glassmorphism|glass|minimalism|minimal|skeuomorphism|skeumorphism|skeuo|claymorphism|clay|flat design|flat|material design|material)\b/);
  if (theme) return say(`Switching to ${theme[1]}.`, { action: { type: 'theme', theme: THEMES[theme[1]] } });

  if (/\b(overdue|late|missed)\b/.test(text)) {
    const a = agenda();
    return say(a.overdue.length ? `${a.overdue.length} overdue. ${list(a.overdue)}.` : 'Nothing is overdue.', { action: { type: 'view', view: 'overview' } });
  }
  if (/\b(brief|briefing|status|report|due today|what s due|whats due|today|summary|good morning)\b/.test(text))
    return say(briefingText(), { action: { type: 'view', view: 'overview' } });

  // add task <title> to <project> ...
  let m = text.match(/^(?:add|create|new) (?:a )?task (.+?) (?:to|for|in) (.+)$/);
  if (m) {
    const tail = m[2];
    const project = findProject(tail.replace(/\b(daily|weekly|monthly|quarterly|critical|high|medium|low|due .*|priority)\b/g, ''));
    if (!project) return say(`I could not find a project matching ${tail}.`);
    const frequency = (tail.match(/\b(daily|weekly|monthly|quarterly)\b/) || [])[1];
    const severity = (tail.match(/\b(critical|high|medium|low)\b/) || [])[1];
    const t = store.createTask(project.id, { title: m[1].replace(/^\w/, (c) => c.toUpperCase()),
      frequency: frequency ? frequency[0].toUpperCase() + frequency.slice(1) : 'One-time',
      severity: severity ? severity[0].toUpperCase() + severity.slice(1) : 'Medium', dueDate: parseWhen(tail) });
    return say(`Added ${t.title} to ${project.name}${t.dueDate ? `, due ${t.dueDate}` : ''}.`, { action: { type: 'project', id: project.id } });
  }

  // mark <task> done / complete <task>
  m = text.match(/^(?:mark|set) (.+?) (?:as )?(?:done|complete|completed|finished)$/) || text.match(/^(?:complete|finish|done with|i finished|i completed) (.+)$/);
  if (m) {
    const t = findTask(m[1]);
    if (!t) return say(`I could not find a task matching ${m[1]}.`);
    store.updateTask(t.id, { status: 'Done' });
    return say(`Marked ${t.title} as done.${t.frequency !== 'One-time' ? ` Next ${t.frequency.toLowerCase()} cycle is scheduled.` : ''}`, { action: { type: 'project', id: t.projectId } });
  }

  // how is <project> going / progress of <project>
  m = text.match(/(?:how is|how s|progress (?:of|on|for)|status of|update on) (.+?)(?: going| doing)?$/);
  if (m) {
    const p = findProject(m[1]);
    if (p) {
      const pr = projectProgress(p.id);
      return say(pr.total ? `${p.name} is ${pr.percent} percent complete. ${pr.done} of ${pr.total} tasks done${pr.overdue ? `, ${pr.overdue} overdue` : ''}.` : `${p.name} has no tasks yet.`, { action: { type: 'project', id: p.id } });
    }
  }

  m = text.match(/^(?:open|show|go to|display) (.+)$/);
  if (m) {
    if (/\b(overview|home|dashboard)\b/.test(m[1])) return say('Overview.', { action: { type: 'view', view: 'overview' } });
    if (/\b(alert|alerts|notifications)\b/.test(m[1])) return say('Alerts.', { action: { type: 'view', view: 'alerts' } });
    const p = findProject(m[1]); if (p) return say(`Opening ${p.name}.`, { action: { type: 'project', id: p.id } });
  }

  const p = findProject(text);
  if (p) return say(`Opening ${p.name}.`, { action: { type: 'project', id: p.id } });
  return say(`I didn't catch a command in "${raw}". Say help to hear what I can do.`);
}
