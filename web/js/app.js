import { icon, hydrateIcons } from './icons.js';
import { play, setSound, soundOn } from './sound.js';
import { initVoice, listenOnce, startWake, stop as stopVoice, voiceMode, voiceSupported, speak, setVoiceGender, voiceGender, voiceName } from './voice.js';

// ------------------------------------------------------------ helpers
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const FREQS = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'One-time'];
const SEVS = ['Critical', 'High', 'Medium', 'Low'];
const STATUSES = ['Not Started', 'In Progress', 'Blocked', 'Done'];
const THEMES = [
  ['glass', 'Glassmorphism', 'radial-gradient(circle at 50% 0%,#0f3b35,#050c0c 75%)'],
  ['minimal', 'Minimalism', 'linear-gradient(135deg,#ffffff,#eef1f1)'],
  ['skeuo', 'Skeuomorphism', 'linear-gradient(180deg,#4a423c,#2a2623)'],
  ['clay', 'Claymorphism', 'linear-gradient(135deg,#eef4f5,#d2efe6)'],
  ['flat', 'Flat design', 'linear-gradient(90deg,#182423 50%,#2fd6a6 50%)'],
  ['material', 'Material design', 'linear-gradient(180deg,#dcecf3,#f7f5f2)'],
];
const SEV_COLOR = { Critical: 'var(--crit)', High: 'var(--high)', Medium: 'var(--med)', Low: 'var(--low)' };
const fmtDue = (iso) => { if (!iso) return '—'; const d = new Date(iso); return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }); };
const ago = (iso) => { const s = (Date.now() - new Date(iso)) / 1000; return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };

let S = null; // server state
const params = new URLSearchParams(location.search);
if (params.get('pin')) store.set('sbk.pin', params.get('pin'));
let pin = store.get('sbk.pin', '');

async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', 'x-pin': pin, ...(opts.headers || {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 401) { pin = prompt('Enter the Subatonik PIN') || ''; store.set('sbk.pin', pin); return api(path, opts); }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res.json();
}
async function load() { S = await api('/api/state'); if (S.settings.assistant_voice && S.settings.assistant_voice !== voiceGender()) setVoiceGender(S.settings.assistant_voice); render(); }
async function chooseVoice(g, announce = true) {
  setVoiceGender(g); play('click');
  document.querySelectorAll('[data-voice]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.voice === g)));
  if (announce) speak(g === 'female' ? `Hi${S?.settings.owner_name ? ' ' + S.settings.owner_name : ''}, I'll be your voice from now on.` : `Hey${S?.settings.owner_name ? ' ' + S.settings.owner_name : ''}, I'm back on voice duty.`);
  try { await api('/api/settings', { method: 'PUT', body: { assistant_voice: g } }); } catch {}
  render();
}

// ------------------------------------------------------------ theme
function setTheme(t) {
  document.documentElement.dataset.theme = t; store.set('sbk.theme', t);
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor;
}
setTheme(store.get('sbk.theme', 'glass'));

// ------------------------------------------------------------ router + render
function route() { const h = location.hash.replace(/^#\/?/, ''); if (h.startsWith('p/')) return { view: 'project', id: h.slice(2) }; if (h === 'alerts') return { view: 'alerts' }; if (h.startsWith('v/')) return { view: 'saved', id: h.slice(2) }; return { view: 'overview' }; }
let projectTab = 'All';
function render() {
  if (!S) return;
  renderChrome(); renderSidebar();
  const r = route(); const v = $('#view');
  v.innerHTML = r.view === 'project' ? projectView(r.id) : r.view === 'alerts' ? alertsView() : r.view === 'saved' ? savedView(r.id) : overviewView();
  hydrateIcons(v);
  if (r.view === 'overview') { animateCore(); wireTrend(); }
  const navKey = r.view === 'saved' ? `v/${r.id}` : r.view;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === navKey));
}
window.addEventListener('hashchange', () => { projectTab = 'All'; document.body.classList.remove('nav-open'); render(); $('#view').scrollTop = 0; play('click'); });

function renderChrome() {
  const card = $('#syncCard'); card.dataset.s = S.sync.enabled ? S.sync.status : 'local';
  $('#syncTitle').textContent = S.sync.enabled ? (S.sync.status === 'error' ? 'SYNC ERROR' : 'SHEETS SYNCED') : 'LOCAL ONLY';
  $('#syncAgo').textContent = S.sync.lastPull ? ago(S.sync.lastPull) + ' ago' : '';
  const store_ = S.storage === 'sqlite' ? 'Saved in SQLite' : 'Saved locally';
  $('#syncNote').textContent = S.sync.error ? S.sync.error.slice(0, 40) : S.sync.enabled ? `${store_} · two-way with Sheets` : `${store_} · Sheets off`;
  $('#syncCard').title = S.sync.error || '';
  const link = $('#sheetLink'); link.hidden = !S.server.sheetId; if (S.server.sheetId) link.href = `https://docs.google.com/spreadsheets/d/${S.server.sheetId}/edit`;
  const b = $('#unreadBadge'); b.hidden = !S.unread; b.textContent = S.unread > 99 ? '99+' : S.unread;
  $('#navUnread').textContent = S.unread || '';
  $('#navAttention').textContent = (S.agenda.overdue.length + S.agenda.today.length) || '';
  $('#wsMeta').textContent = `${S.projects.length} projects · ${S.tasks.length} tasks`;
  $('#avatar').textContent = (S.settings.owner_name || 'R').trim()[0].toUpperCase();
  $('#savedViews').innerHTML = SAVED_VIEWS.map(([id, label, c, fn]) => `<a href="#/v/${id}" data-nav="v/${id}" class="${location.hash === '#/v/' + id ? 'active' : ''}"><i class="vdot" style="background:${c}"></i>${label}<b class="count">${fn().length}</b></a>`).join('');
}

function renderSidebar() {
  const f = ($('#projectFilter').value || '').toLowerCase();
  const groups = {};
  for (const p of S.projects) if (!f || p.name.toLowerCase().includes(f) || p.category.toLowerCase().includes(f)) (groups[p.category || 'Uncategorised'] ||= []).push(p);
  const cur = route().id;
  $('#projectNav').innerHTML = Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([cat, ps]) => `
    <div class="cat">${esc(cat)}</div>
    ${ps.map((p) => `<a class="project-link ${p.id === cur ? 'active' : ''}" href="#/p/${p.id}">
      <span class="name"><i class="dot" style="background:${esc(p.color)}"></i><span>${esc(p.name)}</span></span>
      ${p.progress.overdue ? `<span class="flag" title="${p.progress.overdue} overdue">${p.progress.overdue}!</span>` : `<span class="mini-bar" title="${p.progress.percent}%"><i style="width:${p.progress.percent}%"></i></span>`}
    </a>`).join('')}`).join('') || '<p class="empty">No projects match.</p>';
}

// ------------------------------------------------------------ overview
let trendDays = Number(store.get('sbk.trend', '14'));
let attnTab = 'attention';
let insightDismissed = false;
const DAY = 864e5;
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const hoursLeft = (iso) => (new Date(iso) - Date.now()) / 36e5;
const clockText = (iso) => { if (!iso) return '—'; const h = hoursLeft(iso), a = Math.abs(h); const s = a >= 48 ? `${Math.round(a / 24)}d` : a >= 1 ? `${Math.round(a)}h` : `${Math.max(1, Math.round(a * 60))}m`; return h < 0 ? `−${s}` : s; };
const statusClass = (t) => (t.overdue ? 'overdue' : t.status === 'In Progress' ? 'progress' : t.status === 'Blocked' ? 'blocked' : t.cycleDone || t.status === 'Done' ? 'done' : '');
const statusText = (t) => (t.overdue ? 'Overdue' : t.cycleDone ? 'Done this cycle' : t.status);
const openTasks = () => S.tasks.filter((t) => !t.cycleDone && t.status !== 'Done');
function withProject(t) { const p = S.projects.find((x) => x.id === t.projectId) || {}; return { ...t, projectName: t.projectName || p.name, projectColor: t.projectColor || p.color }; }

const SAVED_VIEWS = [
  ['attention', 'Needs attention', 'var(--accent-2)', () => [...S.agenda.overdue, ...S.agenda.today]],
  ['critical', 'Critical', 'var(--crit)', () => openTasks().filter((t) => t.severity === 'Critical')],
  ['blocked', 'Blocked', 'var(--high)', () => openTasks().filter((t) => t.status === 'Blocked')],
  ['week', 'Due this week', 'var(--low)', () => [...S.agenda.overdue, ...S.agenda.today, ...S.agenda.upcoming]],
  ['daily', 'Daily routine', 'var(--accent)', () => S.tasks.filter((t) => t.frequency === 'Daily')],
  ['weekly', 'Weekly', 'var(--accent)', () => S.tasks.filter((t) => t.frequency === 'Weekly')],
  ['monthly', 'Monthly & quarterly', 'var(--accent)', () => S.tasks.filter((t) => t.frequency === 'Monthly' || t.frequency === 'Quarterly')],
];

function kpis() {
  const open = openTasks(), a = S.agenda;
  const total = S.projects.reduce((s, p) => s + p.progress.total, 0);
  const overall = total ? Math.round(S.projects.reduce((s, p) => s + p.progress.percent * p.progress.total, 0) / total) : 0;
  const weekAgo = Date.now() - 7 * DAY;
  const doneWeek = (S.completions || []).filter((c) => new Date(c.doneAt) >= weekAgo).length;
  const crit = open.filter((t) => t.severity === 'Critical').length;
  const k = (icon_, label, value, pill) => `<div class="kpi"><span>${icon(icon_)}${label}</span><div><b class="num">${value}</b>${pill || ''}</div></div>`;
  return `<section class="kpis">
    ${k('layers', 'OPEN TASKS', open.length, crit ? `<span class="pill warn">${crit} critical</span>` : '<span class="pill neutral">0 critical</span>')}
    ${k('clock', 'OVERDUE', a.overdue.length, a.overdue.length ? '<span class="pill bad">act now</span>' : '<span class="pill good">clear</span>')}
    ${k('calendar', 'DUE TODAY', a.today.length, `<span class="pill neutral">+${a.upcoming.length} this week</span>`)}
    ${k('check', 'DONE · 7 DAYS', doneWeek, doneWeek ? '<span class="pill good">↗ logged</span>' : '')}
    ${k('gauge', 'OVERALL PROGRESS', `${overall}<small>%</small>`, `<span class="pill neutral">${S.projects.filter((p) => p.status === 'Active').length} active</span>`)}
  </section>`;
}

function trendCard() {
  const today = startOfDay(Date.now()), past = Math.floor(trendDays / 3);
  const days = Array.from({ length: trendDays }, (_, i) => new Date(today.getTime() + (i - past) * DAY));
  const key = (d) => startOfDay(d).getTime();
  const due = {}, done = {};
  for (const t of S.tasks) {
    if (t.nextDue && !t.cycleDone && t.status !== 'Done') { const k = key(new Date(t.nextDue)); due[k] = (due[k] || 0) + 1; }
  }
  for (const c of S.completions || []) { const k = key(new Date(c.doneAt)); done[k] = (done[k] || 0) + 1; }
  const series = days.map((d) => ({ d, due: due[key(d)] || 0, done: done[key(d)] || 0 }));
  const sumDue = series.reduce((s, x) => s + x.due, 0), sumDone = series.reduce((s, x) => s + x.done, 0);
  const W = 720, H = 190, padB = 22, max = Math.max(3, ...series.map((x) => x.due));
  const cw = W / series.length, y = (v) => (H - padB) - (v / max) * (H - padB - 14);
  const pts = (k) => series.map((x, i) => [i * cw + cw / 2, y(x[k])]);
  const smooth = (p) => p.map(([x, yy], i) => { if (!i) return `M${x},${yy}`; const [px, py] = p[i - 1]; const mx = (px + x) / 2; return `C${mx},${py} ${mx},${yy} ${x},${yy}`; }).join(' ');
  // line = cumulative workload still open (due so far minus completed), smoothed like the samples' wave
  let run = 0; const cum = series.map((x) => (run = Math.max(0, run + x.due - x.done)));
  const cmax = Math.max(max, ...cum); const cy2 = (v) => (H - padB) - (v / cmax) * (H - padB - 14);
  const cumP = cum.map((v, i) => [i * cw + cw / 2, cy2(v)]);
  const labelEvery = Math.ceil(series.length / 6);
  const fmt = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }).toUpperCase();
  const ti = series.findIndex((x) => key(x.d) === today.getTime());
  return `<section class="card panel trend">
    <div class="card-head"><span class="ic">${icon('calendar')}</span><div><h2>Workload timeline</h2><small>BARS: DUE PER DAY · LINE: OPEN LOAD · ${trendDays} DAYS</small></div>
      <div class="end seg">${[7, 14, 30].map((n) => `<button data-trend="${n}" aria-pressed="${n === trendDays}">${n}D</button>`).join('')}</div></div>
    <div class="mini-stats"><div><span>DUE</span><b class="num">${sumDue}</b></div><div><span>COMPLETED</span><b class="num">${sumDone}</b></div>
      <div><span>BACKLOG</span><b class="num ${S.agenda.overdue.length ? 'up' : ''}">${S.agenda.overdue.length ? '+' : ''}${S.agenda.overdue.length}</b></div></div>
    <svg class="chart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Tasks due and completed per day">
      ${series.map((x, i) => `<rect class="col ${i === ti ? 'today' : ''}" x="${i * cw + cw * 0.18}" y="6" width="${cw * 0.64}" height="${H - padB - 6}" rx="${Math.min(10, cw * 0.3)}"/>`).join('')}
      ${series.map((x, i) => (x.due ? `<rect class="colfill ${i === ti ? 'today' : ''}" x="${i * cw + cw * 0.18}" y="${y(x.due)}" width="${cw * 0.64}" height="${H - padB - y(x.due)}" rx="${Math.min(10, cw * 0.3)}"/>` : '')).join('')}
      <path class="line" d="${smooth(cumP)}" vector-effect="non-scaling-stroke"/>
      ${ti >= 0 ? `<circle class="dotp" cx="${cumP[ti][0]}" cy="${cumP[ti][1]}" r="4.5"/>` : ''}
      ${series.map((x, i) => (i % labelEvery === 0 ? `<text class="axis" x="${i * cw + cw / 2}" y="${H - 4}" text-anchor="middle">${i === ti ? 'TODAY' : fmt(x.d)}</text>` : '')).join('')}
      ${series.map((x, i) => `<rect class="hit" data-i="${i}" x="${i * cw}" y="0" width="${cw}" height="${H}"/>`).join('')}
    </svg>
    <div class="tip" hidden></div>
    <script type="application/json" class="trend-data">${JSON.stringify(series.map((x, i) => ({ d: fmt(x.d), due: x.due, done: x.done, load: cum[i] })))}</script>
  </section>`;
}

function gaugeCard() {
  const open = openTasks().filter((t) => t.nextDue);
  const onTime = open.length ? Math.round(open.filter((t) => !t.overdue).length / open.length * 100) : 100;
  const n = 46, r = 118, cx = 140, cy = 140;
  const ticks = Array.from({ length: n }, (_, i) => {
    const a = Math.PI + (i / (n - 1)) * Math.PI, long = i % 5 === 0;
    const r1 = long ? r - 22 : r - 16, x1 = cx + r1 * Math.cos(a), y1 = cy + r1 * Math.sin(a), x2 = cx + r * Math.cos(a), y2 = cy + r * Math.sin(a);
    const on = i / (n - 1) * 100 <= onTime, target = Math.abs(i / (n - 1) * 100 - 90) < 1.2;
    return `<line class="tk ${target ? 'target' : on ? 'on' : ''}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
  }).join('');
  const next = openTasks().filter((t) => t.nextDue && !t.overdue).sort((a, b) => new Date(a.nextDue) - new Date(b.nextDue))[0];
  const within24 = openTasks().filter((t) => t.nextDue && !t.overdue && hoursLeft(t.nextDue) <= 24).length;
  return `<section class="card panel">
    <div class="card-head"><span class="ic">${icon('gauge')}</span><div><h2>On-time score</h2><small>OPEN TASKS NOT OVERDUE · TARGET 90%</small></div></div>
    <div class="gauge-wrap">
      <div class="gauge"><svg viewBox="0 0 280 178" aria-hidden="true">${ticks}</svg>
        <div class="gauge-center"><b class="num">${onTime}<small>%</small></b><p>${open.length - S.agenda.overdue.length} of ${open.length} on track</p></div></div>
      <div class="side-stat"><small>IF NOTHING MOVES</small>
        <b class="num warn">${next ? clockText(next.nextDue) : '—'}</b><p>until the next deadline</p>
        <b class="num">${within24}</b><p>task${within24 === 1 ? '' : 's'} fall due within 24 h</p>
        ${next ? `<code>${esc(next.id)} · ${esc(next.title.slice(0, 22))}</code>` : '<code>nothing scheduled</code>'}</div>
    </div></section>`;
}

function pipelineCard() {
  const open = openTasks();
  const cols = [
    ['TO DO', open.filter((t) => t.status === 'Not Started' && !t.overdue).length, 'var(--muted)'],
    ['ACTIVE', open.filter((t) => t.status === 'In Progress' && !t.overdue).length, 'var(--accent)'],
    ['BLOCKED', open.filter((t) => t.status === 'Blocked' && !t.overdue).length, 'var(--high)'],
    ['OVERDUE', S.agenda.overdue.length, 'var(--crit)'],
    ['DONE', S.tasks.filter((t) => t.cycleDone || t.status === 'Done').length, 'var(--accent-2)'],
  ];
  const segs = 18, max = Math.max(1, ...cols.map((c) => c[1]));
  return `<section class="card panel">
    <div class="card-head"><span class="ic">${icon('layers')}</span><div><h2>Task pipeline</h2><small>${S.tasks.length} TASKS · BY STAGE</small></div></div>
    <div class="pipe">${cols.map(([, v, c]) => { const on = v ? Math.max(1, Math.round(v / max * segs)) : 0; return `<div class="stack" style="--c:${c}">${Array.from({ length: segs }, (_, i) => `<i class="${i < on ? 'on' : ''}"></i>`).join('')}</div>`; }).join('')}</div>
    <div class="pipe-labels">${cols.map(([l, v, c]) => `<div><span>${l}</span><b class="num" style="color:${l === 'OVERDUE' && v ? c : 'inherit'}">${v}</b></div>`).join('')}</div>
  </section>`;
}

function attentionCard() {
  const tabs = { attention: ['Needs attention', [...S.agenda.overdue, ...S.agenda.today]], today: ['Due today', S.agenda.today], week: ['This week', S.agenda.upcoming] };
  const list = tabs[attnTab][1];
  return `<section class="card panel">
    <div class="card-head"><div class="tabs-inline" role="tablist" data-attn-tabs>${Object.entries(tabs).map(([k, [l, arr]]) => `<button role="tab" data-attn="${k}" aria-selected="${k === attnTab}">${l}<b>${arr.length}</b></button>`).join('')}</div></div>
    ${list.length ? `<table class="attn"><thead><tr><th></th><th>TASK</th><th>STATUS</th><th style="text-align:right">CLOCK</th></tr></thead><tbody>
      ${list.slice(0, 6).map((t) => `<tr>
        <td style="width:30px"><button class="check" data-done="${t.id}" aria-label="Mark ${esc(t.title)} done">${icon('check')}</button></td>
        <td><b class="title" data-edit="${t.id}">${esc(t.title)}</b><small class="proj-line"><i class="dot" style="background:${esc(t.projectColor)}"></i>${esc(t.projectName)} · ${esc(t.severity)}</small></td>
        <td><span class="status ${statusClass(t)}">${statusText(t)}</span></td>
        <td class="clock-cell ${t.overdue ? 'bad' : hoursLeft(t.nextDue) < 24 ? 'warn' : ''}">${clockText(t.nextDue)}</td></tr>`).join('')}
      </tbody></table>
      <div class="foot"><span>Showing ${Math.min(6, list.length)} of ${list.length} · sorted by severity, then clock</span><a href="#/v/${attnTab === 'today' ? 'attention' : attnTab === 'week' ? 'week' : 'attention'}">Open queue ›</a></div>`
    : `<p class="empty">${attnTab === 'week' ? 'Nothing else is due in the next 7 days.' : 'Nothing needs attention right now.'}</p>`}
  </section>`;
}

function assistantCard() {
  const a = S.agenda, urgent = [...a.overdue, ...a.today];
  const top = urgent[0];
  let insight, meta = '', lapse = '';
  if (!S.tasks.length) insight = `${S.projects.length} projects are ready. Add your first tasks — try “add task launch lookbook to WeftonCopper, high, due Friday”.`;
  else if (!urgent.length) insight = a.upcoming.length ? `You're clear today. ${a.upcoming.length} task${a.upcoming.length > 1 ? 's' : ''} fall due this week — next is “${a.upcoming[0].title}”.` : 'All clear. Nothing is due in the next 7 days.';
  else {
    const byProj = {}; for (const t of urgent) byProj[t.projectName] = (byProj[t.projectName] || 0) + 1;
    const [pname, pc] = Object.entries(byProj).sort((x, y) => y[1] - x[1])[0];
    insight = a.overdue.length
      ? `${a.overdue.length} task${a.overdue.length > 1 ? 's are' : ' is'} overdue${pc > 1 ? `, ${pc} in ${pname}` : ''}. Start with “${top.title}”.`
      : `${a.today.length} task${a.today.length > 1 ? 's' : ''} due today. Finish “${top.title}” before ${new Date(top.nextDue).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`;
    meta = `${icon('clock')} ${esc(top.projectName)} · ${esc(top.severity)}`;
    const nextOpen = [...a.today, ...a.upcoming].sort((x, y) => new Date(x.nextDue) - new Date(y.nextDue))[0];
    if (nextOpen) { const h = Math.max(0, hoursLeft(nextOpen.nextDue)); lapse = `<div class="lapse"><div><span>Next deadline in</span><span class="mono">${clockText(nextOpen.nextDue)}</span></div><div class="bar"><i style="width:${Math.max(4, 100 - Math.min(100, h / 24 * 100))}%"></i></div></div>`; }
  }
  return `<section class="card panel assistant">
    <button class="orb" id="orbBtn" aria-label="Talk to Subatonik"></button>
    <h3>Subatonik assistant</h3><span class="kicker">Live insight · say “Subatonik…”</span>
    <div class="seg voice-seg" role="group" aria-label="Assistant voice">${['male', 'female'].map((g) => `<button data-voice="${g}" aria-pressed="${voiceGender() === g}">${g === 'male' ? 'Male' : 'Female'}</button>`).join('')}</div>
    ${insightDismissed ? '<p class="insight">Insight dismissed. Ask me anything about your projects.</p>' : `<p class="insight">${esc(insight)}</p>${meta ? `<span class="meta">${meta}</span>` : ''}${lapse}`}
    <div class="toolbar">${urgent.length && !insightDismissed ? `<a class="btn primary sm" href="#/v/attention">Review ${urgent.length} task${urgent.length > 1 ? 's' : ''}</a><button class="btn ghost sm" data-action="dismiss">Dismiss</button>` : '<button class="btn primary sm" data-action="briefing">Play briefing</button>'}</div>
    <div class="chips">${['What’s overdue?', 'Briefing', 'How is Camoron going?'].map((c) => `<button class="chip" data-say="${esc(c)}">${esc(c)}</button>`).join('')}</div>
  </section>`;
}

function projectsCard() {
  const total = S.projects.reduce((s, p) => s + p.progress.total, 0);
  const overall = total ? Math.round(S.projects.reduce((s, p) => s + p.progress.percent * p.progress.total, 0) / total) : 0;
  const sorted = [...S.projects].sort((a, b) => (b.progress.overdue - a.progress.overdue) || (b.progress.total - a.progress.total) || a.name.localeCompare(b.name));
  return `<div class="row r3">
    <section class="card panel"><div class="card-head"><span class="ic">${icon('core')}</span><div><h2>Portfolio core</h2><small>ONE ARC PER PROJECT · TAP TO OPEN</small></div></div>
      <div class="core">${coreSvg()}<div class="core-center"><strong class="num">${overall}<small>%</small></strong><span>across ${total} task${total === 1 ? '' : 's'}</span></div></div></section>
    <section class="card panel"><div class="card-head"><span class="ic">${icon('grid')}</span><div><h2>Projects</h2><small>${S.projects.length} PROJECTS · SORTED BY ATTENTION</small></div>
      <div class="end"><button class="btn sm" data-action="add-project">${icon('plus')}Add project</button></div></div>
      <div class="plist">${sorted.map((p) => `<div class="prow" data-open="${p.id}" tabindex="0" style="--pc:${esc(p.color)}">
        <div><b><i class="dot" style="background:${esc(p.color)}"></i><span>${esc(p.name)}</span></b><small>${esc(p.category)}${p.progress.overdue ? ` · <span style="color:var(--crit)">${p.progress.overdue} overdue</span>` : ` · ${p.progress.done}/${p.progress.total}`}</small></div>
        <div class="bar"><i style="width:${p.progress.percent}%"></i></div><em>${p.progress.percent}%</em></div>`).join('')}</div>
    </section></div>`;
}

function overviewView() {
  const a = S.agenda, need = a.overdue.length + a.today.length;
  const h = new Date().getHours(), greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return `
  <div class="page-head"><div><h1>Overview</h1><p>${greet}${S.settings.owner_name ? `, ${esc(S.settings.owner_name)}` : ''}. ${need ? `${need} task${need > 1 ? 's need' : ' needs'} attention today.` : 'Nothing needs attention today.'}</p></div>
    <div class="toolbar"><select class="select" id="jumpProject" aria-label="Jump to project"><option value="">All projects</option>${S.projects.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select>
      <button class="btn primary" data-action="quick-task">${icon('plus')}New task</button></div></div>
  ${kpis()}
  <div class="row r1">${trendCard()}${gaugeCard()}</div>
  <div class="row r2">${pipelineCard()}${attentionCard()}${assistantCard()}</div>
  ${projectsCard()}`;
}
function briefing() {
  const a = S.agenda, name = S.settings.owner_name || '', h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  if (!a.overdue.length && !a.today.length) return `${greet}${name ? `, ${name}` : ''}. Nothing is due today.`;
  return `${greet}${name ? `, ${name}` : ''}. ${a.overdue.length} overdue, ${a.today.length} due today.`;
}

// generic task list (saved views)
function savedView(id) {
  const v = SAVED_VIEWS.find((x) => x[0] === id); if (!v) return overviewView();
  const list = v[3]().map(withProject).sort((a, b) => (SEVS.indexOf(a.severity) - SEVS.indexOf(b.severity)) || (new Date(a.nextDue || 8e15) - new Date(b.nextDue || 8e15)));
  return `<div class="page-head"><div><h1>${v[1]}</h1><p>${list.length} task${list.length === 1 ? '' : 's'} across ${new Set(list.map((t) => t.projectId)).size} projects.</p></div></div>
  <section class="tasks panel">${list.length ? `<table><thead><tr><th></th><th>TASK</th><th>PROJECT</th><th>SEVERITY</th><th>STATUS</th><th>OCCURRENCE</th><th>NEXT DUE</th><th style="text-align:right">CLOCK</th></tr></thead><tbody>
    ${list.map((t) => `<tr class="${t.overdue ? 'overdue' : ''}">
      <td style="width:30px"><button class="check ${t.cycleDone || t.status === 'Done' ? 'on' : ''}" data-done="${t.id}" aria-label="Mark done">${icon('check')}</button></td>
      <td><b class="title" data-edit="${t.id}">${esc(t.title)}</b><small>${esc(t.id)}</small></td>
      <td><a href="#/p/${t.projectId}" style="display:flex;align-items:center;gap:8px"><i class="dot" style="background:${esc(t.projectColor)}"></i>${esc(t.projectName)}</a></td>
      <td><span class="sev ${t.severity}">${t.severity}</span></td>
      <td><span class="status ${statusClass(t)}">${statusText(t)}</span></td>
      <td>${esc(t.frequency)}</td><td class="num">${fmtDue(t.nextDue)}</td>
      <td class="clock-cell ${t.overdue ? 'bad' : ''}">${t.cycleDone ? '✓' : clockText(t.nextDue)}</td></tr>`).join('')}</tbody></table>`
    : '<p class="empty" style="padding:24px 8px">No tasks in this view.</p>'}</section>`;
}
function wireTrend() {
  const card = document.querySelector('.trend'); if (!card) return;
  const data = JSON.parse(card.querySelector('.trend-data').textContent); const tip = card.querySelector('.tip');
  card.querySelectorAll('.hit').forEach((h) => {
    h.addEventListener('mouseenter', () => {
      const x = data[+h.dataset.i]; const r = h.getBoundingClientRect(), c = card.getBoundingClientRect();
      tip.innerHTML = `<b>${x.d}</b><div><span><i style="background:color-mix(in srgb,var(--accent) 45%,transparent)"></i>Due</span><span class="mono">${x.due}</span></div><div><span><i style="background:var(--muted)"></i>Completed</span><span class="mono">${x.done}</span></div><div><span><i style="background:var(--accent)"></i>Open load</span><span class="mono">${x.load}</span></div>`;
      tip.hidden = false; tip.style.left = `${Math.min(c.width - 180, Math.max(8, r.left - c.left + r.width / 2 - 80))}px`; tip.style.top = `${r.top - c.top + 20}px`;
    });
    h.addEventListener('mouseleave', () => (tip.hidden = true));
  });
}

function coreSvg() {
  const ps = S.projects, n = Math.max(ps.length, 1), cx = 160, R = 138, gap = 2.4;
  const pt = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cx + r * Math.sin(a)]; };
  const arcPath = (a0, a1, r) => { const [x0, y0] = pt(a0, r), [x1, y1] = pt(a1, r); return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };
  const seg = 360 / n;
  const arcs = ps.map((p, i) => {
    const a0 = i * seg + gap / 2, a1 = (i + 1) * seg - gap / 2; const len = (a1 - a0) * Math.PI / 180 * R;
    return `<path class="track" stroke-width="12" d="${arcPath(a0, a1, R)}"/>
      <path class="arc${p.progress.percent ? '' : ' zero'}" data-p="${p.id}" stroke="${esc(p.color)}" stroke-width="12" d="${arcPath(a0, a1, R)}" stroke-dasharray="${len.toFixed(1)}" stroke-dashoffset="${len.toFixed(1)}" data-target="${(len * (1 - p.progress.percent / 100)).toFixed(1)}"><title>${esc(p.name)} — ${p.progress.percent}%</title></path>`;
  }).join('');
  return `<svg viewBox="0 0 320 320" role="img" aria-label="Progress of each project">
    <circle class="halo" cx="160" cy="160" r="112"/>
    <circle cx="160" cy="160" r="112" fill="none" stroke="var(--line)" stroke-dasharray="2 6"/>${arcs}</svg>`;
}
function animateCore() {
  requestAnimationFrame(() => document.querySelectorAll('.core .arc').forEach((a) => { a.style.strokeDashoffset = a.dataset.target; }));
  document.querySelectorAll('.core .arc').forEach((a) => a.addEventListener('click', () => (location.hash = `#/p/${a.dataset.p}`)));
}

// ------------------------------------------------------------ project page
function projectView(id) {
  const p = S.projects.find((x) => x.id === id);
  if (!p) return `<div class="panel" style="padding:24px"><h3>That project no longer exists.</h3><p class="hint">It may have been removed from the sheet. <a href="#/">Back to overview</a></p></div>`;
  const tasks = S.tasks.filter((t) => t.projectId === id);
  const counts = Object.fromEntries(['All', ...FREQS].map((f) => [f, f === 'All' ? tasks.length : tasks.filter((t) => t.frequency === f).length]));
  const shown = tasks.filter((t) => projectTab === 'All' || t.frequency === projectTab)
    .sort((a, b) => (a.cycleDone - b.cycleDone) || (SEVS.indexOf(a.severity) - SEVS.indexOf(b.severity)) || (new Date(a.nextDue || 8e15) - new Date(b.nextDue || 8e15)));
  const pr = p.progress; const C = 2 * Math.PI * 38;
  return `
  <section class="proj-head panel" style="--pc:${esc(p.color)}">
    <div>
      <h1><i class="dot" style="background:${esc(p.color)}"></i>${esc(p.name)}</h1>
      <p>${p.description ? esc(p.description) : 'No description yet. Use Edit project to add goals and context.'}</p>
      <div class="facts">
        <div><span>Category</span> <b>${esc(p.category || '—')}</b></div>
        <div><span>Status</span> <b>${esc(p.status)}</b></div>
        <div><span>Priority</span> <b>${esc(p.priority)}</b></div>
        <div><span>Timeline</span> <b>${esc(p.startDate || '—')} → ${esc(p.targetDate || '—')}</b></div>
        <div><span>Owner</span> <b>${esc(p.owner || '—')}</b></div>
        <div><span>Sheet tab</span> <b>${esc(p.tab)}</b></div>
      </div>
    </div>
    <div style="display:grid;justify-items:end;gap:12px">
      <svg class="ring-sm" viewBox="0 0 92 92" aria-label="${pr.percent}% complete"><circle cx="46" cy="46" r="38" fill="none" stroke="var(--line)" stroke-width="8"/>
        <circle cx="46" cy="46" r="38" fill="none" stroke="${esc(p.color)}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pr.percent / 100)}" transform="rotate(-90 46 46)"/>
        <text x="46" y="52" text-anchor="middle" fill="currentColor" style="font:600 18px var(--font-display)">${pr.percent}%</text></svg>
      <div class="toolbar"><button class="btn" data-action="edit-project" data-id="${p.id}">${icon('edit')}Edit project</button>
        <button class="btn primary" data-action="add-task" data-id="${p.id}">${icon('plus')}Add task</button></div>
    </div>
  </section>
  <div class="tabs" role="tablist">${['All', ...FREQS].map((f) => `<button class="tab" role="tab" aria-selected="${f === projectTab}" data-tab="${f}">${f}<b>${counts[f]}</b></button>`).join('')}</div>
  <section class="tasks panel">${shown.length ? `
    <table><thead><tr><th></th><th>Task</th><th>Severity</th><th>Status</th><th>Progress</th><th>Next due</th><th>Occurrence</th><th></th></tr></thead><tbody>
    ${shown.map((t) => `<tr class="${t.overdue ? 'overdue' : ''}">
      <td><button class="check ${t.cycleDone || t.status === 'Done' ? 'on' : ''}" data-done="${t.id}" aria-label="Mark done">${icon('check')}</button></td>
      <td><b class="title" data-edit="${t.id}">${esc(t.title)}</b><br><small>${esc(t.dueLabel)}${t.snoozedUntil && new Date(t.snoozedUntil) > new Date() ? ' · snoozed' : ''}</small></td>
      <td><select class="inline-select" data-field="severity" data-id="${t.id}" style="color:${SEV_COLOR[t.severity]}">${SEVS.map((s) => `<option ${s === t.severity ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
      <td><select class="inline-select" data-field="status" data-id="${t.id}">${STATUSES.map((s) => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
      <td><div class="progress-cell"><input type="range" min="0" max="100" step="5" value="${t.progress}" data-field="progress" data-id="${t.id}" aria-label="Progress"><span class="num">${t.progress}%</span></div></td>
      <td class="num">${t.cycleDone ? `<small>next ${fmtDue(t.nextDue)}</small>` : fmtDue(t.nextDue)}</td>
      <td>${t.frequency !== 'One-time' ? icon('repeat') : ''} ${esc(t.frequency)}</td>
      <td><button class="icon-btn sm" data-edit="${t.id}" aria-label="Edit ${esc(t.title)}">${icon('edit')}</button></td>
    </tr>`).join('')}</tbody></table>`
    : `<p class="empty" style="padding:24px 8px">${tasks.length ? `No ${projectTab.toLowerCase()} tasks.` : 'No tasks yet. Add one here, type it straight into this project’s tab in the Google Sheet, or say “add task … to ' + esc(p.name) + '”.'}</p>`}
  </section>`;
}

// ------------------------------------------------------------ alerts + rules
function alertsView() {
  return `
  <div class="page-head"><div><h1>Alerts &amp; rules</h1><p>Reminders fire from each task’s due time and the rules for its severity. Rules are also editable in the “Reminder Rules” tab of the sheet.</p></div>
    <div class="toolbar"><button class="btn" data-action="test-alert">${icon('bell')}Send test alert</button><button class="btn" data-action="read-all">${icon('check')}Mark all read</button></div></div>
  <div class="split">
    <section class="feed panel"><h3 style="margin-bottom:8px">Recent alerts</h3>
      ${S.alerts.length ? S.alerts.map((a) => `<div class="alert-row ${a.read ? '' : 'unread'}">
        <span class="sev ${a.severity || 'Low'}">${esc(a.kind)}</span>
        <div><b>${esc(a.title)}</b><p>${esc(a.message)}</p></div>
        <time>${ago(a.at)}</time></div>`).join('') : '<p class="empty">No alerts yet. They appear here and on your phone and watch.</p>'}
    </section>
    <section class="rules panel">
      <h3>Reminder rules</h3>
      <p class="hint">Lead times are counted back from the due time — d days, h hours, m minutes. Overdue tasks repeat at the interval shown. A task’s own Reminder column overrides its severity’s lead times.</p>
      <table><thead><tr><th>Severity</th><th>Lead times</th><th>Repeat if overdue (h)</th><th>Sound</th></tr></thead><tbody>
      ${S.rules.map((r, i) => `<tr><td><span class="sev ${esc(r.severity)}">${esc(r.severity)}</span></td>
        <td><input data-rule="${i}" data-k="leadTimes" value="${esc(r.leadTimes)}"></td>
        <td><input data-rule="${i}" data-k="overdueRepeatHours" type="number" min="1" value="${esc(r.overdueRepeatHours)}"></td>
        <td><select data-rule="${i}" data-k="sound">${['alarm', 'alert', 'chime', 'soft'].map((s) => `<option ${s === r.sound ? 'selected' : ''}>${s}</option>`).join('')}</select></td></tr>`).join('')}
      </tbody></table>
      <h3>Schedule</h3>
      <form class="form" id="settingsForm">
        <label>Your name<input name="owner_name" value="${esc(S.settings.owner_name)}"></label>
        <label>Daily briefing at<input name="morning_briefing" type="time" value="${esc(S.settings.morning_briefing)}"></label>
        <label>Quiet hours (only Critical alerts)<input name="quiet_hours" value="${esc(S.settings.quiet_hours)}" placeholder="23:00-07:00"></label>
        <label>Default due time<input name="daily_due_time" type="time" value="${esc(S.settings.daily_due_time)}"></label>
        <label>Weekly tasks due on<select name="weekly_due_day">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<option ${String(S.settings.weekly_due_day).startsWith(d) ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
        <label>Monthly / quarterly due day<input name="monthly_due_day" type="number" min="1" max="31" value="${esc(S.settings.monthly_due_day)}"></label>
        <div class="full"><button class="btn primary" type="submit">Save rules and schedule</button></div>
      </form>
      <h3>Connect devices</h3>
      <p class="hint">Phones, tablets and watches on the same Wi-Fi can open:</p>
      ${S.server.addresses.map((a) => `<p class="num" style="margin:0">http://${esc(a)}:${S.server.port} &nbsp;·&nbsp; https://${esc(a)}:${S.server.httpsPort} <small class="hint">(voice)</small></p>`).join('')}
      <p class="hint">In the Android app, enter <span class="num">http://${esc(S.server.addresses[0] || 'laptop-ip')}:${S.server.port}</span> as the server address.</p>
    </section>
  </div>`;
}

// ------------------------------------------------------------ modals
const modal = $('#modal');
function openModal(html, onSubmit) {
  modal.innerHTML = html; hydrateIcons(modal); modal.showModal(); play('open');
  const form = modal.querySelector('form');
  form?.addEventListener('submit', async (e) => { e.preventDefault(); if (e.submitter?.value === 'cancel') return modal.close(); await onSubmit(Object.fromEntries(new FormData(form)), e.submitter?.value); });
  modal.querySelector('[autofocus]')?.focus();
}
const opt = (list, v) => list.map((x) => `<option ${x === v ? 'selected' : ''}>${x}</option>`).join('');
const dateVal = (v) => String(v || '').replace(' ', 'T');

function projectForm(p = null) {
  const v = p || { name: '', category: '', description: '', status: 'Active', priority: 'Medium', startDate: '', targetDate: '', owner: S.settings.owner_name || '', color: '#d08a4e' };
  const cats = [...new Set(S.projects.map((x) => x.category).filter(Boolean))];
  openModal(`<form method="dialog"><h3>${p ? 'Edit project' : 'Add project'}</h3>
    <div class="form">
      <label class="full">Name<input name="name" required value="${esc(v.name)}" autofocus></label>
      <label>Category<input name="category" list="cats" value="${esc(v.category)}"><datalist id="cats">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</datalist></label>
      <label>Colour<input name="color" type="color" value="${esc(v.color)}"></label>
      <label class="full">Description<textarea name="description">${esc(v.description)}</textarea></label>
      <label>Status<select name="status">${opt(['Active', 'Planning', 'On Hold', 'Completed', 'Archived'], v.status)}</select></label>
      <label>Priority<select name="priority">${opt(SEVS, v.priority)}</select></label>
      <label>Start date<input name="startDate" type="date" value="${esc(String(v.startDate).slice(0, 10))}"></label>
      <label>Target date<input name="targetDate" type="date" value="${esc(String(v.targetDate).slice(0, 10))}"></label>
      <label>Owner<input name="owner" value="${esc(v.owner)}"></label>
    </div>
    <footer>${p ? `<button class="btn danger" value="delete">${icon('trash')}Delete project</button>` : ''}<button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="save">${p ? 'Save project' : 'Add project'}</button></footer></form>`,
  async (data, action) => {
    if (action === 'delete') {
      if (!confirm(`Delete ${p.name} and all its tasks? Its tab stays in the Google Sheet.`)) return;
      await api(`/api/projects/${p.id}`, { method: 'DELETE' }); modal.close(); location.hash = '#/'; return toast({ title: 'Project deleted', message: p.name });
    }
    const res = p ? await api(`/api/projects/${p.id}`, { method: 'PUT', body: data }) : await api('/api/projects', { method: 'POST', body: data });
    modal.close(); play('done'); await load(); if (!p) location.hash = `#/p/${res.id}`;
  });
}
function taskForm(projectId, t = null) {
  const v = t || { title: '', description: '', frequency: projectTab !== 'All' ? projectTab : 'One-time', severity: 'Medium', status: 'Not Started', progress: 0, startDate: '', dueDate: '', reminder: '', owner: S.settings.owner_name || '', notes: '' };
  const proj = S.projects.find((p) => p.id === (t?.projectId || projectId));
  openModal(`<form method="dialog"><h3>${t ? 'Edit task' : `Add task to ${esc(proj?.name)}`}</h3>
    <div class="form">
      <label class="full">Task<input name="title" required value="${esc(v.title)}" autofocus></label>
      <label class="full">Description<textarea name="description">${esc(v.description)}</textarea></label>
      <label>Occurrence<select name="frequency">${opt(FREQS, v.frequency)}</select></label>
      <label>Severity<select name="severity">${opt(SEVS, v.severity)}</select></label>
      <label>Status<select name="status">${opt(STATUSES, v.status)}</select></label>
      <label>Progress %<input name="progress" type="number" min="0" max="100" value="${esc(v.progress)}"></label>
      <label>Start date<input name="startDate" type="date" value="${esc(String(v.startDate).slice(0, 10))}"></label>
      <label>Due<input name="dueDate" type="datetime-local" value="${esc(dateVal(v.dueDate).length === 10 ? dateVal(v.dueDate) + 'T' + (S.settings.daily_due_time || '18:00') : dateVal(v.dueDate))}"></label>
      <label>Reminder override<input name="reminder" placeholder="e.g. 1d,2h — blank uses rules" value="${esc(v.reminder)}"></label>
      <label>Owner<input name="owner" value="${esc(v.owner)}"></label>
      <label class="full">Notes<textarea name="notes">${esc(v.notes)}</textarea></label>
      <p class="hint full">Recurring tasks don’t need a due date: they fall due every day / week / month / quarter using the schedule on the Alerts page.</p>
    </div>
    <footer>${t ? `<button class="btn danger" value="delete">${icon('trash')}Delete task</button>` : ''}<button class="btn ghost" value="cancel">Cancel</button><button class="btn primary" value="save">${t ? 'Save task' : 'Add task'}</button></footer></form>`,
  async (data, action) => {
    if (action === 'delete') { await api(`/api/tasks/${t.id}`, { method: 'DELETE' }); modal.close(); await load(); return toast({ title: 'Task deleted', message: t.title }); }
    data.dueDate = (data.dueDate || '').replace('T', ' ');
    t ? await api(`/api/tasks/${t.id}`, { method: 'PUT', body: data }) : await api(`/api/projects/${projectId}/tasks`, { method: 'POST', body: data });
    modal.close(); play('done'); await load();
  });
}
function themePicker() {
  const cur = document.documentElement.dataset.theme;
  openModal(`<form method="dialog"><h3>Appearance &amp; assistant</h3>
    <div class="theme-grid">${THEMES.map(([id, name, bg]) => `<button type="button" class="theme-opt" data-theme-pick="${id}" aria-pressed="${id === cur}"><div class="sw" style="background:${bg}"></div>${name}</button>`).join('')}</div>
    <div class="form" style="margin-top:20px">
      <label class="full">Assistant voice<span class="seg voice-seg" style="justify-self:start">${['male', 'female'].map((g) => `<button type="button" data-voice="${g}" aria-pressed="${voiceGender() === g}">${g === 'male' ? 'Male' : 'Female'}</button>`).join('')}</span><small class="hint">Using: ${esc(voiceName())}</small></label>
      <label><span><input type="checkbox" name="sound" ${soundOn() ? 'checked' : ''}> Interface sounds</span></label>
      <label><span><input type="checkbox" name="wake" ${store.get('sbk.wake') === 'on' ? 'checked' : ''} ${voiceSupported ? '' : 'disabled'}> Always listen for “Subatonik”</span></label>
      <label><span><input type="checkbox" name="speakAlerts" ${store.get('sbk.speakAlerts', 'on') === 'on' ? 'checked' : ''}> Speak critical alerts aloud</span></label>
      <label><span><input type="checkbox" name="notify" ${typeof Notification !== 'undefined' && Notification.permission === 'granted' ? 'checked' : ''}> Desktop notifications</span></label>
      ${voiceSupported ? '' : '<p class="hint full">Voice needs Chrome or Edge on https:// or localhost. On other devices, open the https:// address shown on the Alerts page.</p>'}
    </div>
    <footer><button class="btn primary" value="save">Done</button></footer></form>`,
  async (data) => {
    setSound(!!data.sound); store.set('sbk.speakAlerts', data.speakAlerts ? 'on' : 'off');
    store.set('sbk.wake', data.wake ? 'on' : 'off'); data.wake ? startWake() : voiceMode() === 'wake' && stopVoice();
    if (data.notify && typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission();
    modal.close();
  });
  modal.querySelectorAll('[data-theme-pick]').forEach((b) => b.addEventListener('click', () => {
    setTheme(b.dataset.themePick); play('click');
    modal.querySelectorAll('[data-theme-pick]').forEach((x) => x.setAttribute('aria-pressed', x === b));
  }));
}

// ------------------------------------------------------------ actions
async function markDone(id) {
  const t = S.tasks.find((x) => x.id === id); if (!t) return;
  if (t.cycleDone || t.status === 'Done') { await api(`/api/tasks/${id}`, { method: 'PUT', body: { status: 'In Progress', lastDone: '' } }); play('click'); }
  else { await api(`/api/tasks/${id}/done`, { method: 'POST' }); play('done'); toast({ title: 'Done', message: `${t.title}${t.frequency !== 'One-time' ? ` — next ${t.frequency.toLowerCase()} cycle scheduled` : ''}`, severity: 'Low' }); }
  await load();
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-done],[data-edit],[data-open],[data-action],[data-tab],[data-trend],[data-attn],[data-say],[data-voice],#orbBtn'); if (!el) return;
  try {
    if (el.dataset.done) return markDone(el.dataset.done);
    if (el.dataset.edit) { const t = S.tasks.find((x) => x.id === el.dataset.edit); return t && taskForm(t.projectId, t); }
    if (el.dataset.open) return (location.hash = `#/p/${el.dataset.open}`);
    if (el.dataset.tab) { projectTab = el.dataset.tab; play('click'); return render(); }
    if (el.dataset.trend) { trendDays = +el.dataset.trend; store.set('sbk.trend', String(trendDays)); play('click'); return render(); }
    if (el.dataset.attn) { attnTab = el.dataset.attn; play('click'); return render(); }
    if (el.dataset.say) return runCommand(el.dataset.say);
    if (el.dataset.voice) return chooseVoice(el.dataset.voice);
    if (el.id === 'orbBtn') { play('listen'); return listenOnce(); }
    const a = el.dataset.action;
    if (a === 'add-project') return projectForm();
    if (a === 'edit-project') return projectForm(S.projects.find((p) => p.id === el.dataset.id));
    if (a === 'add-task') return taskForm(el.dataset.id);
    if (a === 'quick-task') return taskForm($('#jumpProject')?.value || route().id || S.projects[0]?.id);
    if (a === 'dismiss') { insightDismissed = true; play('click'); return render(); }
    if (a === 'briefing') return runCommand('briefing');
    if (a === 'test-alert') return api('/api/alerts/test', { method: 'POST' });
    if (a === 'read-all') { await api('/api/alerts/read-all', { method: 'POST' }); return load(); }
  } catch (err) { play('error'); toast({ title: 'Couldn’t save', message: err.message, severity: 'Critical' }); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.open) location.hash = `#/p/${e.target.dataset.open}`; });
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'jumpProject' && el.value) { location.hash = `#/p/${el.value}`; return; }
  if (el.dataset.field) {
    await api(`/api/tasks/${el.dataset.id}`, { method: 'PUT', body: { [el.dataset.field]: el.value } });
    play(el.dataset.field === 'status' && el.value === 'Done' ? 'done' : 'click'); return load();
  }
  if (el.dataset.rule !== undefined) {
    const rules = S.rules.map((r) => ({ ...r })); rules[+el.dataset.rule][el.dataset.k] = el.value;
    await api('/api/rules', { method: 'PUT', body: rules }); play('click'); toast({ title: 'Rules saved', message: 'Also written to the Reminder Rules tab.', severity: 'Low' }); return load();
  }
});
document.addEventListener('input', (e) => { if (e.target.type === 'range') e.target.nextElementSibling.textContent = `${e.target.value}%`; });
document.addEventListener('submit', async (e) => {
  if (e.target.id !== 'settingsForm') return; e.preventDefault();
  await api('/api/settings', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) });
  play('done'); toast({ title: 'Schedule saved', message: 'Also written to the Settings tab.', severity: 'Low' }); load();
});
$('#projectFilter').addEventListener('input', renderSidebar);
$('#addProjectBtn').addEventListener('click', () => projectForm());
$('#themeBtn').addEventListener('click', themePicker);
$('#alertsBtn').addEventListener('click', () => (location.hash = '#/alerts'));
$('#menuBtn').addEventListener('click', () => document.body.classList.toggle('nav-open'));

// ------------------------------------------------------------ toasts + live alerts
function toast({ title, message, severity = 'Low', taskId = null }) {
  const el = document.createElement('div'); el.className = 'toast'; el.style.setProperty('--sevc', SEV_COLOR[severity] || 'var(--accent-2)');
  el.innerHTML = `<b>${esc(title)}</b><p>${esc(message)}</p>${taskId ? `<div class="row"><button class="btn" data-t="done">${icon('check')}Mark done</button><button class="btn" data-t="snooze">${icon('snooze')}Snooze 1h</button></div>` : ''}`;
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    if (b.dataset.t === 'done') await markDone(taskId); else { await api(`/api/tasks/${taskId}/snooze`, { method: 'POST', body: { minutes: 60 } }); play('click'); }
    el.remove();
  });
  $('#toasts').prepend(el); setTimeout(() => el.remove(), taskId ? 15000 : 5000);
}
function onAlert(a) {
  play(a.sound || 'chime');
  toast({ title: a.kind === 'overdue' ? `Overdue · ${a.title}` : a.title, message: a.message, severity: a.severity, taskId: a.taskId });
  if (store.get('sbk.speakAlerts', 'on') === 'on' && (a.severity === 'Critical' || a.kind === 'briefing') && (a.channels || []).includes('voice')) speak(a.message);
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.hidden) new Notification(`Subatonik · ${a.title}`, { body: a.message, icon: '/assets/icon.svg', tag: a.id });
}

// ------------------------------------------------------------ websocket
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?client=web&pin=${encodeURIComponent(pin)}`);
  let t;
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.type === 'state-changed' || msg.type === 'sync') { clearTimeout(t); t = setTimeout(load, 120); }
    if (msg.type === 'alert') onAlert(msg.alert);
  };
  ws.onclose = () => setTimeout(connect, 3000);
}

// ------------------------------------------------------------ assistant
async function runCommand(text) {
  const hud = $('#voiceHud'); hud.hidden = false; $('#voiceText').textContent = `“${text}”`;
  try {
    const r = await api('/api/assistant', { method: 'POST', body: { text } });
    if (r.voice && r.voice !== voiceGender()) setVoiceGender(r.voice);
    $('#voiceText').textContent = r.speech; speak(r.speech);
    const a = r.action;
    if (a?.type === 'voice') setVoiceGender(a.voice);
    if (a?.type === 'theme') setTheme(a.theme);
    if (a?.type === 'project') location.hash = `#/p/${a.id}`;
    if (a?.type === 'view') location.hash = a.view === 'alerts' ? '#/alerts' : '#/';
    await load();
  } catch (e) { $('#voiceText').textContent = e.message; play('error'); }
  setTimeout(() => { if (voiceMode() !== 'once') hud.hidden = true; }, 4500);
}
initVoice({
  start: () => { document.body.classList.add('listening'); $('#voiceHud').hidden = false; $('#voiceText').textContent = 'Listening…'; $('#micBtn').setAttribute('aria-pressed', 'true'); },
  wake: () => { play('listen'); $('#voiceText').textContent = 'Yes?'; },
  interim: (t) => { $('#voiceText').textContent = t; },
  command: (t) => { play('unlisten'); runCommand(t); },
  end: () => { document.body.classList.remove('listening'); $('#micBtn').setAttribute('aria-pressed', voiceMode() === 'wake' ? 'true' : 'false'); },
  error: (err) => { toast({ title: 'Microphone', message: err === 'not-allowed' ? 'Microphone access was blocked. Allow it in the browser’s site settings.' : `Voice error: ${err}`, severity: 'High' }); },
  unsupported: () => toast({ title: 'Voice needs a secure page', message: `Open https://${location.hostname}:${S?.server.httpsPort || 8443} in Chrome or Edge — or type commands in the bar at the top.`, severity: 'High' }),
});
$('#micBtn').addEventListener('click', () => { if (voiceMode() === 'once') return stopVoice(); play('listen'); listenOnce(); });
$('#commandForm').addEventListener('submit', (e) => { e.preventDefault(); const i = $('#commandInput'); if (i.value.trim()) { runCommand(i.value.trim()); i.value = ''; } });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { e.preventDefault(); $('#commandInput').focus(); }
  if (e.key === 'Escape') $('#voiceHud').hidden = true;
});

// ------------------------------------------------------------ boot
function tick() { const d = new Date(); $('#clock span').textContent = `${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`; }
async function boot() {
  hydrateIcons(); tick(); setInterval(tick, 15000);
  const wake = params.has('wake');
  if (wake) { $('#boot').hidden = false; play('boot'); }
  try { await load(); } catch (e) { $('#view').innerHTML = `<div class="panel" style="padding:24px"><h3>Can’t reach the Subatonik server</h3><p class="hint">${esc(e.message)}. Check that the laptop is on and on the same network.</p></div>`; }
  connect();
  if (store.get('sbk.wake') === 'on' && voiceSupported) startWake();
  if (wake) {
    const lines = ['linking google sheets', `loading ${S?.projects.length ?? 0} projects`, 'arming reminders', 'online'];
    for (const l of lines) { $('#bootLine').textContent = l; await new Promise((r) => setTimeout(r, 450)); }
    $('#boot').classList.add('out'); setTimeout(() => ($('#boot').hidden = true), 700);
    if (!params.has('silent')) speak((await api('/api/briefing')).speech);
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
boot();
