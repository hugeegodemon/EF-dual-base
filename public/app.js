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
    { key: 'people', name: '對象', icon: 'people', title: '依對象整理', label: '位對象' },
    { key: 'done', name: '已確認', icon: 'check', title: '已確認事項', label: '件已確認' },
    { key: 'all', name: '全部', icon: 'list', title: '全部事項', label: '件事項' },
  ],
  private: [
    { key: 'all', name: '筆記', icon: 'note', title: '私人筆記', label: '則筆記' },
    { key: 'album', name: '相簿', icon: 'image', title: '相簿', label: '張圖片' },
    { key: 'games', name: '遊戲', icon: 'game', title: '遊戲帳號', label: '組帳號' },
    { key: 'tasks', name: '每日', icon: 'daily', title: '每日任務', label: '項未完成' },
    { key: 'events', name: '活動', icon: 'event', title: '活動倒數', label: '項倒數中' },
  ],
};
const TRASH_PAGE = { key: 'trash', title: '回收桶', label: '筆資料' }; // 從「設定」進入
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
function toast(message, bad = false, action = null) {
  const t = $('#toast');
  t.replaceChildren(message, ...(action ? [h('button', { onclick: () => { t.className = 'toast'; action.run(); } }, action.label)] : []));
  t.className = `toast show${bad ? ' bad' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad || action ? 6000 : 2600);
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
    throw Object.assign(new Error(data.error || '發生錯誤，請再試一次'), { status: res.status });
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
const lists = { games: [], tasks: [], events: [] };
let trash = [];
let revealed = null; // 編輯區目前顯示的解密內容
let selected = null; // null 代表正在新增
let filter = { status: 'open', day: null, q: '' };
let sort = localStorage.getItem('sort') === 'due' ? 'due' : 'custom';
let needsSetup = false;
let choosing = false; // 已登入，正在選擇環境
let busy = false;
// 沒存檔的內容依項目保留，切換時不會消失
const drafts = new Map();
// 目前頁面用的是哪一種資料
const kind = () => (filter.status in lists ? filter.status : 'items');
const current = () => (kind() === 'items' ? items : lists[kind()]);
const draftKey = () => (kind() === 'items' ? selected ?? `new-${mode}` : `${kind()}-${selected ?? 'new'}`);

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
  lists.games = [];
  lists.tasks = [];
  lists.events = [];
  trash = [];
  revealed = null;
  document.querySelectorAll('.sheet').forEach((d) => d.close());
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
  // 自動備份失敗時一定要讓人知道
  call('GET', '/api/auto-backup').then((a) => { if (a.enabled && a.error) toast(`自動備份失敗：${a.error}`, true); }).catch(() => {});
  choosing = false;
  $('#login').hidden = true;
  $('#app').hidden = false;
}
async function fetchData(next) {
  const [loaded, games, tasks, events] = await Promise.all([
    call('GET', `/api/items?mode=${next}`),
    ...(next === 'private' ? ['games', 'tasks', 'events'].map((t) => call('GET', `/api/${t}`)) : []),
  ]);
  items = loaded;
  Object.assign(lists, { games: games ?? [], tasks: tasks ?? [], events: events ?? [] });
}
async function load(next) {
  await fetchData(next);
  setMode(next);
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
    .filter((i) => filter.status !== 'people' || !i.done)
    .filter((i) => ['all', 'people'].includes(filter.status) || filter.status === 'album' || (filter.status === 'done') === i.done)
    .filter((i) => !filter.day || (filter.day === 'overdue' ? isOverdue(i) : i.due === filter.day))
    .filter((i) => !q || [i.title, i.body, i.contact, i.answer].some((t) => t.toLowerCase().includes(q)))
    .sort((a, b) => a.done - b.done
      || (a.done ? b.updated - a.updated : mode === 'private' || sort === 'custom' ? a.position - b.position : (a.due || '9').localeCompare(b.due || '9') || b.created - a.created));
}

function renderBoard() {
  const work = mode === 'work';
  const open = items.filter((i) => !i.done);
  const page = NAV[mode].find((n) => n.key === filter.status) ?? TRASH_PAGE;
  const album = filter.status === 'album';
  const total = { open: open.length, done: items.length - open.length, all: items.length, album: items.reduce((n, i) => n + i.images.length, 0),
    games: lists.games.length, tasks: lists.tasks.filter((t) => !taskDone(t)).length,
    events: lists.events.filter((e) => eventState(e).key !== 'ended').length, trash: trash.length,
    people: new Set(open.map((i) => i.contact).filter(Boolean)).size };
  $('#board-title').textContent = page.title;
  $('#tally').textContent = pad(total[page.key]);
  $('#tally-label').textContent = page.label;
  $('#env').textContent = MODES[mode].name;
  renderNav();

  $('#days').hidden = !['open', 'events'].includes(filter.status);
  $('#sort').hidden = !['open', 'all'].includes(filter.status) || !work;
  $('#sort').value = sort;
  if (filter.status === 'open') renderDays(open);
  // 活動用結束日標在日期軸上；done 讓它們不會被算成逾期事項
  if (filter.status === 'events') renderDays(lists.events.filter((e) => eventState(e).key !== 'ended').map((e) => ({ due: e.ends.slice(0, 10), done: true })));
  $('#contact-names').replaceChildren(...[...new Set(items.map((i) => i.contact).filter(Boolean))].map((n) => h('option', { value: n })));

  $('#list').classList.toggle('album', album);
  if (kind() !== 'items') { renderRecords(); return; }
  if (filter.status === 'trash') { renderTrash(); return; }
  const rows = visibleItems();
  if (filter.status === 'people' && rows.length) { renderPeople(rows); return; }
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
        if (busy) return;
        const before = kind();
        filter.status = n.key;
        filter.day = null;
        closePanel();
        if (kind() !== before) { selected = null; renderPanel(); }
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

  const sortable = work ? sort === 'custom' && ['open', 'all'].includes(filter.status) : true;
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
  const rows = current();
  const table = kind();
  const ids = [...rows].sort((a, b) => a.position - b.position).map((i) => i.id);
  const old = ids.join();
  ids.splice(ids.indexOf(id), 1);
  ids.splice(beforeId ? ids.indexOf(beforeId) : ids.indexOf(afterId) + 1, 0, id);
  if (ids.join() !== old) {
    ids.forEach((x, n) => { rows.find((i) => i.id === x).position = n; });
    const from = mode;
    orderQueue = orderQueue.then(() => call('PUT', '/api/order', { table, ids })).catch(async (e) => {
      toast(`順序沒有存成功：${e.message}`, true);
      const saved = await call('GET', table === 'items' ? `/api/items?mode=${from}` : `/api/${table}`).catch(() => null);
      if (!saved || mode !== from || $('#app').hidden) return;
      if (table === 'items') items = saved;
      else lists[table] = saved;
      renderBoard();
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
  revealed = null;
  if (kind() !== 'items') { renderRecordPanel(); return; }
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
      field('contact', '向誰確認', h('input', { maxLength: 100, autocomplete: 'off', list: 'contact-names' })),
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
  if (busy || kind() !== 'items') return;
  const ok = list.filter((f) => /^image\/(png|jpeg|webp|gif|avif)$/.test(f.type) && f.size <= MAX_IMAGE);
  if (ok.length < list.length) toast('有檔案沒加入：只支援 15 MB 以內的 PNG、JPG、WebP、GIF、AVIF', true);
  if (!ok.length) return;
  getDraft().files.push(...ok.map((file) => ({ file, url: URL.createObjectURL(file) })));
  renderPics();
}
document.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  if ($('#app').hidden || !files.length || kind() !== 'items') return;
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
    deletedToast('items', item.id);
  } catch (e) { toast(e.message, true); }
}

/* ---------- 回收桶 ---------- */
const deletedToast = (table, id) => toast('已移到回收桶', false, { label: '復原', run: () => restore(table, id) });
async function restore(table, id) {
  try {
    await call('POST', `/api/trash/${table}/${id}/restore`);
    await refreshTrash(true);
    toast('已復原');
  } catch (e) { toast(e.message, true); }
}
async function refreshTrash(alsoData = false) {
  const from = mode;
  if (alsoData) await fetchData(from);
  if (filter.status === 'trash') trash = await call('GET', `/api/trash?mode=${from}`);
  if (!$('#app').hidden) renderBoard();
}
const TABLE_NAMES = { games: '遊戲帳號', tasks: '任務', events: '活動' };
function renderTrash() {
  const q = filter.q.trim().toLowerCase();
  const act = (path) => async () => {
    try { await call('DELETE', path); await refreshTrash(); toast('已永久刪除'); } catch (e) { toast(e.message, true); }
  };
  const rows = trash.filter((r) => !q || r.title.toLowerCase().includes(q)).map((r) => {
    const days = Math.max(1, Math.ceil((r.expires - Date.now()) / 864e5));
    const type = TABLE_NAMES[r.table] ?? (mode === 'work' ? '待確認事項' : '筆記');
    return h('li', { className: 'row bin' },
      h('div', { className: 'text' }, h('b', {}, r.title),
        h('span', { className: 'preview' }, [type, r.images > 0 && `${r.images} 張圖片`, `${days} 天後永久刪除`].filter(Boolean).join('　'))),
      h('div', { className: 'bin-acts' },
        h('button', { className: 'chip', onclick: () => restore(r.table, r.id) }, '復原'),
        armed(h('button', { className: 'chip' }, '永久刪除'), '確定刪除', act(`/api/trash/${r.table}/${r.id}`))));
  });
  if (!rows.length) rows.push(h('li', { className: 'empty' }, q ? '沒有符合條件的資料。' : '回收桶是空的。'));
  else if (!q) {
    rows.push(h('li', { className: 'bin-all' }, armed(h('button', { className: 'danger' }, '清空回收桶'), '再按一次，全部永久刪除', async () => {
      try { await call('POST', '/api/trash/empty', { mode }); await refreshTrash(); toast('回收桶已清空'); } catch (e) { toast(e.message, true); }
    })));
  }
  $('#list').replaceChildren(...rows);
}

/* ---------- 依對象整理 ---------- */
function renderPeople(rows) {
  const groups = new Map();
  for (const i of rows) groups.set(i.contact, [...(groups.get(i.contact) ?? []), i]);
  const names = [...groups.keys()].sort((a, b) => !a - !b || groups.get(b).length - groups.get(a).length || a.localeCompare(b, 'zh-Hant'));
  $('#list').replaceChildren(...names.flatMap((name) => [
    h('li', { className: 'group' },
      h('h2', {}, name || '還沒指定對象'), h('span', {}, `${groups.get(name).length} 件`),
      h('button', { className: 'chip', onclick: () => openMessage(name, groups.get(name)) }, '複製成訊息')),
    ...groups.get(name).map(renderRow),
  ]));
}
const messageForm = $('#message form');
let messageItems = [];
let messageName = '';
function writeMessage() {
  const lines = messageItems.map((i, n) => {
    const due = i.due ? `（${Number(i.due.slice(5, 7))}/${Number(i.due.slice(8))} 前）` : '';
    const body = messageForm.details.checked && i.body ? `\n   ${i.body.replaceAll('\n', '\n   ')}` : '';
    return `${n + 1}. ${i.title}${due}${body}`;
  });
  messageForm.text.value = `${messageName}您好，想跟您確認以下事項：\n\n${lines.join('\n')}\n\n再麻煩您回覆，謝謝！`;
}
function openMessage(name, rows) {
  messageName = name;
  messageItems = rows;
  messageForm.details.checked = false; // 說明可能是寫給自己看的，預設不附上
  writeMessage();
  const pics = rows.reduce((n, i) => n + i.images.length, 0);
  $('#message-pics').textContent = pics ? `這些事項有 ${pics} 張圖片，不會一起複製，需要另外傳送。` : '';
  $('#message').showModal();
}
messageForm.details.addEventListener('change', writeMessage);
messageForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await copy(messageForm.text.value, '訊息')) $('#message').close();
});

/* ---------- 活動倒數 ---------- */
function eventState(e) {
  const now = Date.now();
  const start = e.starts ? +new Date(e.starts) : 0;
  const end = +new Date(e.ends);
  if (end <= now) return { key: 'ended', text: '已結束' };
  if (start > now) return { key: 'soon', text: '未開始' };
  const minutes = Math.ceil((end - now) / 60_000);
  if (minutes < 60) return { key: 'last', text: `${minutes} 分` };
  if (minutes < 24 * 60) return { key: 'last', text: `${Math.floor(minutes / 60)} 小時` };
  const days = Math.floor(minutes / 1440);
  return { key: days < 3 ? 'near' : 'open', text: `${days} 天` };
}
const clock = (t) => `${Number(t.slice(5, 7))}/${Number(t.slice(8, 10))} ${t.slice(11)}`;
function renderEvent(e) {
  const state = eventState(e);
  const plate = { last: ' late', near: ' now', soon: ' none' }[state.key] ?? '';
  const when = state.key === 'soon' ? `${clock(e.starts)} 開始，${clock(e.ends)} 結束` : `${clock(e.ends)} 結束`;
  return h('li', { className: `row${state.key === 'ended' ? ' done' : ''}${selected === e.id ? ' selected' : ''}` },
    h('button', { className: 'open', onclick: () => select(e.id) },
      h('span', { className: `plate${plate}` }, state.text),
      h('span', { className: 'text' }, h('b', {}, e.title),
        h('span', { className: 'preview' }, [e.game, e.type, drafts.has(`events-${e.id}`) && '尚未儲存'].filter(Boolean).join('　')),
        h('span', { className: 'meta' }, when))));
}
setInterval(() => {
  if (!$('#app').hidden && kind() === 'events' && !$('#list').contains(document.activeElement)) renderBoard();
}, 60_000);

/* ---------- 遊戲帳號與每日任務 ---------- */
// 每日 04:00、每週一 04:00 重置
function periodStart(repeat) {
  const d = new Date();
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  if (repeat === 'weekly') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.setHours(4, 0, 0, 0);
}
const taskDone = (t) => t.done_at >= periodStart(t.repeat);
let shownPeriod = periodStart('daily');
function refreshPeriod() {
  if (shownPeriod === periodStart('daily')) return;
  shownPeriod = periodStart('daily');
  if (!$('#app').hidden && kind() === 'tasks') renderBoard();
}
setInterval(refreshPeriod, 60_000);
document.addEventListener('visibilitychange', refreshPeriod);

const PAGES = {
  games: { heading: '新增遊戲帳號', edit: '帳號內容', add: '新增帳號', name: (r) => r.game,
    empty: '還沒有遊戲帳號，從「新增遊戲帳號」加入第一組。', search: ['game', 'server', 'nickname', 'uid', 'login'] },
  tasks: { heading: '新增任務', edit: '任務內容', add: '新增任務', name: (r) => r.title,
    empty: '還沒有任務，把每天要做的事加進來，時間到會自動重置。', search: ['title', 'game'] },
  events: { heading: '新增活動', edit: '活動內容', add: '新增活動', name: (r) => r.title,
    empty: '還沒有活動，加入結束時間後就會開始倒數。', search: ['title', 'game', 'type'] },
};

function gripFor(row, name) {
  return h('button', { className: 'grip', title: '拖曳排序', 'aria-label': `移動「${name}」，可用上下方向鍵`,
    onpointerdown: startDrag, onkeydown: (e) => moveByKey(e, row) }, icon('grip'));
}
function renderRecords() {
  const table = kind();
  const page = PAGES[table];
  const q = filter.q.trim().toLowerCase();
  const done = (r) => table === 'tasks' && taskDone(r);
  const rows = lists[table]
    .filter((r) => !q || page.search.some((k) => r[k].toLowerCase().includes(q)))
    .filter((r) => table !== 'events' || !filter.day || (r.ends.startsWith(filter.day) && eventState(r).key !== 'ended'))
    .sort(table === 'events'
      ? (a, b) => (eventState(a).key === 'ended') - (eventState(b).key === 'ended') || a.ends.localeCompare(b.ends)
      : (a, b) => done(a) - done(b) || a.position - b.position);
  $('#list').replaceChildren(...(rows.length ? rows.map({ games: renderGame, tasks: renderTask, events: renderEvent }[table])
    : [h('li', { className: 'empty' }, q || filter.day ? '沒有符合條件的資料。' : page.empty)]));
}

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`已複製${what}`);
    return true;
  } catch {
    toast('瀏覽器不允許複製，請選取文字手動複製', true);
    return false;
  }
}
function renderGame(g) {
  const chip = (label, value, onclick) => h('button', { className: 'chip', title: `複製${label}`, 'aria-label': `複製${label}`, onclick }, h('i', {}, label), value);
  const sub = [g.server, g.nickname, drafts.has(`games-${g.id}`) && '尚未儲存'].filter(Boolean).join('　');
  return h('li', { className: `row${selected === g.id ? ' selected' : ''}`, 'data-id': g.id },
    gripFor(g, g.game),
    h('div', { className: 'game' },
      h('button', { className: 'open', onclick: () => select(g.id) }, h('span', { className: 'text' }, h('b', {}, g.game), sub && h('span', { className: 'preview' }, sub))),
      h('div', { className: 'chips' },
        g.login && chip('帳號', g.login, () => copy(g.login, '帳號')),
        g.uid && chip('UID', g.uid, () => copy(g.uid, ' UID')),
        g.secret && chip('密碼', '••••••', async () => {
          try {
            const s = await withVault(() => call('GET', `/api/games/${g.id}/secret`));
            if (s?.password) await copy(s.password, '密碼');
            else if (s) toast('這組帳號只有加密備註，沒有密碼');
          } catch (e) { toast(e.message, true); }
        }))));
}
function renderTask(t) {
  const done = taskDone(t);
  return h('li', { className: `row${done ? ' done' : ''}${selected === t.id ? ' selected' : ''}`, 'data-id': t.id },
    done ? h('span', { className: 'grip' }) : gripFor(t, t.title),
    h('button', { className: 'check', 'aria-pressed': String(done), 'aria-label': done ? `將「${t.title}」改回未完成` : `完成「${t.title}」`,
      onclick: async () => {
        try {
          putRecord('tasks', await call('PATCH', `/api/tasks/${t.id}`, { done: !done }));
          renderBoard();
        } catch (e) { toast(e.message, true); }
      } }, icon('check')),
    h('button', { className: 'open', onclick: () => select(t.id) },
      h('span', { className: `plate${t.repeat === 'weekly' ? '' : ' none'}` }, t.repeat === 'weekly' ? '每週' : '每日'),
      h('span', { className: 'text' }, h('b', {}, t.title), t.game && h('span', { className: 'preview' }, t.game))));
}
function putRecord(table, row) {
  const i = lists[table].findIndex((r) => r.id === row.id);
  if (i < 0) lists[table].push(row);
  else lists[table][i] = row;
}

// 需要解鎖時先問密碼，成功後重做一次；取消則回傳 null
async function withVault(work) {
  try { return await work(); } catch (e) { if (e.status !== 423) throw e; }
  return (await askUnlock()) ? work() : null;
}
function askUnlock() {
  const dialog = $('#unlock');
  const f = $('form', dialog);
  const error = $('.error', dialog);
  f.reset();
  error.textContent = '';
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    f.onsubmit = async (e) => {
      e.preventDefault();
      const button = $('.primary', f);
      if (button.disabled) return;
      button.disabled = true;
      try {
        await call('POST', '/api/vault/unlock', { password: f.password.value });
        resolve(true); // 不等 close 事件，背景分頁會延後觸發
        dialog.close('ok');
      } catch (err) {
        error.textContent = err.message;
        f.password.select();
      } finally { button.disabled = false; }
    };
    dialog.onclose = () => { f.reset(); resolve(dialog.returnValue === 'ok'); };
  });
}

function renderRecordPanel() {
  const table = kind();
  const page = PAGES[table];
  const rec = lists[table].find((r) => r.id === selected);
  const key = draftKey();
  const names = [...new Set([...lists.games, ...lists.tasks, ...lists.events].map((r) => r.game).filter(Boolean))];
  $('#game-names').replaceChildren(...names.map((n) => h('option', { value: n })));
  const draft = () => {
    if (!drafts.has(key)) drafts.set(key, {});
    return drafts.get(key);
  };
  const field = (name, label, el, fallback = '') => {
    el.name = name;
    el.value = drafts.get(key)?.[name] ?? rec?.[name] ?? fallback;
    el.addEventListener('input', () => { draft()[name] = el.value; });
    return h('label', { className: 'field' }, h('span', {}, label), el);
  };
  const text = (max, extra = {}) => h('input', { maxLength: max, autocomplete: 'off', ...extra });
  const body = table === 'games' ? [
    field('game', '遊戲', text(100, { required: true, list: 'game-names' })),
    h('div', { className: 'pair' }, field('server', '伺服器', text(100)), field('nickname', '角色名稱', text(100))),
    field('uid', 'UID', text(100)),
    field('login', '登入帳號', text(200, { placeholder: 'Email、手機，或用哪個平台登入', spellcheck: false })),
    secretBox(rec, draft, key),
  ] : table === 'events' ? [
    field('title', '活動', text(200, { required: true, placeholder: '例如：限定卡池' })),
    h('div', { className: 'pair' },
      field('game', '遊戲（可不填）', text(100, { list: 'game-names' })),
      field('type', '類型', h('select', {}, ...['活動', '卡池', '其他'].map((t) => h('option', { value: t }, t))), '活動')),
    field('starts', '開始時間（可不填）', h('input', { type: 'datetime-local', max: '9999-12-31T23:59' })),
    field('ends', '結束時間', h('input', { type: 'datetime-local', max: '9999-12-31T23:59', required: true })),
  ] : [
    field('title', '任務', text(200, { required: true, placeholder: '例如：清體力' })),
    h('div', { className: 'pair' },
      field('game', '遊戲（可不填）', text(100, { list: 'game-names' })),
      field('repeat', '重複', h('select', {}, h('option', { value: 'daily' }, '每日'), h('option', { value: 'weekly' }, '每週')), 'daily')),
    h('p', { className: 'hint' }, '每日任務在凌晨 4 點重置，每週任務在週一凌晨 4 點重置。'),
  ];
  const formEl = h('form', { autocomplete: 'off', onsubmit: (e) => { e.preventDefault(); saveRecord(formEl, table, rec, key); } },
    ...body,
    h('div', { className: 'actions' },
      h('button', { className: 'primary', id: 'save' }, h('span', {}, rec ? '儲存' : page.add), icon(rec ? 'check' : 'plus')),
      rec && armed(h('button', { type: 'button', className: 'danger' }, '刪除'), '再按一次刪除', async () => {
        if (busy) return;
        try {
          await call('DELETE', `/api/${table}/${rec.id}`);
          lists[table] = lists[table].filter((r) => r.id !== rec.id);
          drafts.delete(key);
          selected = null;
          closePanel();
          renderBoard();
          renderPanel();
          deletedToast(table, rec.id);
        } catch (e) { toast(e.message, true); }
      })));
  $('#panel').replaceChildren(
    h('header', { className: 'panel-head' },
      h('h2', {}, rec ? page.edit : page.heading),
      rec && h('button', { className: 'to-new', onclick: () => select(null) }, page.heading),
      h('button', { className: 'close', 'aria-label': '關閉', onclick: closePanel }, icon('x'))),
    formEl);
  $('#panel').scrollTop = 0;
}

function secretBox(rec, draft, key) {
  const box = h('div', { className: 'secret' });
  const show = () => {
    const values = drafts.get(key)?.secret ?? revealed ?? { password: '', note: '' };
    const change = () => { draft().secret = { password: password.value, note: note.value }; };
    const password = h('input', { type: 'password', maxLength: 500, autocomplete: 'new-password', spellcheck: false, value: values.password, oninput: change });
    const note = h('textarea', { rows: 3, maxLength: 5000, value: values.note, placeholder: '備援碼、密保問題等', spellcheck: false, oninput: change });
    const eye = h('button', { type: 'button', onclick: () => {
      password.type = password.type === 'password' ? 'text' : 'password';
      eye.textContent = password.type === 'password' ? '顯示' : '隱藏';
    } }, '顯示');
    box.replaceChildren(
      h('label', { className: 'field' }, h('span', {}, '密碼（加密儲存）'), password),
      h('div', { className: 'mini' }, eye,
        h('button', { type: 'button', onclick: () => copy(password.value, '密碼') }, '複製'),
        h('button', { type: 'button', onclick: () => {
          if (password.value) { toast('要產生新密碼，請先清空密碼欄', true); return; }
          password.value = randomPassword();
          change();
          if (password.type === 'password') eye.click();
        } }, '產生密碼')),
      h('label', { className: 'field' }, h('span', {}, '加密備註'), note));
  };
  if (!rec?.secret || drafts.get(key)?.secret) show();
  else {
    box.append(h('button', { type: 'button', className: 'locked', onclick: async () => {
      try {
        const s = await withVault(() => call('GET', `/api/games/${rec.id}/secret`));
        if (!s || !box.isConnected) return;
        revealed = s;
        show();
        // 畫面上的密碼也在 10 分鐘後收起來
        setTimeout(() => { if (revealed === s && !drafts.get(key)?.secret) renderPanel(); }, 10 * 60 * 1000);
      } catch (e) { toast(e.message, true); }
    } }, icon('private'), h('b', {}, '查看密碼與加密備註'), h('span', {}, '需要先用登入密碼解鎖')));
  }
  return box;
}
function randomPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#%*-_+';
  let out = '';
  while (out.length < 18) {
    const [n] = crypto.getRandomValues(new Uint8Array(1));
    if (n < 256 - (256 % chars.length)) out += chars[n % chars.length];
  }
  return out;
}

async function saveRecord(formEl, table, rec, key) {
  if (busy) return;
  busy = true;
  formEl.inert = true;
  const data = { ...drafts.get(key) };
  if (!rec && data.secret && !data.secret.password && !data.secret.note) delete data.secret;
  try {
    const saved = await withVault(() => (rec ? call('PATCH', `/api/${table}/${rec.id}`, data) : call('POST', `/api/${table}`, data)));
    if (!saved) { toast('沒有解鎖，內容尚未儲存', true); return; }
    if ($('#app').hidden) return;
    putRecord(table, saved);
    drafts.delete(key);
    if (!rec) closePanel();
    renderBoard();
    renderPanel();
    toast(rec ? '已儲存' : '已新增');
  } catch (e) {
    toast(e.message, true);
  } finally {
    busy = false;
    formEl.inert = false;
  }
}

/* ---------- 設定 ---------- */
$('#open-trash').addEventListener('click', async () => {
  if (busy) return;
  try {
    const loaded = await call('GET', `/api/trash?mode=${mode}`);
    trash = loaded;
    filter = { status: 'trash', day: null, q: '' };
    $('#search').value = '';
    selected = null;
    $('#settings').close();
    closePanel();
    renderPanel();
    renderBoard();
  } catch (e) { toast(e.message, true); }
});
const autoForm = $('#auto-form');
function showAuto(a) {
  autoForm.enabled.checked = a.enabled;
  autoForm.folder.value = a.folder;
  autoForm.keep.value = a.keep;
  $('#auto-status').textContent = [
    '儲存後會立刻備份一次，之後網站開著時每天備份一次。遊戲密碼以外的內容沒有加密。',
    a.last ? `上次成功：${new Date(a.last).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })}` : '還沒有備份過。',
  ].join('');
  $('.error', autoForm).textContent = a.error ? `上次備份失敗：${a.error}` : '';
}
autoForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const button = $('button', autoForm);
  button.disabled = true;
  $('.error', autoForm).textContent = '';
  try {
    const saved = await call('PUT', '/api/auto-backup', { enabled: autoForm.enabled.checked, folder: autoForm.folder.value, keep: Number(autoForm.keep.value) });
    showAuto(saved);
    if (!saved.error) toast(saved.enabled ? '已備份，之後每天自動執行' : '自動備份已關閉');
  } catch (err) { $('.error', autoForm).textContent = err.message; } finally { button.disabled = false; }
});
const passwordForm = $('#password-form');
$('#open-settings').addEventListener('click', () => {
  passwordForm.reset();
  $('.error', passwordForm).textContent = '';
  call('GET', '/api/auto-backup').then(showAuto).catch((e) => { $('.error', autoForm).textContent = e.message; });
  $('#settings').showModal();
});
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
passwordForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const error = $('.error', passwordForm);
  const button = $('button', passwordForm);
  error.textContent = '';
  if (passwordForm.next.value !== passwordForm.again.value) { error.textContent = '兩次輸入的新密碼不一樣'; return; }
  button.disabled = true;
  try {
    await call('POST', '/api/password', { current: passwordForm.current.value, next: passwordForm.next.value });
    passwordForm.reset();
    $('#settings').close();
    toast('密碼已修改，其他裝置需要重新登入');
  } catch (err) { error.textContent = err.message; } finally { button.disabled = false; }
});
$('#settings-logout').addEventListener('click', () => $('#logout').click());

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
$('#rail-new').addEventListener('click', () => { select(null); $('#panel input')?.focus(); });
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
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closePanel(); });

/* ---------- 啟動 ---------- */
setMode(mode);
try {
  const state = await call('GET', '/api/state');
  if (state.loggedIn) await enter();
  else showLogin(state.needsSetup);
} catch (e) {
  showLogin(false, e.message);
}
