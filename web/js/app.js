import { icon, hydrateIcons } from './icons.js';
import { play, setSound, soundOn } from './sound.js';
import { initVoice, listenOnce, startWake, stop as stopVoice, voiceMode, voiceSupported, speak } from './voice.js';

// ------------------------------------------------------------ helpers
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const FREQS = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'One-time'];
const SEVS = ['Critical', 'High', 'Medium', 'Low'];
const STATUSES = ['Not Started', 'In Progress', 'Blocked', 'Done'];
const THEMES = [
  ['glass', 'Glassmorphism', 'linear-gradient(135deg,#1b2436,#0b111c), radial-gradient(circle at 70% 20%,#d08a4e66,transparent 60%)'],
  ['minimal', 'Minimalism', 'linear-gradient(135deg,#ffffff,#eef1f5)'],
  ['skeuo', 'Skeuomorphism', 'linear-gradient(180deg,#4a423c,#2a2623)'],
  ['clay', 'Claymorphism', 'linear-gradient(135deg,#f1eefa,#d9d1f0)'],
  ['flat', 'Flat design', 'linear-gradient(90deg,#263042 50%,#e8914f 50%)'],
  ['material', 'Material design', 'linear-gradient(135deg,#ffe6d4,#fbf8f6)'],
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
async function load() { S = await api('/api/state'); render(); }

// ------------------------------------------------------------ theme
function setTheme(t) {
  document.documentElement.dataset.theme = t; store.set('sbk.theme', t);
  document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.body).backgroundColor;
}
setTheme(store.get('sbk.theme', 'glass'));

// ------------------------------------------------------------ router + render
function route() { const h = location.hash.replace(/^#\/?/, ''); if (h.startsWith('p/')) return { view: 'project', id: h.slice(2) }; if (h === 'alerts') return { view: 'alerts' }; return { view: 'overview' }; }
let projectTab = 'All';
function render() {
  if (!S) return;
  renderChrome(); renderSidebar();
  const r = route(); const v = $('#view');
  v.innerHTML = r.view === 'project' ? projectView(r.id) : r.view === 'alerts' ? alertsView() : overviewView();
  hydrateIcons(v);
  if (r.view === 'overview') animateCore();
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === r.view));
}
window.addEventListener('hashchange', () => { projectTab = 'All'; document.body.classList.remove('nav-open'); render(); $('#view').scrollTop = 0; play('click'); });

function renderChrome() {
  const chip = $('#syncChip'); chip.dataset.s = S.sync.status;
  chip.querySelector('span').textContent = S.sync.enabled ? (S.sync.status === 'error' ? 'Sync error' : S.sync.status === 'synced' ? 'Sheets synced' : 'Syncing') : 'Local only';
  chip.title = S.sync.error || (S.sync.lastPull ? `Last pulled ${new Date(S.sync.lastPull).toLocaleTimeString()}` : S.sync.status);
  const b = $('#unreadBadge'); b.hidden = !S.unread; b.textContent = S.unread > 99 ? '99+' : S.unread;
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
function taskLine(t) {
  return `<div class="task-line">
    <button class="check" data-done="${t.id}" aria-label="Mark ${esc(t.title)} done">${icon('check')}</button>
    <div class="t"><b data-edit="${t.id}">${esc(t.title)}</b>
      <small><i class="dot" style="background:${esc(t.projectColor)}"></i>${esc(t.projectName)} · ${esc(t.dueLabel)}${t.frequency !== 'One-time' ? ` · ${esc(t.frequency.toLowerCase())}` : ''}</small></div>
    <span class="sev ${t.severity}">${t.severity}</span></div>`;
}
function overviewView() {
  const a = S.agenda; const total = S.projects.reduce((s, p) => s + p.progress.total, 0);
  const overall = total ? Math.round(S.projects.reduce((s, p) => s + p.progress.percent * p.progress.total, 0) / total) : 0;
  const active = S.projects.filter((p) => p.status === 'Active').length;
  const lane = (title, list, emptyMsg) => `<section class="lane panel"><header><h3>${title}</h3><span>${list.length}</span></header>
    ${list.length ? list.slice(0, 8).map(taskLine).join('') : `<p class="empty">${emptyMsg}</p>`}
    ${list.length > 8 ? `<p class="empty">+${list.length - 8} more</p>` : ''}</section>`;
  return `
  <section class="hero panel">
    <div class="core">${coreSvg()}<div class="core-center"><strong class="num">${overall}<small>%</small></strong><span>across ${total} task${total === 1 ? '' : 's'}</span></div></div>
    <div>
      <p class="briefing" id="briefing">${esc(briefing())}</p>
      <div class="stats">
        <div class="stat crit"><b class="num">${a.overdue.length}</b><span>Overdue</span></div>
        <div class="stat warn"><b class="num">${a.today.length}</b><span>Due today</span></div>
        <div class="stat"><b class="num">${a.upcoming.length}</b><span>Next 7 days</span></div>
        <div class="stat ok"><b class="num">${active}</b><span>Active projects</span></div>
      </div>
    </div>
  </section>
  <div class="lanes">
    ${lane('Overdue', a.overdue, 'Nothing overdue.')}
    ${lane('Due today', a.today, 'Nothing else due today.')}
    ${lane('This week', a.upcoming, 'Add due dates to tasks to see what is coming up.')}
  </div>
  <div class="page-head"><h2>All projects</h2><button class="btn" data-action="add-project">${icon('plus')}Add project</button></div>
  <div class="project-grid">${S.projects.map((p) => `
    <article class="pcard panel" style="--pc:${esc(p.color)}" data-open="${p.id}" tabindex="0">
      <h3>${esc(p.name)}</h3><small>${esc(p.category)} · ${esc(p.status)}</small>
      <div class="bar"><i style="width:${p.progress.percent}%"></i></div>
      <div class="meta"><span class="num">${p.progress.percent}%</span><span>${p.progress.done}/${p.progress.total} done${p.progress.overdue ? ` · <b style="color:var(--crit)">${p.progress.overdue} overdue</b>` : ''}</span></div>
    </article>`).join('')}</div>`;
}
function briefing() {
  const a = S.agenda, name = S.settings.owner_name || '', h = new Date().getHours();
  const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  if (!S.tasks.length) return `${greet}${name ? `, ${name}` : ''}. ${S.projects.length} projects are loaded and waiting for tasks — open one, or say “add task … to …”.`;
  if (!a.overdue.length && !a.today.length) return `${greet}${name ? `, ${name}` : ''}. Nothing is due today${a.upcoming.length ? `; ${a.upcoming.length} task${a.upcoming.length > 1 ? 's' : ''} coming up this week` : ''}.`;
  const top = [...a.overdue, ...a.today][0];
  return `${greet}${name ? `, ${name}` : ''}. ${a.overdue.length ? `${a.overdue.length} overdue, ` : ''}${a.today.length} due today. Start with “${top.title}” for ${top.projectName}.`;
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
      <h1>${esc(p.name)}</h1>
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
  const el = e.target.closest('[data-done],[data-edit],[data-open],[data-action],[data-tab]'); if (!el) return;
  try {
    if (el.dataset.done) return markDone(el.dataset.done);
    if (el.dataset.edit) { const t = S.tasks.find((x) => x.id === el.dataset.edit); return t && taskForm(t.projectId, t); }
    if (el.dataset.open) return (location.hash = `#/p/${el.dataset.open}`);
    if (el.dataset.tab) { projectTab = el.dataset.tab; play('click'); return render(); }
    const a = el.dataset.action;
    if (a === 'add-project') return projectForm();
    if (a === 'edit-project') return projectForm(S.projects.find((p) => p.id === el.dataset.id));
    if (a === 'add-task') return taskForm(el.dataset.id);
    if (a === 'test-alert') return api('/api/alerts/test', { method: 'POST' });
    if (a === 'read-all') { await api('/api/alerts/read-all', { method: 'POST' }); return load(); }
  } catch (err) { play('error'); toast({ title: 'Couldn’t save', message: err.message, severity: 'Critical' }); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.open) location.hash = `#/p/${e.target.dataset.open}`; });
document.addEventListener('change', async (e) => {
  const el = e.target;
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
    $('#voiceText').textContent = r.speech; speak(r.speech);
    const a = r.action;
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
function tick() { $('#clock').textContent = new Date().toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }); }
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
