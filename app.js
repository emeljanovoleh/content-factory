/* CONTENT FACTORY — PWA. Синхронізація з Google-таблицею «Контент-завод» через Apps Script. */
'use strict';

const STATUSES   = ['Входящие', 'В работе', 'На проверке', 'Готово'];
const OWNERS     = ['ChatGPT', 'Claude', 'Gemini', 'Я'];
const PRIORITIES = ['Высокий', 'Средний', 'Низкий'];
const STATUS_UA   = { 'Входящие': 'Вхідні', 'В работе': 'У роботі', 'На проверке': 'На перевірці', 'Готово': 'Готово' };
const PRIORITY_UA = { 'Высокий': 'Високий', 'Средний': 'Середній', 'Низкий': 'Низький' };
const label = v => STATUS_UA[v] || PRIORITY_UA[v] || v; // лише відображення, у таблицю пишуться оригінальні значення
const SORT_STATUS = { 'В работе': 0, 'На проверке': 1, 'Входящие': 2, 'Готово': 3 };
const POLL_MS = 60_000;

// ───────── storage ─────────
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const S = {
  cfg: load('cf.cfg', { url: '', token: '' }),
  tasks: load('cf.tasks', null),
  outbox: load('cf.outbox', []),
  ui: load('cf.ui', { view: 'today', status: 'all', owner: 'all' }),
  lastSync: load('cf.lastSync', 0),
  syncing: false,
  error: '',
  openId: null,
  boardRowId: load('cf.boardRow', null),
};
const isDemo = () => !S.cfg.url;

function persist() {
  save('cf.tasks', S.tasks);
  save('cf.outbox', S.outbox);
  save('cf.ui', S.ui);
  save('cf.lastSync', S.lastSync);
  save('cf.boardRow', S.boardRowId);
}

// ───────── helpers ─────────
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isUrl = s => /^https?:\/\/\S+$/i.test(String(s || '').trim());
const isHigh = p => /выс|висок|high|^1$|p1|!!|🔥|срочн|термін/i.test(String(p || ''));
const isDone = t => t.status === 'Готово';
const statusIdx = s => Math.max(0, STATUSES.indexOf(s));
const byId = id => S.tasks.find(t => String(t.id) === String(id));

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEKDAYS = ['Неділя', 'Понеділок', 'Вівторок', 'Середа', 'Четвер', 'Пʼятниця', 'Субота'];
const MONTHS = ['січня', 'лютого', 'березня', 'квітня', 'травня', 'червня', 'липня', 'серпня', 'вересня', 'жовтня', 'листопада', 'грудня'];

function parseDate(s) {
  s = String(s || '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})[./](\d{1,2})[./](\d{2,4})$/);
  if (m) return new Date(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]);
  return null;
}
function daysLeft(s) {
  const d = parseDate(s); if (!d) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  return Math.round((d - t) / 864e5);
}
function fmtDeadline(s) {
  const n = daysLeft(s);
  if (n === null) return s ? { text: s } : null;
  if (n < 0) return { text: `прострочено ${-n} дн.`, late: true };
  if (n === 0) return { text: 'сьогодні', soon: true };
  if (n === 1) return { text: 'завтра' };
  const d = parseDate(s);
  return { text: `до ${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}` };
}

const ICON = { // Lucide, stroke 1.5
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  ext: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>',
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
};

// ───────── demo ─────────
function demoTasks() {
  const d = n => { const x = new Date(); x.setDate(x.getDate() + n); return ymd(x); };
  return [
    { id: 'CF-001', title: 'Сценарій рілсу «Ранкова Варшава»', format: 'Reels', owner: 'Claude', status: 'В работе', priority: 'Высокий', deadline: d(0), doc: 'https://docs.google.com/', comment: 'Хук у перші 2 секунди, 3 варіанти' },
    { id: 'CF-002', title: 'Карусель: 7 помилок у портретній зйомці', format: 'Карусель', owner: 'ChatGPT', status: 'В работе', priority: 'Средний', deadline: d(1), doc: '', comment: '' },
    { id: 'CF-003', title: 'Підписи PL + UA до серії «Ніч»', format: 'Пост', owner: 'Я', status: 'Входящие', priority: 'Высокий', deadline: d(2), doc: '', comment: 'Тон — коротко, без хештег-спаму' },
    { id: 'CF-004', title: 'Обкладинки для хайлайтів', format: 'Дизайн', owner: 'Gemini', status: 'На проверке', priority: 'Средний', deadline: d(-1), doc: 'https://docs.google.com/', comment: '' },
    { id: 'CF-005', title: 'Контент-план на січень', format: 'План', owner: 'Claude', status: 'Входящие', priority: 'Низкий', deadline: d(7), doc: '', comment: '' },
    { id: 'CF-006', title: 'Монтаж бекстейджу з весільної зйомки', format: 'Reels', owner: 'Я', status: 'Готово', priority: 'Средний', deadline: d(-2), doc: '', comment: '' },
  ];
}

// ───────── data ops (optimistic + outbox) ─────────
function applyLocal(tasks, op) {
  if (op.action === 'add') {
    if (op.task?.format === '_board') return; // службовий рядок схеми, не задача
    if (!tasks.some(t => t.id === op.tmpId)) tasks.push({ format: '', owner: '', priority: '', deadline: '', doc: '', comment: '', ...op.task, id: op.tmpId, pending: !isDemo() });
  } else if (op.action === 'update') {
    const t = tasks.find(t => String(t.id) === String(op.id)); if (t) Object.assign(t, op.fields);
  } else if (op.action === 'delete') {
    const i = tasks.findIndex(t => String(t.id) === String(op.id)); if (i > -1) tasks.splice(i, 1);
  }
}

function enqueue(op) {
  const id = op.id;
  if (op.action !== 'add' && String(id).startsWith('tmp-')) {
    const add = S.outbox.find(o => o.action === 'add' && o.tmpId === id);
    if (add) {
      if (op.action === 'update') Object.assign(add.task, op.fields);
      else S.outbox.splice(S.outbox.indexOf(add), 1);
      return;
    }
  }
  if (op.action === 'update') {
    const prev = S.outbox.find(o => o.action === 'update' && String(o.id) === String(id));
    if (prev) { Object.assign(prev.fields, op.fields); return; }
  }
  S.outbox.push(op);
}

function mutate(op) {
  applyLocal(S.tasks, op);
  if (!isDemo()) enqueue(op);
  persist(); render(); scheduleSync(600);
}
const updateTask = (id, fields) => mutate({ action: 'update', id, fields });
const addTask = task => mutate({ action: 'add', tmpId: 'tmp-' + Date.now().toString(36), task });
const deleteTask = id => mutate({ action: 'delete', id });

// ───────── sync ─────────
async function api(payload) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(S.cfg.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // без CORS-preflight
      body: JSON.stringify({ ...payload, token: S.cfg.token }),
      signal: ctrl.signal,
      redirect: 'follow',
    });
    let data;
    try { data = await res.json(); }
    catch { throw new Error('Відповідь не JSON — перевір URL Web App і доступ «Усі (Anyone)»'); }
    if (!data.ok) throw new Error(data.error === 'Unauthorized' ? 'Невірний ключ доступу' : (data.error || 'Помилка сервера'));
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Сервер не відповідає');
    if (e instanceof TypeError) throw new Error('Немає звʼязку з Apps Script');
    throw e;
  } finally { clearTimeout(timer); }
}

let syncTimer = null;
function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(sync, ms); }

async function sync() {
  if (isDemo() || S.syncing) return;
  if (!navigator.onLine) { renderStatus(); return; }
  S.syncing = true; renderStatus();
  const ops = S.outbox.splice(0); persist();
  try {
    const data = await api(ops.length ? { action: 'batch', ops } : { action: 'list' });
    const idMap = {};
    (data.results || []).forEach(r => {
      if (!r.ok) toast('Не збереглося: ' + r.error);
      else if (r.tmpId && r.task) idMap[r.tmpId] = r.task.id;
    });
    S.outbox.forEach(o => { if (idMap[o.id]) o.id = idMap[o.id]; });
    if (S.openId && idMap[S.openId]) S.openId = idMap[S.openId];
    if (T.taskId && idMap[T.taskId]) { T.taskId = idMap[T.taskId]; saveTimer(); }
    if (idMap['tmp-board']) S.boardRowId = idMap['tmp-board'];
    const all = (data.tasks || []).map(normalize);
    const br = all.find(t => t.format === '_board');
    if (br) { S.boardRowId = br.id; boardFromRemote(br.comment); }
    S.tasks = all.filter(t => t.format !== '_board');
    S.outbox.forEach(o => applyLocal(S.tasks, o)); // зміни, зроблені під час запиту
    S.lastSync = Date.now();
    S.error = '';
  } catch (e) {
    S.outbox.unshift(...ops);
    S.error = e.message;
  } finally {
    S.syncing = false;
    persist(); render();
    if (S.outbox.length && !S.error) scheduleSync(300);
  }
}

function normalize(t) {
  const o = {};
  ['id', 'title', 'format', 'owner', 'status', 'priority', 'deadline', 'doc', 'comment'].forEach(k => { o[k] = t[k] == null ? '' : String(t[k]); });
  o.row = t.row || 0;
  if (!o.status) o.status = 'Входящие';
  return o;
}

// ───────── selection ─────────
function focusTasks() {
  const score = t => {
    const w = t.status === 'В работе', h = isHigh(t.priority);
    return w && h ? 0 : w ? 1 : h ? 2 : 3;
  };
  const dl = t => { const n = daysLeft(t.deadline); return n === null ? 9999 : n; };
  return S.tasks
    .filter(t => !isDone(t) && (t.status === 'В работе' || isHigh(t.priority) || (daysLeft(t.deadline) ?? 99) <= 0))
    .sort((a, b) => score(a) - score(b) || dl(a) - dl(b) || (a.row || 0) - (b.row || 0))
    .slice(0, 3);
}

function sortedAll() {
  const dl = t => { const n = daysLeft(t.deadline); return n === null ? 9999 : n; };
  return [...S.tasks].sort((a, b) =>
    (SORT_STATUS[a.status] ?? 2) - (SORT_STATUS[b.status] ?? 2) ||
    (isHigh(b.priority) - isHigh(a.priority)) ||
    dl(a) - dl(b) || (a.row || 0) - (b.row || 0));
}

// ───────── render ─────────
function card(t, big = false) {
  const meta = [];
  if (t.format) meta.push(`<span>${esc(t.format)}</span>`);
  if (t.owner) meta.push(`<span>${esc(t.owner)}</span>`);
  if (isHigh(t.priority)) meta.push(`<span class="hot">↑ ${esc(label(t.priority))}</span>`);
  const dl = fmtDeadline(t.deadline);
  if (dl && !isDone(t)) meta.push(`<span class="${dl.late ? 'late' : dl.soon ? 'soon' : ''}">${esc(dl.text)}</span>`);
  const active = T.taskId === t.id && T.running;
  return `
  <article class="card ${big ? 'card--big' : ''} ${isDone(t) ? 'is-done' : ''} ${t.pending ? 'is-pending' : ''} ${active ? 'is-active' : ''}" data-id="${esc(t.id)}">
    <button class="check" data-act="toggle-done" aria-label="Позначити виконаною">${ICON.check}</button>
    <div class="card-body" data-act="open">
      <div class="card-title">${esc(t.title || 'Без назви')}</div>
      ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
      ${t.comment ? `<div class="comment">${esc(t.comment)}</div>` : ''}
    </div>
    <div class="card-actions">
      <button class="pill s-${statusIdx(t.status)}" data-act="cycle" title="Тап — наступний статус">${esc(label(t.status || 'Входящие'))}</button>
      ${isUrl(t.doc) ? `<a class="btn-doc" href="${esc(t.doc.trim())}" target="_blank" rel="noopener">Відкрити Doc ${ICON.ext}</a>` : ''}
      ${big && !isDone(t) ? `<button class="btn-focus" data-act="focus">${ICON.play} Фокус</button>` : ''}
    </div>
  </article>`;
}

function demoBanner() {
  return isDemo() ? `<div class="banner"><span>Демо-режим: дані тільки на цьому пристрої.</span><button data-act="settings">Підключити таблицю</button></div>` : '';
}

function renderToday() {
  const now = new Date();
  const top = focusTasks();
  const cnt = s => S.tasks.filter(t => t.status === s).length;
  return `
    ${demoBanner()}
    <div class="eyebrow">${WEEKDAYS[now.getDay()]} · ${now.getDate()} ${MONTHS[now.getMonth()]}</div>
    <h1 class="h1">Фокус дня${top.length ? `<small>${top.length} з 3</small>` : ''}</h1>
    <div class="list">
      ${top.length ? top.map(t => card(t, true)).join('') : `
        <div class="empty"><b>Фокус вільний</b>Немає задач «В работе» або з високим пріоритетом.<br>
        <button class="btn-ghost" data-act="go-all">Відкрити Вхідні</button></div>`}
    </div>
    ${timerHTML()}
    <div class="stats">
      <button class="stat s-0" data-act="filter-status" data-val="Входящие"><b>${cnt('Входящие')}</b><span>Вхідні</span></button>
      <button class="stat s-1" data-act="filter-status" data-val="В работе"><b>${cnt('В работе')}</b><span>У роботі</span></button>
      <button class="stat s-2" data-act="filter-status" data-val="На проверке"><b>${cnt('На проверке')}</b><span>На перевірці</span></button>
    </div>`;
}

function renderAll() {
  const { status, owner } = S.ui;
  const byOwner = S.tasks.filter(t => owner === 'all' || t.owner === owner);
  const list = sortedAll().filter(t => (status === 'all' || t.status === status) && (owner === 'all' || t.owner === owner));
  const chip = (act, val, label, on, count) =>
    `<button class="chip ${on ? 'on' : ''}" data-act="${act}" data-val="${esc(val)}">${esc(label)}${count != null ? `<em>${count}</em>` : ''}</button>`;
  return `
    ${demoBanner()}
    <h1 class="h1">Усі задачі<small>${S.tasks.length}</small></h1>
    <div class="chips">
      ${chip('filter-status', 'all', 'Усі', status === 'all', byOwner.length)}
      ${STATUSES.map(s => chip('filter-status', s, label(s), status === s, byOwner.filter(t => t.status === s).length)).join('')}
    </div>
    <div class="chips chips--sub">
      ${chip('filter-owner', 'all', 'Усі виконавці', owner === 'all')}
      ${OWNERS.map(o => chip('filter-owner', o, o, owner === o)).join('')}
    </div>
    <div class="list list-head">
      ${list.length ? list.map(t => card(t)).join('') : `<div class="empty"><b>Порожньо</b>Під цей фільтр задач немає.</div>`}
    </div>`;
}

function render() {
  const view = ['all', 'brain', 'flow'].includes(S.ui.view) ? S.ui.view : 'today';
  const R = { today: renderToday, all: renderAll, brain: renderBrain, flow: renderFlow };
  $('#view').innerHTML = R[view]();
  $('#view').classList.toggle('view--wide', view === 'flow');
  document.querySelectorAll('.tabbar [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === view));
  renderStatus();
  tick();
}

function renderStatus() {
  const el = $('#sync'), label = $('#sync-label');
  el.className = 'sync';
  if (isDemo()) { el.classList.add('off'); label.textContent = 'демо'; el.title = 'Демо-режим'; return; }
  const pending = S.outbox.length;
  if (S.syncing) { el.classList.add('busy'); label.textContent = 'синхр…'; }
  else if (!navigator.onLine) { el.classList.add('off'); label.textContent = pending ? `офлайн · ${pending}` : 'офлайн'; }
  else if (S.error) { el.classList.add('err'); label.textContent = 'помилка'; }
  else { el.classList.add('ok'); label.textContent = pending ? `${pending} в черзі` : ago(S.lastSync); }
  el.title = S.error || (S.lastSync ? 'Оновлено ' + new Date(S.lastSync).toLocaleTimeString('uk') : 'Синхронізувати');
}
function ago(ts) {
  if (!ts) return '';
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'щойно';
  if (s < 3600) return `${Math.floor(s / 60)} хв тому`;
  return new Date(ts).toLocaleTimeString('uk', { hour: '2-digit', minute: '2-digit' });
}

// ───────── timer ─────────
const T = Object.assign({ mode: 25, running: false, endAt: 0, startAt: 0, remaining: 25 * 60000, elapsed: 0, taskId: null }, load('cf.timer', {}));
const saveTimer = () => save('cf.timer', T);
let audioCtx = null;

function timerValue() {
  const now = Date.now();
  if (T.mode === 0) return T.running ? T.elapsed + (now - T.startAt) : T.elapsed;
  return Math.max(0, T.running ? T.endAt - now : T.remaining);
}
function fmtMs(ms) {
  const s = Math.round(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
function timerHTML() {
  const task = T.taskId ? byId(T.taskId) : null;
  const seg = (m, label) => `<button class="${T.mode === m ? 'on' : ''}" data-act="timer-mode" data-val="${m}">${label}</button>`;
  return `
  <section class="timer ${T.running ? 'running' : ''}" id="timer">
    <div class="seg">${seg(25, '25 хв')}${seg(50, '50 хв')}${seg(0, 'Вільний')}</div>
    <div class="timer-digits" id="timer-digits">${fmtMs(timerValue())}</div>
    <div class="timer-bar"><i id="timer-bar"></i></div>
    <div class="timer-task">${task ? `Фокус: <b>${esc(task.title)}</b><button data-act="timer-untask" aria-label="Відвʼязати">✕</button>` : 'Натисни «Фокус» на задачі, щоб привʼязати таймер'}</div>
    <div class="timer-ctrl">
      <button class="btn-primary" data-act="timer-toggle">${T.running ? 'Пауза' : (timerValue() !== (T.mode ? T.mode * 60000 : 0) ? 'Продовжити' : 'Старт')}</button>
      <button class="btn-ghost" data-act="timer-reset">Скинути</button>
    </div>
  </section>`;
}
function timerStart() {
  if (!audioCtx) { try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  if (T.mode === 0) T.startAt = Date.now();
  else { if (T.remaining <= 0) T.remaining = T.mode * 60000; T.endAt = Date.now() + T.remaining; }
  T.running = true; saveTimer(); render();
}
function timerPause() {
  if (T.mode === 0) T.elapsed += Date.now() - T.startAt;
  else T.remaining = Math.max(0, T.endAt - Date.now());
  T.running = false; saveTimer(); render();
}
function timerReset(mode = T.mode) {
  Object.assign(T, { mode, running: false, remaining: mode * 60000, elapsed: 0 });
  saveTimer(); render();
}
function timerFinish() {
  const task = T.taskId ? byId(T.taskId) : null;
  T.running = false; T.remaining = T.mode * 60000; saveTimer();
  beep(); navigator.vibrate?.([200, 100, 200, 100, 400]);
  const msg = `${T.mode} хв фокусу завершено`;
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('CONTENT FACTORY', { body: task ? `${msg}: ${task.title}` : msg, icon: 'icons/icon-192.png' }); } catch {}
  render();
  toast(msg, task && !isDone(task) ? { label: 'Задача готова', fn: () => updateTask(task.id, { status: 'Готово' }) } : null, 8000);
}
function beep() {
  if (!audioCtx) return;
  try {
    audioCtx.resume();
    [0, .28, .56].forEach((t, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = i === 2 ? 1175 : 880; o.type = 'sine';
      g.gain.setValueAtTime(.0001, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(.3, audioCtx.currentTime + t + .02);
      g.gain.exponentialRampToValueAtTime(.0001, audioCtx.currentTime + t + .24);
      o.connect(g).connect(audioCtx.destination); o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + .26);
    });
  } catch {}
}
function tick() {
  if (T.running && T.mode !== 0 && Date.now() >= T.endAt) return timerFinish();
  const v = timerValue(), txt = fmtMs(v);
  const d = $('#timer-digits'); if (d && d.textContent !== txt) d.textContent = txt;
  const bar = $('#timer-bar');
  if (bar) bar.style.width = T.mode === 0 ? `${((v / 1000) % 60) / 60 * 100}%` : `${(1 - v / (T.mode * 60000)) * 100}%`;
  const chip = $('#timer-chip');
  const showChip = T.running && S.ui.view !== 'today';
  chip.hidden = !showChip;
  if (showChip) chip.textContent = txt;
  document.title = T.running ? `${txt} · CONTENT FACTORY` : 'CONTENT FACTORY';
}
setInterval(tick, 500);

// ───────── sheets ─────────
function openSheet(html, onMount) {
  $('#sheet').innerHTML = html;
  $('#backdrop').hidden = false;
  onMount?.($('#sheet'));
}
function closeSheet() { $('#backdrop').hidden = true; $('#sheet').innerHTML = ''; S.openId = null; }

const segHTML = (name, opts, val) =>
  `<div class="seg" data-seg="${name}" data-value="${esc(val)}">${opts.map(o => `<button type="button" class="${o === val ? 'on' : ''}" data-val="${esc(o)}">${esc(label(o))}</button>`).join('')}</div>`;

function openAdd() {
  const preset = S.ui.view === 'today' ? 'В работе' : (STATUSES.includes(S.ui.status) && S.ui.status !== 'Готово' ? S.ui.status : 'Входящие');
  openSheet(`
    <form id="add-form" autocomplete="off">
      <h2>Нова задача</h2>
      <label class="field"><span>Назва</span><input class="input input--title" name="title" required placeholder="Що робимо?" enterkeyhint="done"></label>
      <div class="field"><span>Статус</span>${segHTML('status', STATUSES, preset)}</div>
      <label class="field"><span>Посилання на Doc або коментар</span><input class="input" name="extra" placeholder="https://docs.google.com/… або короткий коментар"></label>
      <div class="sheet-actions"><button type="button" class="btn-ghost" data-act="close">Скасувати</button><button class="btn-primary">Додати</button></div>
    </form>`, el => setTimeout(() => el.querySelector('[name=title]').focus(), 60));
}

function openDetail(id) {
  const t = byId(id); if (!t) return;
  S.openId = t.id;
  const priority = PRIORITIES.includes(t.priority) ? t.priority : (isHigh(t.priority) ? 'Высокий' : t.priority);
  openSheet(`
    <form id="edit-form" autocomplete="off">
      <label class="field"><span>Назва · ${esc(t.id)}</span><textarea class="input input--title" name="title" rows="2" required>${esc(t.title)}</textarea></label>
      <div class="field"><span>Статус</span>${segHTML('status', STATUSES, t.status)}</div>
      <div class="field"><span>Виконавець</span>${segHTML('owner', OWNERS, t.owner)}</div>
      <div class="field"><span>Пріоритет</span>${segHTML('priority', PRIORITIES, priority)}</div>
      <div class="row2">
        <label class="field"><span>Формат</span><input class="input" name="format" value="${esc(t.format)}" placeholder="Reels, пост…"></label>
        <label class="field"><span>Дедлайн</span><input class="input" type="date" name="deadline" value="${esc(parseDate(t.deadline) ? ymd(parseDate(t.deadline)) : '')}"></label>
      </div>
      <label class="field"><span>Посилання на Doc</span><input class="input" name="doc" type="url" inputmode="url" value="${esc(t.doc)}" placeholder="https://docs.google.com/…"></label>
      ${isUrl(t.doc) ? `<p class="hint"><a class="btn-doc" href="${esc(t.doc.trim())}" target="_blank" rel="noopener">Відкрити Doc ${ICON.ext}</a></p>` : ''}
      <label class="field"><span>Коментар</span><textarea class="input" name="comment" rows="3">${esc(t.comment)}</textarea></label>
      <div class="sheet-actions">
        <button type="button" class="btn-danger" data-act="delete">Видалити</button>
        <button type="button" class="btn-ghost" data-act="focus-open">${ICON.play} Фокус</button>
        <button class="btn-primary">Зберегти</button>
      </div>
    </form>`);
}

function openSettings() {
  openSheet(`
    <form id="settings-form" autocomplete="off">
      <h2>Підключення до таблиці</h2>
      <label class="field"><span>URL Web App (Apps Script)</span><input class="input" name="url" type="url" inputmode="url" value="${esc(S.cfg.url)}" placeholder="https://script.google.com/macros/s/…/exec"></label>
      <label class="field"><span>Ключ доступу (API_TOKEN із Властивостей скрипта)</span><input class="input" name="token" value="${esc(S.cfg.token)}" autocapitalize="off" spellcheck="false"></label>
      <p class="hint">Порожній URL = демо-режим без синхронізації.</p>
      ${!isDemo() ? `<div class="kv">
        <div>Останнє оновлення: <b>${S.lastSync ? new Date(S.lastSync).toLocaleString('uk') : '—'}</b></div>
        <div>Зміни в черзі: <b>${S.outbox.length}</b></div>
        ${S.error ? `<div>Помилка: <b>${esc(S.error)}</b></div>` : ''}
      </div>` : ''}
      <div class="sheet-actions">
        ${!isDemo() ? `<button type="button" class="btn-ghost" data-act="sync-now">Оновити</button>` : ''}
        <button class="btn-primary" id="settings-save">Перевірити і зберегти</button>
      </div>
    </form>`);
}

async function saveSettings(form) {
  const url = form.elements.url.value.trim(), token = form.elements.token.value.trim();
  const btn = $('#settings-save');
  if (!url) {
    const wasLive = !isDemo();
    S.cfg = { url: '', token: '' }; save('cf.cfg', S.cfg);
    if (wasLive) { S.tasks = demoTasks(); S.outbox = []; }
    persist(); closeSheet(); render(); toast('Демо-режим'); return;
  }
  if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { toast('Це має бути URL виду https://script.google.com/macros/s/…/exec'); return; }
  btn.disabled = true; btn.textContent = 'Перевіряю…';
  const prev = S.cfg;
  S.cfg = { url, token };
  try {
    const data = await api({ action: 'list' });
    const switching = prev.url !== url;
    save('cf.cfg', S.cfg);
    if (switching) S.outbox = [];
    const all = (data.tasks || []).map(normalize);
    const br = all.find(t => t.format === '_board');
    if (br) { S.boardRowId = br.id; boardFromRemote(br.comment); }
    S.tasks = all.filter(t => t.format !== '_board');
    S.outbox.forEach(o => applyLocal(S.tasks, o));
    S.lastSync = Date.now(); S.error = '';
    persist(); closeSheet(); render();
    toast(`Підключено · ${S.tasks.length} задач`);
  } catch (e) {
    S.cfg = prev;
    btn.disabled = false; btn.textContent = 'Перевірити і зберегти';
    toast(e.message);
  }
}

// ───────── toast ─────────
let toastTimer;
function toast(msg, action = null, ms = 3200) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
  el.hidden = false;
  if (action) el.querySelector('button').onclick = () => { action.fn(); el.hidden = true; };
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ───────── events ─────────
function setView(view) { S.ui.view = view; persist(); render(); window.scrollTo({ top: 0 }); }

document.addEventListener('click', e => {
  const seg = e.target.closest('[data-seg] button');
  if (seg) {
    const box = seg.parentElement;
    box.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === seg));
    box.dataset.value = seg.dataset.val;
    return;
  }
  const el = e.target.closest('[data-act]'); if (!el) return;
  const act = el.dataset.act;
  const id = el.closest('[data-id]')?.dataset.id;
  const t = id ? byId(id) : null;

  switch (act) {
    case 'go-today': return setView('today');
    case 'go-all': return setView('all');
    case 'go-brain': return setView('brain');
    case 'go-flow': return setView('flow');
    case 'add': return openAdd();
    case 'settings': return openSettings();
    case 'close': return closeSheet();
    case 'sync': return isDemo() ? openSettings() : sync();
    case 'sync-now': closeSheet(); return sync();
    case 'filter-status': S.ui.status = el.dataset.val; return setView('all');
    case 'filter-owner': S.ui.owner = el.dataset.val; persist(); return render();
    case 'open': return openDetail(id);
    case 'toggle-done': {
      if (!t) return;
      const prev = t.status, next = isDone(t) ? 'В работе' : 'Готово';
      updateTask(t.id, { status: next });
      if (next === 'Готово') toast('Готово', { label: 'Скасувати', fn: () => updateTask(t.id, { status: prev }) });
      return;
    }
    case 'cycle': {
      if (!t) return;
      const next = STATUSES[(statusIdx(t.status) + 1) % STATUSES.length];
      return updateTask(t.id, { status: next });
    }
    case 'focus': {
      if (!t) return;
      T.taskId = t.id;
      if (t.status !== 'В работе') updateTask(t.id, { status: 'В работе' });
      if (S.ui.view !== 'today') S.ui.view = 'today';
      if (!T.running) timerStart(); else { saveTimer(); render(); }
      $('#timer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    case 'focus-open': {
      const tid = S.openId; closeSheet();
      T.taskId = tid; S.ui.view = 'today';
      if (!T.running) timerStart(); else { saveTimer(); render(); }
      return;
    }
    case 'delete': {
      const task = byId(S.openId); if (!task) return;
      if (!confirm(`Видалити «${task.title}» з таблиці?`)) return;
      closeSheet(); deleteTask(task.id); toast('Задачу видалено');
      return;
    }
    case 'timer-toggle': return T.running ? timerPause() : timerStart();
    case 'timer-reset': return timerReset();
    case 'timer-mode': return timerReset(Number(el.dataset.val));
    case 'timer-untask': T.taskId = null; saveTimer(); return render();
  }
});

$('#backdrop').addEventListener('click', e => { if (e.target.id === 'backdrop') closeSheet(); });

document.addEventListener('submit', e => {
  e.preventDefault();
  const f = e.target, E = f.elements; // f.title — це атрибут форми, тому через elements
  const segVal = name => f.querySelector(`[data-seg="${name}"]`)?.dataset.value ?? '';
  if (f.id === 'add-form') {
    const title = E.title.value.trim(); if (!title) return;
    const extra = E.extra.value.trim();
    const url = (extra.match(/https?:\/\/\S+/) || [''])[0];
    const comment = extra.replace(url, '').trim();
    addTask({ title, status: segVal('status') || 'Входящие', doc: url, comment, owner: '', priority: '' });
    closeSheet(); toast('Задачу додано');
  } else if (f.id === 'edit-form') {
    const t = byId(S.openId); if (!t) return closeSheet();
    const next = {
      title: E.title.value.trim(), status: segVal('status'), owner: segVal('owner'), priority: segVal('priority'),
      format: E.format.value.trim(), deadline: E.deadline.value, doc: E.doc.value.trim(), comment: E.comment.value.trim(),
    };
    const fields = {};
    Object.keys(next).forEach(k => { if (String(next[k]) !== String(t[k] ?? '')) fields[k] = next[k]; });
    if (fields.deadline === '' && t.deadline && !parseDate(t.deadline)) delete fields.deadline; // не затирати нестандартний формат
    closeSheet();
    if (Object.keys(fields).length) { updateTask(t.id, fields); toast('Збережено'); }
  } else if (f.id === 'settings-form') {
    saveSettings(f);
  }
});

document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('#backdrop').hidden) return closeSheet();
  if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA/.test(document.activeElement?.tagName) || !$('#backdrop').hidden) return;
  if (e.key === 'n' || e.key === 'т') { e.preventDefault(); openAdd(); }
  if (e.key === '1') setView('today');
  if (e.key === '2') setView('all');
  if (e.key === '3') setView('brain');
  if (e.key === '4') setView('flow');
});

// Двосторонній синк: опитування таблиці + при поверненні в додаток / появі мережі.
document.addEventListener('visibilitychange', () => { if (!document.hidden) { tick(); sync(); } });
window.addEventListener('focus', () => { if (Date.now() - S.lastSync > 15000) sync(); });
window.addEventListener('online', () => { renderStatus(); sync(); });
window.addEventListener('offline', renderStatus);
setInterval(() => { if (!document.hidden) sync(); }, POLL_MS);
setInterval(renderStatus, 30000);

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (!Array.isArray(S.tasks)) S.tasks = isDemo() ? demoTasks() : [];
render();
sync();
if (location.hash === '#add') { history.replaceState(null, '', location.pathname); openAdd(); }
