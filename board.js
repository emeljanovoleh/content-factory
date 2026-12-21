/* CONTENT FACTORY — «Мозок» і «Схема».
   Мозок: картки знань, які можна перетягувати, закріплювати, пересилати в задачі або на етап схеми.
   Схема: вузли як у n8n. Вузли рухаються, зʼєднуються й розʼєднуються, задачі перетягуються між етапами.
   Зберігається локально (localStorage «cf.board»), таблицю не змінює. Завантажується перед app.js. */
'use strict';

const BOARD_KEY = 'cf.board';
const NODE_W = 200;

function boardDefaults() {
  const brain = [
    ['Бренд і голос', 'Фото й відео контент-кріейтор у Варшаві.\nПідписи: спершу польська, потім українська.\nТон: [УТОЧНИТИ]'],
    ['Клієнти', 'Експерти, малий бізнес, івенти у Варшаві.\nСтрахи й питання клієнтів: [УТОЧНИТИ]'],
    ['Послуги й ціни', 'Рілс, репортаж, інтервʼю, фотосесії, віддалений монтаж.\nЦіни публічно не вказуємо.'],
    ['Команда', 'Олег: продюсер, фото, монтаж 1 Reels.\nМаксим (@maxx_ray): режисер-оператор, Lumix S5IIX.'],
    ['Правила й згоди', 'Діму не публікуємо. Поліна та інші: [ПОТРІБНА ЗГОДА].\nЖоден лист чи пост без «так» Олега.'],
    ['Що спрацювало', 'Портрети збирають більше, ніж репортаж.\nСюди щотижня йдуть висновки аналітики.'],
  ].map(([title, body], i) => ({ id: 'b' + (i + 1), title, body, pinned: i < 2 }));
  const stages = ['Ідеї', 'Сценарії', 'Зйомка', 'Монтаж', 'Публікація', 'Аналітика'];
  const nodes = [{ id: 'n0', title: 'Мозок', kind: 'brain', x: 40, y: 260 }]
    .concat(stages.map((t, i) => ({ id: 'n' + (i + 1), title: t, kind: 'stage', x: 300 + i * 260, y: 60 + (i % 2) * 40 })));
  const edges = [['n0', 'n1'], ['n1', 'n2'], ['n2', 'n3'], ['n3', 'n4'], ['n4', 'n5'], ['n5', 'n6'], ['n6', 'n0']]
    .map(([from, to]) => ({ from, to }));
  return { brain, nodes, edges, attach: {}, taskNode: {}, view: { x: 20, y: 20, z: .8 }, seq: 100, updated: 0 };
}

let B = null;
function board() {
  if (!B) {
    try { B = JSON.parse(localStorage.getItem(BOARD_KEY)); } catch { B = null; }
    if (!B || !Array.isArray(B.nodes)) B = boardDefaults();
  }
  return B;
}
// Схема й «Мозок» живуть у службовому рядку таблиці (format «_board», JSON у «Коментар»).
const BOARD_TMP = 'tmp-board';
function saveBoard(push = true) {
  if (push) B.updated = Date.now();
  localStorage.setItem(BOARD_KEY, JSON.stringify(B));
  if (!push || isDemo()) return;
  const json = JSON.stringify(B);
  S.outbox = S.outbox.filter(o => !(o.tmpId === BOARD_TMP || (S.boardRowId && o.action === 'update' && String(o.id) === String(S.boardRowId))));
  S.outbox.push(S.boardRowId
    ? { action: 'update', id: S.boardRowId, fields: { comment: json } }
    : { action: 'add', tmpId: BOARD_TMP, task: { title: 'BOARD (службовий рядок, не видаляти)', format: '_board', status: 'Готово', comment: json } });
  persist(); scheduleSync(1500);
}
function boardFromRemote(text) {
  if (!text) return;
  if (S.outbox.some(o => o.tmpId === BOARD_TMP || o.fields?.comment?.startsWith?.('{"brain"'))) return; // локальні зміни ще не пішли
  let r; try { r = JSON.parse(text); } catch { return; }
  if (!Array.isArray(r.nodes) || !Array.isArray(r.brain)) return;
  if ((r.updated || 0) > (board().updated || 0)) { B = r; saveBoard(false); if (typeof render === 'function' && ['brain', 'flow'].includes(S.ui.view) && !document.querySelector('.is-drag, .is-ghost')) render(); }
}
const bid = p => p + (++board().seq).toString(36);
const nodeById = id => board().nodes.find(n => n.id === id);
const brainById = id => board().brain.find(c => c.id === id);

// ───────── Мозок ─────────
function brainCard(c) {
  const where = Object.entries(board().attach).filter(([, ids]) => ids.includes(c.id)).map(([nid]) => nodeById(nid)?.title).filter(Boolean);
  return `
  <article class="bcard ${c.pinned ? 'is-pinned' : ''}" data-bcard="${esc(c.id)}">
    <button class="bgrip" data-grip aria-label="Перетягнути">⋮⋮</button>
    <div class="bcard-body">
      <div class="card-title">${esc(c.title)}</div>
      ${c.body ? `<div class="bcard-text">${esc(c.body)}</div>` : ''}
      ${where.length ? `<div class="meta"><span>На схемі: ${esc(where.join(', '))}</span></div>` : ''}
      <div class="card-actions">
        <button class="btn-doc" data-bact="pin">${c.pinned ? 'Відкріпити' : 'Закріпити'}</button>
        <button class="btn-doc" data-bact="send">Переслати</button>
        <button class="btn-doc" data-bact="edit-card">Змінити</button>
      </div>
    </div>
  </article>`;
}

function renderBrain() {
  const b = board();
  const pinned = b.brain.filter(c => c.pinned), rest = b.brain.filter(c => !c.pinned);
  return `
    <h1 class="h1">Мозок<small>${b.brain.length}</small></h1>
    <p class="hint">Тягни за ⋮⋮, щоб змінити порядок. Закріплені завжди зверху. «Переслати» робить задачу або чіпляє картку до етапу схеми.</p>
    <div class="bactions"><button class="btn-ghost" data-bact="new-card">+ Картка</button></div>
    ${pinned.length ? `<div class="eyebrow">Закріплені</div><div class="list" data-bgroup="pinned">${pinned.map(brainCard).join('')}</div>` : ''}
    <div class="eyebrow">${pinned.length ? 'Інші' : 'Усі картки'}</div>
    <div class="list" data-bgroup="rest">${rest.length ? rest.map(brainCard).join('') : '<div class="empty"><b>Порожньо</b>Додай першу картку.</div>'}</div>`;
}

function openCardEditor(c) {
  openSheet(`
    <form id="bcard-form" autocomplete="off" data-bid="${esc(c?.id || '')}">
      <h2>${c ? 'Картка мозку' : 'Нова картка'}</h2>
      <label class="field"><span>Назва</span><input class="input input--title" name="title" required value="${esc(c?.title || '')}"></label>
      <label class="field"><span>Текст</span><textarea class="input" name="body" rows="5">${esc(c?.body || '')}</textarea></label>
      <div class="sheet-actions">
        ${c ? '<button type="button" class="btn-danger" data-bact="del-card">Видалити</button>' : '<button type="button" class="btn-ghost" data-act="close">Скасувати</button>'}
        <button class="btn-primary">Зберегти</button>
      </div>
    </form>`, el => setTimeout(() => el.querySelector('[name=title]').focus(), 60));
}

function openSend(c) {
  const b = board();
  openSheet(`
    <div data-bid="${esc(c.id)}">
      <h2>Переслати «${esc(c.title)}»</h2>
      <div class="field"><span>У задачі</span>
        <button class="btn-primary" data-bact="send-task">Створити задачу з картки</button></div>
      <div class="field"><span>Закріпити на етапі схеми</span>
        <div class="chips chips--wrap">${b.nodes.filter(n => n.kind !== 'brain').map(n => {
          const on = (b.attach[n.id] || []).includes(c.id);
          return `<button class="chip ${on ? 'on' : ''}" data-bact="toggle-attach" data-node="${esc(n.id)}">${esc(n.title)}${on ? '<em>✓</em>' : ''}</button>`;
        }).join('')}</div></div>
      <div class="sheet-actions"><button type="button" class="btn-ghost" data-act="close">Готово</button></div>
    </div>`);
}

// перетягування карток мозку (вказівник: миша й палець)
function brainDrag(e, grip) {
  const el = grip.closest('[data-bcard]'), id = el.dataset.bcard;
  e.preventDefault();
  el.classList.add('is-drag');
  const move = ev => {
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-bcard]');
    if (!over || over === el) return;
    const b = board(), a = brainById(id), o = brainById(over.dataset.bcard);
    if (!a || !o) return;
    const r = over.getBoundingClientRect(), after = ev.clientY > r.top + r.height / 2;
    a.pinned = o.pinned; // перенесли в іншу групу = закріпили/відкріпили
    b.brain.splice(b.brain.indexOf(a), 1);
    b.brain.splice(b.brain.indexOf(o) + (after ? 1 : 0), 0, a);
    const pos = el.getBoundingClientRect().top;
    render();
    const nel = document.querySelector(`[data-bcard="${CSS.escape(id)}"]`);
    if (nel) { nel.classList.add('is-drag'); window.scrollBy(0, nel.getBoundingClientRect().top - pos); }
  };
  const up = () => {
    removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
    saveBoard(); render();
  };
  addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
}

// ───────── Схема ─────────
const activeTasks = () => (S.tasks || []).filter(t => !isDone(t));
function tasksOf(nid) { const m = board().taskNode; return activeTasks().filter(t => m[t.id] === nid); }

function edgePath(a, b) {
  const x1 = a.x + NODE_W, y1 = a.y + 22, x2 = b.x, y2 = b.y + 22;
  const dx = Math.max(60, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

function nodeHTML(n) {
  const b = board();
  const cards = (b.attach[n.id] || []).map(brainById).filter(Boolean);
  const tasks = tasksOf(n.id);
  return `
  <div class="fnode ${n.kind === 'brain' ? 'is-brain' : ''}" data-node="${esc(n.id)}" style="left:${n.x}px;top:${n.y}px;width:${NODE_W}px">
    <span class="fport in"></span>
    <div class="fnode-head" data-nmove>${esc(n.title)}<em>${tasks.length || ''}</em></div>
    <span class="fport out" data-nport title="Тягни, щоб зʼєднати"></span>
    <div class="fnode-body">
      ${n.kind === 'brain' ? `<div class="fsmall">${b.brain.filter(c => c.pinned).map(c => esc(c.title)).join(' · ') || 'Закріплені картки мозку'}</div>` : ''}
      ${cards.map(c => `<span class="fpin">${esc(c.title)}<button data-bact="detach" data-card="${esc(c.id)}" aria-label="Відкріпити">✕</button></span>`).join('')}
      ${tasks.map(t => `<span class="ftask s-${statusIdx(t.status)}" data-ftask="${esc(t.id)}">${esc(t.title || 'Без назви')}</span>`).join('')}
    </div>
  </div>`;
}

function renderFlow() {
  const b = board(), v = b.view;
  const free = activeTasks().filter(t => !nodeById(b.taskNode[t.id]));
  const edges = b.edges.map((e, i) => {
    const a = nodeById(e.from), c = nodeById(e.to); if (!a || !c) return '';
    const d = edgePath(a, c);
    return `<g data-edge="${i}"><path class="fedge-hit" d="${d}"/><path class="fedge" d="${d}"/></g>`;
  }).join('');
  return `
    <div class="flow-top">
      <h1 class="h1">Схема<small>${b.nodes.length} вузлів</small></h1>
      <div class="flow-tools">
        <button class="chip" data-bact="new-node">+ Вузол</button>
        <button class="chip" data-bact="zoom" data-val="-1" aria-label="Зменшити">−</button>
        <button class="chip" data-bact="zoom" data-val="1" aria-label="Збільшити">+</button>
        <button class="chip" data-bact="fit">Вся схема</button>
      </div>
    </div>
    <p class="hint">Тягни вузол за назву. З правої точки тягни лінію до іншого вузла, щоб зʼєднати; тапни лінію, щоб розʼєднати. Задачі перетягуй між етапами.</p>
    <div class="flow" id="flow">
      <div class="flow-world" id="flow-world" style="transform:translate(${v.x}px,${v.y}px) scale(${v.z})">
        <svg class="flow-svg" id="flow-svg">${edges}<path class="fedge is-temp" id="flow-temp" d=""/></svg>
        ${b.nodes.map(nodeHTML).join('')}
      </div>
    </div>
    <div class="flow-tray" data-tray>
      <div class="eyebrow">Без етапу · ${free.length}</div>
      <div class="flow-tray-list">${free.length ? free.map(t => `<span class="ftask s-${statusIdx(t.status)}" data-ftask="${esc(t.id)}">${esc(t.title || 'Без назви')}</span>`).join('') : '<span class="fsmall">Усі активні задачі розкладені по етапах</span>'}</div>
    </div>`;
}

function flowPoint(ev) { // екранні координати → координати схеми
  const r = $('#flow').getBoundingClientRect(), v = board().view;
  return { x: (ev.clientX - r.left - v.x) / v.z, y: (ev.clientY - r.top - v.y) / v.z };
}

function flowFit() {
  const b = board(), box = $('#flow'); if (!box || !b.nodes.length) return;
  const xs = b.nodes.map(n => n.x), ys = b.nodes.map(n => n.y);
  const minX = Math.min(...xs), minY = Math.min(...ys), w = Math.max(...xs) + NODE_W - minX, h = Math.max(...ys) + 160 - minY;
  const z = Math.max(.3, Math.min(1.2, (box.clientWidth - 80) / w, (box.clientHeight - 80) / h));
  b.view = { z, x: 40 - minX * z, y: 40 - minY * z };
  saveBoard(); render();
}

// один обробник вказівника для всієї схеми: вузли, порти, задачі, панорама
function flowPointerDown(e) {
  const flow = e.target.closest('#flow, [data-tray]'); if (!flow) return;
  if (e.target.closest('button')) return;
  const b = board(), start = { x: e.clientX, y: e.clientY };
  let moved = false, onMove, onUp;
  const far = ev => moved || (moved = Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > 5);
  const listen = () => {
    addEventListener('pointermove', onMove); addEventListener('pointerup', onUp); addEventListener('pointercancel', onUp);
  };
  const stop = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', onUp); removeEventListener('pointercancel', onUp); };

  const taskEl = e.target.closest('[data-ftask]');
  const port = e.target.closest('[data-nport]');
  const head = e.target.closest('[data-nmove]');
  const edge = e.target.closest('[data-edge]');

  if (taskEl) { // переслати задачу на інший етап
    e.preventDefault();
    const id = taskEl.dataset.ftask; let ghost = null;
    onMove = ev => {
      if (!far(ev)) return;
      if (!ghost) { ghost = taskEl.cloneNode(true); ghost.classList.add('is-ghost'); document.body.appendChild(ghost); }
      ghost.style.left = ev.clientX + 'px'; ghost.style.top = ev.clientY + 'px';
      document.querySelectorAll('.fnode.is-over').forEach(n => n.classList.remove('is-over'));
      ghost.hidden = true; document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-node]')?.classList.add('is-over'); ghost.hidden = false;
    };
    onUp = ev => {
      stop();
      if (!moved) return openDetail(id);
      ghost.remove();
      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const node = hit?.closest('[data-node]'), tray = hit?.closest('[data-tray]');
      if (node) { b.taskNode[id] = node.dataset.node; toast(`Переслано: ${nodeById(node.dataset.node).title}`); }
      else if (tray) { delete b.taskNode[id]; toast('Знято з етапу'); }
      saveBoard(); render();
    };
    return listen();
  }

  if (port) { // зʼєднати вузли
    e.preventDefault();
    const from = nodeById(port.closest('[data-node]').dataset.node), temp = $('#flow-temp');
    onMove = ev => { const p = flowPoint(ev); temp.setAttribute('d', edgePath(from, { x: p.x, y: p.y - 22 })); };
    onUp = ev => {
      stop(); temp.setAttribute('d', '');
      const to = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-node]')?.dataset.node;
      if (!to || to === from.id) return;
      if (b.edges.some(x => x.from === from.id && x.to === to)) return toast('Уже зʼєднано');
      b.edges.push({ from: from.id, to }); saveBoard(); render(); toast(`Зʼєднано: ${from.title} → ${nodeById(to).title}`);
    };
    return listen();
  }

  if (head) { // рухати вузол
    e.preventDefault();
    const el = head.closest('[data-node]'), n = nodeById(el.dataset.node), o = { x: n.x, y: n.y }, z = b.view.z;
    onMove = ev => {
      if (!far(ev)) return;
      n.x = Math.round(o.x + (ev.clientX - start.x) / z); n.y = Math.round(o.y + (ev.clientY - start.y) / z);
      el.style.left = n.x + 'px'; el.style.top = n.y + 'px';
      $('#flow-svg').querySelectorAll('[data-edge]').forEach(g => {
        const ed = b.edges[g.dataset.edge]; if (ed.from !== n.id && ed.to !== n.id) return;
        const d = edgePath(nodeById(ed.from), nodeById(ed.to)); g.querySelectorAll('path').forEach(p => p.setAttribute('d', d));
      });
    };
    onUp = () => { stop(); if (moved) saveBoard(); else openNodeEditor(n); };
    return listen();
  }

  if (edge) { // розʼєднати
    const i = +edge.dataset.edge, ed = b.edges[i];
    b.edges.splice(i, 1); saveBoard(); render();
    toast(`Розʼєднано: ${nodeById(ed.from)?.title} → ${nodeById(ed.to)?.title}`, { label: 'Повернути', fn: () => { b.edges.push(ed); saveBoard(); render(); } });
    return;
  }

  if (e.target.closest('#flow') && !e.target.closest('[data-node]')) { // панорама
    const o = { ...b.view }, world = $('#flow-world');
    onMove = ev => {
      b.view.x = o.x + ev.clientX - start.x; b.view.y = o.y + ev.clientY - start.y;
      world.style.transform = `translate(${b.view.x}px,${b.view.y}px) scale(${b.view.z})`;
    };
    onUp = () => { stop(); saveBoard(); };
    return listen();
  }
}

function openNodeEditor(n) {
  const isNew = !n;
  openSheet(`
    <form id="bnode-form" autocomplete="off" data-nid="${esc(n?.id || '')}">
      <h2>${isNew ? 'Новий вузол' : 'Вузол схеми'}</h2>
      <label class="field"><span>Назва</span><input class="input input--title" name="title" required value="${esc(n?.title || '')}"></label>
      ${!isNew && tasksOf(n.id).length ? `<p class="hint">Задач на етапі: ${tasksOf(n.id).length}. Після видалення вони повернуться в «Без етапу».</p>` : ''}
      <div class="sheet-actions">
        ${!isNew && n.kind !== 'brain' ? '<button type="button" class="btn-danger" data-bact="del-node">Видалити</button>' : '<button type="button" class="btn-ghost" data-act="close">Скасувати</button>'}
        <button class="btn-primary">Зберегти</button>
      </div>
    </form>`, el => setTimeout(() => el.querySelector('[name=title]').focus(), 60));
}

// ───────── події ─────────
document.addEventListener('pointerdown', e => {
  const grip = e.target.closest('[data-grip]');
  if (grip) return brainDrag(e, grip);
  if (S.ui.view === 'flow') flowPointerDown(e);
});

document.addEventListener('wheel', e => {
  if (S.ui.view !== 'flow' || !e.target.closest('#flow')) return;
  e.preventDefault();
  const b = board(), r = $('#flow').getBoundingClientRect(), v = b.view;
  const z = Math.max(.3, Math.min(1.6, v.z * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
  const px = e.clientX - r.left, py = e.clientY - r.top;
  v.x = px - (px - v.x) * z / v.z; v.y = py - (py - v.y) * z / v.z; v.z = z;
  $('#flow-world').style.transform = `translate(${v.x}px,${v.y}px) scale(${v.z})`;
  clearTimeout(flowPointerDown.t); flowPointerDown.t = setTimeout(saveBoard, 300);
}, { passive: false });

document.addEventListener('click', e => {
  const el = e.target.closest('[data-bact]'); if (!el) return;
  const b = board(), act = el.dataset.bact;
  const card = brainById(el.closest('[data-bcard]')?.dataset.bcard || el.closest('[data-bid]')?.dataset.bid);
  switch (act) {
    case 'new-card': return openCardEditor(null);
    case 'edit-card': return openCardEditor(card);
    case 'pin': card.pinned = !card.pinned; saveBoard(); render(); return toast(card.pinned ? 'Закріплено' : 'Відкріплено');
    case 'send': return openSend(card);
    case 'send-task':
      closeSheet(); addTask({ title: card.title, status: 'Входящие', comment: card.body, owner: '', priority: '', format: 'Мозок' });
      return toast('Задачу створено з картки');
    case 'toggle-attach': {
      const ids = b.attach[el.dataset.node] = b.attach[el.dataset.node] || [];
      const i = ids.indexOf(card.id); i > -1 ? ids.splice(i, 1) : ids.push(card.id);
      saveBoard(); render(); return openSend(card);
    }
    case 'detach': {
      const nid = el.closest('[data-node]').dataset.node, ids = b.attach[nid] || [];
      ids.splice(ids.indexOf(el.dataset.card), 1); saveBoard(); render(); return toast('Відкріплено від етапу');
    }
    case 'del-card': {
      if (!confirm(`Видалити картку «${card.title}»?`)) return;
      b.brain.splice(b.brain.indexOf(card), 1);
      Object.values(b.attach).forEach(ids => { const i = ids.indexOf(card.id); if (i > -1) ids.splice(i, 1); });
      closeSheet(); saveBoard(); render(); return;
    }
    case 'new-node': return openNodeEditor(null);
    case 'del-node': {
      const nid = el.closest('[data-nid]').dataset.nid;
      b.nodes = b.nodes.filter(n => n.id !== nid);
      b.edges = b.edges.filter(x => x.from !== nid && x.to !== nid);
      delete b.attach[nid];
      Object.keys(b.taskNode).forEach(t => { if (b.taskNode[t] === nid) delete b.taskNode[t]; });
      closeSheet(); saveBoard(); render(); return;
    }
    case 'zoom': {
      const box = $('#flow'), v = b.view, z = Math.max(.3, Math.min(1.6, v.z * (+el.dataset.val > 0 ? 1.2 : 1 / 1.2)));
      const cx = box.clientWidth / 2, cy = box.clientHeight / 2;
      v.x = cx - (cx - v.x) * z / v.z; v.y = cy - (cy - v.y) * z / v.z; v.z = z;
      saveBoard(); return render();
    }
    case 'fit': return flowFit();
  }
});

document.addEventListener('submit', e => {
  const f = e.target;
  if (f.id === 'bcard-form') {
    e.stopImmediatePropagation(); e.preventDefault();
    const b = board(), title = f.elements.title.value.trim(), body = f.elements.body.value.trim();
    if (!title) return;
    const c = brainById(f.dataset.bid);
    if (c) Object.assign(c, { title, body }); else b.brain.unshift({ id: bid('b'), title, body, pinned: false });
    closeSheet(); saveBoard(); render(); toast('Збережено');
  } else if (f.id === 'bnode-form') {
    e.stopImmediatePropagation(); e.preventDefault();
    const b = board(), title = f.elements.title.value.trim(); if (!title) return;
    const n = nodeById(f.dataset.nid);
    if (n) n.title = title;
    else {
      const box = $('#flow'), v = b.view;
      b.nodes.push({ id: bid('n'), title, kind: 'stage', x: Math.round((box.clientWidth / 2 - v.x) / v.z - NODE_W / 2), y: Math.round((box.clientHeight / 2 - v.y) / v.z - 40) });
    }
    closeSheet(); saveBoard(); render();
  }
}, true);
