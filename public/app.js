const $ = (s, root = document) => root.querySelector(s);
const SVG = 'http://www.w3.org/2000/svg';
const MAX_IMAGE = 15 * 1024 * 1024;

const MODES = {
  work: { word: 'WORK', name: '工作', newTitle: '新增待確認', titleHint: '要確認什麼？', add: '新增事項' },
  private: { word: 'PRIVATE', name: '私人', newTitle: '新增筆記', titleHint: '標題', add: '新增筆記' },
};

// 每個環境自己的導覽列
const NAV = {
  work: [
    { key: 'open', name: '待確認', icon: 'work', title: '待確認事項', label: '件待確認' },
    { key: 'done', name: '已確認', icon: 'check', title: '已確認事項', label: '件已確認' },
    { key: 'all', name: '全部', icon: 'list', title: '全部事項', label: '件事項' },
  ],
  private: [
    { key: 'all', name: '筆記', icon: 'note', title: '私人筆記', label: '則筆記' },
    { key: 'album', name: '相簿', icon: 'image', title: '相簿', label: '張圖片' },
  ],
};
const newFilter = (m) => ({ status: NAV[m][0].key, day: null, q: '' });

/* ---------- 小工具 ---------- */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}
function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG, 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}
function s(tag, attrs, parent) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  parent.append(el);
  return el;
}
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const md = (due) => due.slice(5).replace('-', '.');

let toastTimer;
function toast(message, bad = false) {
  const t = $('#toast');
  t.textContent = message;
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 6000 : 2600);
}

async function call(method, url, body, headers = {}) {
  const raw = body instanceof Blob;
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body && !raw ? { 'Content-Type': 'application/json' } : headers,
      body: body && !raw ? JSON.stringify(body) : body,
    });
  } catch {
    throw new Error('連不上網站，請確認伺服器還在執行');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && (choosing || !$('#app').hidden)) showLogin(false, '登入已過期，請重新登入');
    throw new Error(data.error || '發生錯誤，請再試一次');
  }
  return data;
}

// 刪除類按鈕：第一次按只會變成確認狀態
function armed(button, text, action) {
  const label = button.textContent;
  let timer;
  button.addEventListener('click', () => {
    if (button.classList.contains('armed')) { clearTimeout(timer); action(); return; }
    button.classList.add('armed');
    button.textContent = text;
    timer = setTimeout(() => { button.classList.remove('armed'); button.textContent = label; }, 3500);
  });
  return button;
}

/* ---------- 裝飾：等高線與時鐘圓環 ---------- */
document.querySelectorAll('.contours').forEach((svg) => {
  svg.setAttribute('viewBox', '0 0 1000 600');
  for (const [cx, cy, seed] of [[230, 430, 1]]) {
    for (let r = 26; r < 900; r += 24) {
      let d = '';
      for (let a = 0; a <= 72; a++) {
        const t = (a / 72) * Math.PI * 2;
        const w = r * (1 + 0.16 * Math.sin(t * 3 + seed + r / 420) + 0.09 * Math.sin(t * 5 - seed * 2 + r / 300));
        d += `${a ? 'L' : 'M'}${(cx + Math.cos(t) * w * 1.35).toFixed(1)} ${(cy + Math.sin(t) * w).toFixed(1)}`;
      }
      s('path', { d: `${d}Z` }, svg);
    }
  }
});

const dial = $('#dial');
s('circle', { r: 168, class: 'ring' }, dial);
const ticks = Array.from({ length: 60 }, (_, i) =>
  s('line', { y1: -190, y2: i % 5 ? -199 : -204, transform: `rotate(${i * 6})`, class: 'tick' }, dial));
const arc = (span) => {
  const x = Math.sin((span * Math.PI) / 360) * 197;
  const y = -Math.cos((span * Math.PI) / 360) * 197;
  return `M${-x} ${y}A197 197 0 0 1 ${x} ${y}`;
};
const hourHand = s('path', { d: arc(34), class: 'hand' }, dial);
const minuteHand = s('path', { d: arc(16), class: 'hand' }, dial);
function tick() {
  const n = new Date();
  $('#clock-time').textContent = `${pad(n.getHours())}:${pad(n.getMinutes())}`;
  $('#clock-date').textContent = `${ymd(n).replaceAll('-', '.')} 星期${'日一二三四五六'[n.getDay()]}`;
  hourHand.setAttribute('transform', `rotate(${(n.getHours() % 12) * 30 + n.getMinutes() / 2})`);
  minuteHand.setAttribute('transform', `rotate(${n.getMinutes() * 6})`);
  ticks.forEach((t, i) => t.classList.toggle('on', i <= n.getSeconds()));
}
tick();
setInterval(() => { if (!$('#login').hidden) tick(); }, 1000);

/* ---------- 狀態 ---------- */
let mode = localStorage.getItem('mode') === 'private' ? 'private' : 'work';
let items = [];
let selected = null; // null 代表正在新增
let filter = { status: 'open', day: null, q: '' };
let sort = localStorage.getItem('sort') === 'due' ? 'due' : 'custom';
let needsSetup = false;
let choosing = false; // 已登入，正在選擇環境
let busy = false;
// 沒存檔的內容依項目保留，切換時不會消失
const drafts = new Map();
const draftKey = () => selected ?? `new-${mode}`;

function setMode(next) {
  mode = next;
  localStorage.setItem('mode', mode);
  document.body.dataset.mode = mode;
  document.title = `${MODES[mode].name}｜我的據點`;
  $('#stage-word').textContent = MODES[mode].word;
  document.querySelectorAll('[name=mode]').forEach((r) => { r.checked = r.value === mode; });
}

/* ---------- 登入 ---------- */
const form = $('#login-form');
function setChoosing(on) {
  choosing = on;
  for (const el of document.querySelectorAll('.credential')) {
    el.hidden = on;
    $('input', el).required = !on;
  }
}
function showSwitch() {
  setChoosing(true);
  closePanel();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-title').textContent = '切換環境';
  $('#login-submit span').textContent = '進入';
  $('#login-hint').hidden = $('#again-field').hidden = true;
  form.again.required = false;
  $('#login-error').textContent = '';
  tick();
  $('[name=mode]:checked').focus();
}
function showLogin(setup, message = '') {
  setChoosing(false);
  needsSetup = setup;
  items = [];
  selected = null;
  drafts.clear();
  $('#list').replaceChildren();
  $('#panel').replaceChildren();
  closePanel();
  if ($('#viewer').open) $('#viewer').close();
  $('#app').hidden = true;
  $('#login').hidden = false;
  $('#login-title').textContent = setup ? '建立帳號' : '登入';
  $('#login-submit span').textContent = setup ? '建立並進入' : '登入';
  $('#login-hint').hidden = !setup;
  $('#again-field').hidden = !setup;
  form.again.required = setup;
  form.password.autocomplete = setup ? 'new-password' : 'current-password';
  $('#login-error').textContent = message;
  tick();
}
form.addEventListener('change', (e) => { if (e.target.name === 'mode') setMode(e.target.value); });
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = $('#login-error');
  error.textContent = '';
  if (!choosing && needsSetup && form.password.value !== form.again.value) {
    error.textContent = '兩次輸入的密碼不一樣';
    return;
  }
  $('#login-submit').disabled = true;
  try {
    // 用 elements 取值，因為 form.name 是表單本身的屬性
    if (!choosing) await call('POST', needsSetup ? '/api/setup' : '/api/login', { name: form.elements.name.value, password: form.password.value });
    form.password.value = form.again.value = '';
    await enter();
  } catch (err) {
    error.textContent = err.message;
  } finally {
    $('#login-submit').disabled = false;
  }
});

async function enter() {
  await load(mode);
  choosing = false;
  $('#login').hidden = true;
  $('#app').hidden = false;
}
async function load(next) {
  const loaded = await call('GET', `/api/items?mode=${next}`);
  setMode(next);
  items = loaded;
  selected = null;
  filter = newFilter(next);
  $('#search').value = '';
  renderBoard();
  renderPanel();
}

/* ---------- 清單 ---------- */
const today = () => ymd(new Date());
const isOverdue = (i) => !i.done && i.due && i.due < today();

function visibleItems() {
  const q = filter.q.trim().toLowerCase();
  return items
    .filter((i) => filter.status === 'all' || filter.status === 'album' || (filter.status === 'done') === i.done)
    .filter((i) => !filter.day || (filter.day === 'overdue' ? isOverdue(i) : i.due === filter.day))
    .filter((i) => !q || [i.title, i.body, i.contact, i.answer].some((t) => t.toLowerCase().includes(q)))
    .sort((a, b) => a.done - b.done
      || (a.done ? b.updated - a.updated : mode === 'work' && sort === 'custom' ? a.position - b.position : (a.due || '9').localeCompare(b.due || '9') || b.created - a.created));
}

function renderBoard() {
  const work = mode === 'work';
  const open = items.filter((i) => !i.done);
  const page = NAV[mode].find((n) => n.key === filter.status);
  const album = filter.status === 'album';
  const total = { open: open.length, done: items.length - open.length, all: items.length, album: items.reduce((n, i) => n + i.images.length, 0) };
  $('#board-title').textContent = page.title;
  $('#tally').textContent = pad(total[page.key]);
  $('#tally-label').textContent = page.label;
  $('#env').textContent = MODES[mode].name;
  renderNav();

  $('#days').hidden = !work || filter.status !== 'open';
  $('#sort').hidden = !work || filter.status === 'done';
  $('#sort').value = sort;
  if (!$('#days').hidden) renderDays(open);

  const rows = visibleItems();
  $('#list').classList.toggle('album', album);
  if (album && rows.some((i) => i.images.length)) { renderAlbum(rows); return; }
  if (album) rows.length = 0;
  $('#list').replaceChildren(...(rows.length ? rows.map(renderRow) : [h('li', { className: 'empty' }, emptyText())]));
}
function emptyText() {
  if (filter.q || filter.day) return '沒有符合條件的項目。';
  if (filter.status === 'album') return '筆記裡還沒有圖片。';
  if (mode === 'private') return '還沒有筆記，從「新增筆記」開始寫第一則。';
  if (filter.status === 'done') return '還沒有已確認的事項。';
  return items.length ? '目前沒有待確認的事項。' : '還沒有事項，從「新增待確認」加入第一件。';
}

function renderDays(open) {
  const start = new Date();
  const count = (test) => open.filter(test).length;
  const cell = (key, top, main, n) => h('button', {
    className: `day${n ? ' has' : ''}${key === 'overdue' ? ' overdue' : ''}`,
    'aria-pressed': String(filter.day === key),
    'aria-label': `${top} ${main}，${n} 件`,
    onclick: () => {
      filter.day = filter.day === key ? null : key;
      renderBoard();
    },
  }, h('span', {}, top), h('b', {}, main), h('i', {}, n ? `${n} 件` : ''));

  const cells = [];
  const late = count(isOverdue);
  if (late) cells.push(cell('overdue', '之前', '逾期', late));
  for (let k = 0; k < 14; k++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + k);
    const key = ymd(d);
    cells.push(cell(key, k ? `週${'日一二三四五六'[d.getDay()]}` : '今天', md(key), count((i) => i.due === key)));
  }
  $('#days').replaceChildren(...cells);
}
function renderNav() {
  const nav = $('#nav');
  if (nav.dataset.mode !== mode) {
    nav.dataset.mode = mode;
    nav.replaceChildren(...NAV[mode].map((n) => h('button', {
      'data-key': n.key,
      onclick: () => {
        filter.status = n.key;
        filter.day = null;
        closePanel();
        renderBoard();
        $('.board').scrollTop = 0;
      },
    }, icon(n.icon), h('span', {}, n.name))));
  }
  for (const b of nav.children) b.setAttribute('aria-current', b.dataset.key === filter.status ? 'page' : 'false');
}
function renderAlbum(rows) {
  const pics = rows.flatMap((item) => savedPics(item).map((p) => ({ ...p, item })));
  $('#list').replaceChildren(...pics.map((p, n) => h('li', {},
    h('button', { className: 'zoom', 'aria-label': `放大 ${p.name}`, onclick: () => view(pics, n) }, h('img', { src: p.src, alt: p.name, loading: 'lazy' })),
    h('button', { className: 'from', title: '打開這則筆記', onclick: () => select(p.item.id) }, p.item.title))));
}

function renderRow(item) {
  const work = mode === 'work';
  const dated = new Date(item.created);
  const when = work ? item.due : ymd(dated);
  const dueState = item.done ? '' : isOverdue(item) ? ' late' : work && item.due === today() ? ' now' : '';
  const meta = [
    item.contact && `找 ${item.contact} 確認`,
    dueState === ' late' && '已過期',
    dueState === ' now' && '今天到期',
    drafts.has(item.id) && '尚未儲存',
  ].filter(Boolean).join('　');
  const preview = item.done && item.answer ? `結果：${item.answer}` : item.body;

  const sortable = work && sort === 'custom' && filter.status !== 'done';
  return h('li', { className: `row${item.done ? ' done' : ''}${selected === item.id ? ' selected' : ''}`, 'data-id': item.id },
    sortable && (item.done ? h('span', { className: 'grip' }) : h('button', {
      className: 'grip', title: '拖曳排序', 'aria-label': `移動「${item.title}」，可用上下方向鍵`,
      onpointerdown: startDrag,
      onkeydown: (e) => moveByKey(e, item),
    }, icon('grip'))),
    work && h('button', {
      className: 'check', 'aria-label': item.done ? `將「${item.title}」改回待確認` : `將「${item.title}」標記為已確認`,
      'aria-pressed': String(item.done), onclick: () => toggleDone(item),
    }, icon('check')),
    h('button', { className: 'open', onclick: () => select(item.id) },
      h('span', { className: `plate${dueState}${when ? '' : ' none'}` }, when ? md(when) : '無期限'),
      h('span', { className: 'text' },
        h('b', {}, item.title),
        preview && h('span', { className: 'preview' }, preview),
        meta && h('span', { className: 'meta' }, meta))),
    item.images.length > 0 && h('button', {
      className: 'thumb', 'aria-label': `放大「${item.title}」的圖片，共 ${item.images.length} 張`,
      onclick: () => view(savedPics(item)),
    },
      h('img', { src: `/api/images/${item.images[0].id}`, alt: '', loading: 'lazy' }),
      item.images.length > 1 && h('i', {}, `+${item.images.length - 1}`)));
}

/* ---------- 拖曳排序 ---------- */
let orderQueue = Promise.resolve();
// 把 id 放到 beforeId 前面（或 afterId 後面）。篩選時沒顯示的項目也會保留相對位置
function moveItem(id, beforeId, afterId) {
  const ids = items.filter((i) => !i.done).sort((a, b) => a.position - b.position).map((i) => i.id);
  const old = ids.join();
  ids.splice(ids.indexOf(id), 1);
  ids.splice(beforeId ? ids.indexOf(beforeId) : ids.indexOf(afterId) + 1, 0, id);
  if (ids.join() !== old) {
    ids.forEach((x, n) => { items.find((i) => i.id === x).position = n; });
    const from = mode;
    orderQueue = orderQueue.then(() => call('PUT', '/api/order', { ids })).catch(async (e) => {
      toast(`順序沒有存成功：${e.message}`, true);
      const saved = await call('GET', `/api/items?mode=${from}`).catch(() => null);
      if (saved && mode === from && !$('#app').hidden) { items = saved; renderBoard(); }
    });
  }
  renderBoard();
}
const openRow = (el) => (el && el.dataset.id && !el.classList.contains('done') ? el : null);
const rowId = (el) => (openRow(el) ? Number(el.dataset.id) : null);

function moveByKey(e, item) {
  const row = e.currentTarget.closest('.row');
  const target = e.key === 'ArrowUp' ? rowId(row.previousElementSibling) : e.key === 'ArrowDown' ? rowId(row.nextElementSibling) : null;
  if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return;
  e.preventDefault();
  if (!target) return;
  if (e.key === 'ArrowUp') moveItem(item.id, target);
  else moveItem(item.id, null, target);
  $(`.row[data-id="${item.id}"] .grip`)?.focus();
}

function startDrag(e) {
  if (e.button !== 0 || $('.row.dragging')) return;
  e.preventDefault();
  const grip = e.currentTarget;
  const row = grip.closest('.row');
  const board = $('.board');
  const grab = e.clientY - row.getBoundingClientRect().top;
  let y = e.clientY;
  let frame;
  grip.setPointerCapture(e.pointerId);
  row.classList.add('dragging');

  // 移動的是旁邊的列，被拖的列留在原處，指標才不會中斷
  const place = () => {
    const middle = y - grab + row.offsetHeight / 2;
    const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    let near;
    while ((near = openRow(row.previousElementSibling)) && middle < mid(near)) row.after(near);
    while ((near = openRow(row.nextElementSibling)) && middle > mid(near)) row.before(near);
    row.style.transform = '';
    row.style.transform = `translateY(${y - grab - row.getBoundingClientRect().top}px)`;
  };
  const loop = () => { // 拖到上下邊緣時自動捲動
    if (!row.isConnected) return finish(false);
    const box = board.getBoundingClientRect();
    const speed = y < box.top + 60 ? -10 : y > box.bottom - 60 ? 10 : 0;
    if (speed) { board.scrollTop += speed; place(); }
    frame = requestAnimationFrame(loop);
  };
  const move = (ev) => { y = ev.clientY; place(); };
  const finish = (keep) => {
    cancelAnimationFrame(frame);
    stop.abort();
    row.classList.remove('dragging');
    row.style.transform = '';
    if (!row.isConnected) return;
    const before = rowId(row.nextElementSibling);
    const after = rowId(row.previousElementSibling);
    if (keep && (before || after)) moveItem(Number(row.dataset.id), before, after);
    else renderBoard();
  };
  const stop = new AbortController();
  const on = { signal: stop.signal };
  grip.addEventListener('pointermove', move, on);
  grip.addEventListener('pointerup', () => finish(true), on);
  grip.addEventListener('pointercancel', () => finish(false), on);
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') finish(false); }, on);
  frame = requestAnimationFrame(loop);
}

const replaceItem = (item) => { items = items.map((i) => (i.id === item.id ? item : i)); };

async function toggleDone(item) {
  try {
    replaceItem(await call('PATCH', `/api/items/${item.id}`, { done: !item.done }));
    renderBoard();
    if (selected === item.id) renderPanel();
    toast(item.done ? '已改回待確認' : '已標記為確認');
  } catch (e) { toast(e.message, true); }
}

/* ---------- 編輯區 ---------- */
function openPanel() { document.body.classList.add('panel-open'); }
function closePanel() { document.body.classList.remove('panel-open'); }
function select(id) {
  if (busy) return;
  selected = id;
  renderBoard();
  renderPanel();
  openPanel();
}

function getDraft() {
  const key = draftKey();
  if (!drafts.has(key)) {
    const i = items.find((x) => x.id === selected);
    drafts.set(key, { title: i?.title ?? '', body: i?.body ?? '', contact: i?.contact ?? '', due: i?.due ?? '', answer: i?.answer ?? '', files: [] });
  }
  return drafts.get(key);
}

function renderPanel() {
  const M = MODES[mode];
  const item = items.find((i) => i.id === selected);
  const work = mode === 'work';
  // 沒動過就不留草稿
  const values = drafts.get(draftKey()) ?? item ?? {};
  const field = (name, label, el) => {
    el.name = name;
    el.value = values[name] ?? '';
    el.addEventListener('input', () => { getDraft()[name] = el.value; });
    return h('label', { className: 'field' }, h('span', {}, label), el);
  };

  const picker = h('input', {
    type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif', multiple: true, className: 'sr',
    onchange: (e) => { addFiles([...e.target.files]); e.target.value = ''; },
  });
  const drop = h('label', {
    className: 'drop',
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); },
  }, picker, icon('image'), h('b', {}, '加入圖片'), h('span', {}, '點選、拖曳，或直接貼上截圖'));

  const formEl = h('form', {
    onsubmit: (e) => { e.preventDefault(); save(); },
    onkeydown: (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); formEl.requestSubmit(); } },
  },
    field('title', work ? '事項' : '標題', h('input', { maxLength: 200, required: true, placeholder: M.titleHint, autocomplete: 'off' })),
    work && h('div', { className: 'pair' },
      field('contact', '向誰確認', h('input', { maxLength: 100, autocomplete: 'off' })),
      field('due', '期限', h('input', { type: 'date' }))),
    field('body', work ? '說明' : '內容', h('textarea', { rows: work ? 4 : 9, maxLength: 20000 })),
    work && item && field('answer', '確認結果', h('textarea', { rows: 3, maxLength: 20000 })),
    h('div', { className: 'pics', id: 'pics' }),
    drop,
    h('div', { className: 'actions' },
      h('button', { className: 'primary', id: 'save' }, h('span', {}, item ? '儲存' : M.add), icon(item ? 'check' : 'plus')),
      work && item && h('button', { type: 'button', className: 'secondary', onclick: () => save({ done: !item.done }) },
        item.done ? '改回待確認' : '儲存並標記已確認'),
      item && armed(h('button', { type: 'button', className: 'danger' }, '刪除'), '再按一次刪除', () => remove(item))));

  $('#panel').replaceChildren(
    h('header', { className: 'panel-head' },
      h('h2', {}, item ? (work ? '事項內容' : '筆記內容') : M.newTitle),
      item && h('button', { className: 'to-new', onclick: () => select(null) }, M.newTitle),
      h('button', { className: 'close', 'aria-label': '關閉', onclick: closePanel }, icon('x'))),
    formEl);
  $('#panel').scrollTop = 0;
  renderPics();
}

function renderPics() {
  const item = items.find((i) => i.id === selected);
  const files = drafts.get(draftKey())?.files ?? [];
  const pic = (src, name, button, pending) => h('figure', { className: pending ? 'pending' : '' },
    h('button', { type: 'button', className: 'zoom', 'aria-label': `放大 ${name}`, onclick: () => {
      const all = [...savedPics(items.find((i) => i.id === selected)), ...files.map((f) => ({ src: f.url, name: f.file.name }))];
      view(all, all.findIndex((p) => p.src === src));
    } }, h('img', { src, alt: name })),
    button);
  $('#pics').replaceChildren(
    ...(item?.images ?? []).map((i) => pic(`/api/images/${i.id}`, i.name,
      armed(h('button', { type: 'button', className: 'remove', title: `移除 ${i.name}` }, '移除'), '確定移除', async () => {
        try {
          replaceItem(await call('DELETE', `/api/images/${i.id}`));
          renderBoard();
          if (selected === item.id) renderPics();
        } catch (e) { toast(e.message, true); }
      }))),
    ...files.map((f) => pic(f.url, f.file.name,
      h('button', { type: 'button', className: 'remove', onclick: () => {
        if (busy) return;
        URL.revokeObjectURL(f.url);
        files.splice(files.indexOf(f), 1);
        renderPics();
      } }, '移除'), true)));
}

function addFiles(list) {
  if (busy) return;
  const ok = list.filter((f) => /^image\/(png|jpeg|webp|gif|avif)$/.test(f.type) && f.size <= MAX_IMAGE);
  if (ok.length < list.length) toast('有檔案沒加入：只支援 15 MB 以內的 PNG、JPG、WebP、GIF、AVIF', true);
  if (!ok.length) return;
  getDraft().files.push(...ok.map((file) => ({ file, url: URL.createObjectURL(file) })));
  renderPics();
}
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if ($('#app').hidden || !files.length) return;
  e.preventDefault();
  addFiles(files);
  openPanel();
});
// 圖片掉在虛線框外面時，不要讓瀏覽器離開網站
for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());

async function save(extra = {}) {
  if (busy) return;
  const formEl = $('#panel form');
  if (!formEl.reportValidity()) return;
  busy = true;
  formEl.inert = true;
  const key = draftKey();
  const isNew = selected === null;
  const draft = getDraft();
  const { files, ...fields } = draft;
  try {
    let item = isNew
      ? await call('POST', '/api/items', { mode, ...fields })
      : await call('PATCH', `/api/items/${selected}`, { ...fields, ...extra });
    // 文字已存好，之後就算圖片失敗也只需要重傳圖片
    if (isNew) {
      items.unshift(item);
      drafts.delete(key);
      drafts.set(item.id, draft);
    } else replaceItem(item);

    let failed = '';
    while (files.length) {
      try {
        item = await call('POST', `/api/items/${item.id}/images`, files[0].file, { 'X-File-Name': encodeURIComponent(files[0].file.name) });
      } catch (e) { failed = e.message; break; }
      URL.revokeObjectURL(files[0].url);
      files.shift();
      replaceItem(item);
    }
    if ($('#app').hidden) return;
    if (failed) {
      selected = item.id;
      toast(`文字已儲存，但還有 ${files.length} 張圖片沒上傳：${failed}`, true);
    } else {
      drafts.delete(item.id);
      if (isNew) {
        filter = newFilter(mode);
        $('#search').value = '';
        closePanel();
      }
      toast(isNew ? '已新增' : 'done' in extra ? (extra.done ? '已標記為確認' : '已改回待確認') : '已儲存');
    }
    renderBoard();
    renderPanel();
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy = false;
    formEl.inert = false;
  }
}

async function remove(item) {
  if (busy) return;
  try {
    await call('DELETE', `/api/items/${item.id}`);
    items = items.filter((i) => i.id !== item.id);
    drafts.delete(item.id);
    selected = null;
    closePanel();
    renderBoard();
    renderPanel();
    toast('已刪除');
  } catch (e) { toast(e.message, true); }
}

/* ---------- 圖片放大 ---------- */
const viewer = $('#viewer');
const savedPics = (item) => (item?.images ?? []).map((i) => ({ src: `/api/images/${i.id}`, name: i.name }));
let gallery = [];
let shown = 0;
function view(pics, index = 0) {
  gallery = pics;
  showPic(index);
  viewer.showModal();
}
function showPic(index) {
  shown = (index + gallery.length) % gallery.length;
  viewer.classList.remove('full');
  $('img', viewer).src = gallery[shown].src;
  $('img', viewer).alt = gallery[shown].name;
  $('.count', viewer).textContent = `${shown + 1} / ${gallery.length}`;
  for (const el of viewer.querySelectorAll('.prev, .next, .count')) el.hidden = gallery.length < 2;
}
viewer.addEventListener('click', (e) => {
  if (e.target.closest('.prev')) showPic(shown - 1);
  else if (e.target.closest('.next')) showPic(shown + 1);
  else if (e.target.tagName === 'IMG') viewer.classList.toggle('full'); // 再點一次看原尺寸
  else viewer.close();
});
viewer.addEventListener('keydown', (e) => {
  if (gallery.length < 2) return;
  if (e.key === 'ArrowLeft') showPic(shown - 1);
  if (e.key === 'ArrowRight') showPic(shown + 1);
});

/* ---------- 側欄 ---------- */
$('#switch').addEventListener('click', () => { if (!busy) showSwitch(); });
$('#rail-new').addEventListener('click', () => { select(null); $('#panel [name=title]')?.focus(); });
$('#logout').addEventListener('click', async () => {
  if (busy) return;
  try { await call('POST', '/api/logout'); showLogin(false); } catch (e) { toast(e.message, true); }
});
$('#sort').addEventListener('change', (e) => {
  sort = e.target.value;
  localStorage.setItem('sort', sort);
  renderBoard();
});
$('#search').addEventListener('input', (e) => { filter.q = e.target.value; renderBoard(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#viewer').open) closePanel(); });

/* ---------- 啟動 ---------- */
setMode(mode);
try {
  const state = await call('GET', '/api/state');
  if (state.loggedIn) await enter();
  else showLogin(state.needsSetup);
} catch (e) {
  showLogin(false, e.message);
}
