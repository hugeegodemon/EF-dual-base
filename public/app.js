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
    { key: 'home', name: '總覽', icon: 'home', title: '工作總覽', label: '件今天要處理' },
    { key: 'open', name: '待確認', icon: 'work', title: '待確認事項', label: '件待確認' },
    { key: 'people', name: '對象', icon: 'people', title: '依對象整理', label: '位對象' },
    { key: 'done', name: '已確認', icon: 'check', title: '已確認事項', label: '件已確認' },
    { key: 'all', name: '全部', icon: 'list', title: '全部事項', label: '件事項' },
  ],
  private: [
    { key: 'home', name: '總覽', icon: 'home', title: '私人總覽', label: '件今天要留意' },
    { key: 'all', name: '筆記', icon: 'note', title: '私人筆記', label: '則筆記' },
    { key: 'album', name: '相簿', icon: 'image', title: '相簿', label: '張圖片' },
    { key: 'games', name: '遊戲', icon: 'game', title: '遊戲帳號', label: '組帳號' },
    { key: 'tasks', name: '每日', icon: 'daily', title: '每日任務', label: '項未完成' },
    { key: 'events', name: '活動', icon: 'event', title: '活動倒數', label: '項倒數中' },
    { key: 'stocks', name: '股票', icon: 'stock', title: '股票', label: '檔自選股' },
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
const lists = { games: [], tasks: [], events: [], stocks: [] };
let stockInfo = { rate: null, hasKey: false, problems: [] };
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
  lists.stocks = [];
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
  pollStocks();
  checkReminders();
}
async function fetchData(next) {
  const [loaded, games, tasks, events, stocks] = await Promise.all([
    call('GET', `/api/items?mode=${next}`),
    ...(next === 'private' ? ['games', 'tasks', 'events', 'stocks'].map((t) => call('GET', `/api/${t}`)) : []),
  ]);
  items = loaded;
  Object.assign(lists, { games: games ?? [], tasks: tasks ?? [], events: events ?? [] });
  takeStocks(stocks ?? { rows: [] });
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
  const total = { home: homeCount(), open: open.length, done: items.length - open.length, all: items.length, album: items.reduce((n, i) => n + i.images.length, 0),
    games: lists.games.length, tasks: lists.tasks.filter((t) => !taskDone(t)).length,
    events: lists.events.filter((e) => eventState(e).key !== 'ended').length, trash: trash.length, stocks: lists.stocks.length,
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
  if (kind() !== 'items') { $('.tools').hidden = false; renderRecords(); return; }
  $('.tools').hidden = filter.status === 'home';
  if (filter.status === 'home') { renderHome(); return; }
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
        pollStocks();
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
  const wait = !item.done && followState(item);
  const preview = item.done && item.answer ? `結果：${item.answer}` : item.body;

  const sortable = work ? sort === 'custom' && ['open', 'all'].includes(filter.status) : filter.status === 'all';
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
        (meta || wait) && h('span', { className: 'meta' }, wait && h('span', { className: `wait${wait.long ? ' long' : ''}` }, wait.text), meta))),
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
      else if (table === 'stocks') takeStocks(saved);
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
  if (kind() === 'stocks') { renderStockPanel(); return; }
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
    ...(work && item ? [followBox(item)] : []),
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
        // 在總覽新增就留在總覽，其他頁面回到清單才看得到新項目
        if (filter.status !== 'home') filter = { ...newFilter(mode), status: mode === 'work' ? 'open' : 'all' };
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
const TABLE_NAMES = { games: '遊戲帳號', tasks: '任務', events: '活動', stocks: '股票' };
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
  messageForm.record.checked = true;
  $('#message').showModal();
}
messageForm.details.addEventListener('change', writeMessage);
messageForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!await copy(messageForm.text.value, '訊息')) return;
  $('#message').close();
  if (messageForm.record.checked) await recordFollowup(messageItems.map((i) => i.id), 'ask', today(), '', '已複製訊息，並記為已詢問');
});

/* ---------- 追問紀錄 ---------- */
const WAIT_DAYS = 3; // 距離上次詢問超過幾天沒回覆就標示
const dayDiff = (a, b) => Math.round((new Date(`${a}T00:00`) - new Date(`${b}T00:00`)) / 864e5);
function followState(item) {
  const all = item.followups ?? [];
  const last = all.at(-1);
  if (!last) return null;
  if (last.kind === 'reply') return { waiting: false, days: 0, long: false, text: `${md(last.date)} 已回覆` };
  const asks = all.slice(all.findLastIndex((f) => f.kind === 'reply') + 1);
  const days = Math.max(0, dayDiff(today(), asks[0].date));
  return { waiting: true, days, long: dayDiff(today(), last.date) >= WAIT_DAYS,
    text: `問過 ${asks.length} 次，${days ? `已等 ${days} 天` : '今天剛問'}` };
}
async function recordFollowup(ids, kindOf, date, note, message) {
  try {
    (await call('POST', '/api/followups', { ids, kind: kindOf, date, note })).forEach(replaceItem);
    if ($('#app').hidden) return;
    renderBoard();
    if (ids.includes(selected) && kind() === 'items') renderPanel();
    toast(message);
  } catch (e) { toast(e.message, true); }
}
function followBox(item) {
  const state = followState(item);
  const date = h('input', { type: 'date', max: today(), value: today(), required: true });
  const note = h('input', { maxLength: 2000, autocomplete: 'off', placeholder: '例如：用 LINE 問、對方說明天回' });
  const add = (kindOf, message) => () => {
    if (!busy && date.reportValidity()) recordFollowup([item.id], kindOf, date.value, note.value, message);
  };
  return h('section', { className: 'follow' },
    h('h3', {}, '追問紀錄'),
    h('p', { className: state?.long ? 'wait long' : '' }, state?.text ?? '還沒問過。'),
    item.followups.length > 0 && h('ul', {}, [...item.followups].reverse().map((f) => h('li', {},
      h('b', {}, `${md(f.date)} ${f.kind === 'ask' ? '詢問' : '回覆'}`), h('span', {}, f.note),
      armed(h('button', { type: 'button' }, '刪除'), '確定刪除', async () => {
        try {
          replaceItem(await call('DELETE', `/api/followups/${f.id}`));
          renderBoard();
          if (selected === item.id) renderPanel();
        } catch (e) { toast(e.message, true); }
      })))),
    h('details', { open: !item.followups.length }, h('summary', {}, '新增一筆'),
      h('div', { className: 'follow-add' },
        labelled('日期', date), labelled('內容（可不填）', note),
        h('div', { className: 'pair' },
          h('button', { type: 'button', className: 'secondary', onclick: add('ask', '已記為詢問') }, '我問了'),
          h('button', { type: 'button', className: 'secondary', onclick: add('reply', '已記為回覆') }, '對方回覆了')))));
}

/* ---------- 總覽 ---------- */
// 跳到某一頁並打開那筆資料
function goTo(status, id = null) {
  filter = { status, day: null, q: '' };
  $('#search').value = '';
  selected = id;
  renderBoard();
  renderPanel();
  $('.board').scrollTop = 0;
  if (id != null) openPanel();
  pollStocks();
}
const endingSoon = () => lists.events.filter((e) => ['last', 'near'].includes(eventState(e).key)).sort((a, b) => a.ends.localeCompare(b.ends));
const undoneTasks = () => lists.tasks.filter((t) => !taskDone(t)).sort((a, b) => a.position - b.position);
function homeCount() {
  return mode === 'work'
    ? items.filter((i) => !i.done && i.due && i.due <= today()).length
    : undoneTasks().length + endingSoon().length;
}
function renderHome() {
  const out = [];
  const section = (title, rows, render, more) => {
    if (!rows.length) return;
    out.push(h('li', { className: 'group' }, h('h2', {}, title), h('span', {}, more?.count ?? ''),
      more && h('button', { className: 'chip', onclick: () => goTo(more.key) }, more.label)), ...rows.map(render));
  };
  if (mode === 'work') {
    const open = items.filter((i) => !i.done);
    const shown = new Set();
    // 同一件事只出現一次，放在最急的那一區
    const pick = (test, order, limit = Infinity) => {
      const rows = open.filter((i) => !shown.has(i.id) && test(i)).sort(order).slice(0, limit);
      rows.forEach((i) => shown.add(i.id));
      return rows;
    };
    const byDue = (a, b) => a.due.localeCompare(b.due);
    const soon = new Date();
    soon.setDate(soon.getDate() + 3);
    section('逾期', pick(isOverdue, byDue), renderRow);
    section('今天到期', pick((i) => i.due === today(), byDue), renderRow);
    section('三天內到期', pick((i) => i.due && i.due <= ymd(soon), byDue), renderRow);
    section('該再追問', pick((i) => followState(i)?.long, (a, b) => followState(b).days - followState(a).days, 5), renderRow, { key: 'people', label: '依對象看' });
    section('放最久還沒問', pick((i) => !i.followups.length, (a, b) => a.created - b.created, 5), renderRow, { key: 'open', label: '看全部' });
    if (!out.length) out.push(h('li', { className: 'empty' }, open.length ? '今天沒有急著要處理的事。' : '還沒有待確認的事項，從「新增待確認」加入第一件。'));
  } else {
    section('每日任務', undoneTasks(), renderTask, { key: 'tasks', label: '看全部' });
    section('快結束的活動', endingSoon(), renderEvent, { key: 'events', label: '看全部' });
    if (lists.stocks.length) {
      const moves = lists.stocks.filter((r) => change(r) != null).sort((a, b) => Math.abs(change(b) / b.prev) - Math.abs(change(a) / a.prev)).slice(0, 3);
      const held = lists.stocks.some((r) => r.shares > 0);
      section('股票單日漲跌較大', moves, stockRow, { key: 'stocks', label: '看全部' });
      if (held) out.push(renderHoldings(lists.stocks));
    }
    section('最近的筆記', [...items].sort((a, b) => b.updated - a.updated).slice(0, 3), renderRow, { key: 'all', label: '看全部' });
    if (!out.length) out.push(h('li', { className: 'empty' }, '還沒有內容。加入筆記、任務、活動或股票後，重點會整理在這裡。'));
  }
  $('#list').replaceChildren(...out);
}

/* ---------- 搜尋全部（只搜目前的環境） ---------- */
const finder = $('#find');
const findInput = $('#find-input');
let findRows = [];
let findAt = 0;
function findEntries() {
  const entry = (type, title, sub, run, text = '') => ({ type, title, sub, run, text: [type, title, sub, text].join(' ').toLowerCase() });
  const create = (status, label) => entry('新增', label, '', () => { goTo(status); openPanel(); $('#panel input')?.focus(); });
  const work = mode === 'work';
  const commands = [
    ...(work ? [create('open', '待確認事項')] : [create('all', '筆記'), create('games', '遊戲帳號'), create('tasks', '每日任務'), create('events', '活動'), create('stocks', '股票')]),
    ...NAV[mode].map((n) => entry('前往', n.title, '', () => goTo(n.key))),
    entry('前往', '回收桶', '', () => $('#open-trash').click()),
    entry('前往', '設定', '提醒、備份、修改密碼', () => $('#open-settings').click()),
    entry('前往', '切換環境', '', () => $('#switch').click()),
  ];
  const data = [
    ...items.map((i) => entry(work ? (i.done ? '已確認' : '待確認') : '筆記', i.title,
      [i.contact, i.due && md(i.due), i.done && i.answer, i.body].filter(Boolean).join('　'),
      () => goTo(work ? (i.done ? 'done' : 'open') : 'all', i.id), [i.answer, ...i.followups.map((f) => f.note)].join(' '))),
    ...lists.games.map((g) => entry('遊戲帳號', g.game, [g.server, g.nickname, g.uid, g.login].filter(Boolean).join('　'), () => goTo('games', g.id))),
    ...lists.tasks.map((t) => entry('任務', t.title, t.game, () => goTo('tasks', t.id))),
    ...lists.events.map((e) => entry('活動', e.title, [e.game, e.type, eventState(e).text].filter(Boolean).join('　'), () => goTo('events', e.id))),
    ...lists.stocks.map((r) => entry('股票', r.name, r.symbol, () => goTo('stocks', r.id))),
  ];
  return { commands, data };
}
function renderFind() {
  const terms = findInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const { commands, data } = findEntries();
  const hit = (e) => terms.every((t) => e.text.includes(t));
  // 標題符合的排前面
  const score = (e) => (terms.every((t) => e.title.toLowerCase().includes(t)) ? 0 : 1);
  findRows = terms.length ? [...data.filter(hit).sort((a, b) => score(a) - score(b)).slice(0, 40), ...commands.filter(hit)] : commands;
  findAt = 0;
  $('#find-list').replaceChildren(...(findRows.length ? findRows.map((e, i) => h('li', {
    id: `find-${i}`, role: 'option', onclick: () => runFind(i), onpointermove: () => { if (findAt !== i) markFind(i); },
  }, h('i', {}, e.type), h('b', {}, e.title), e.sub && h('span', {}, e.sub))) : [h('li', { className: 'none' }, '找不到符合的內容。')]));
  markFind(0);
}
function markFind(i) {
  findAt = i;
  [...$('#find-list').children].forEach((li, n) => { if (li.role === 'option') li.setAttribute('aria-selected', String(n === i)); });
  if (findRows.length) findInput.setAttribute('aria-activedescendant', `find-${i}`);
  else findInput.removeAttribute('aria-activedescendant');
}
function runFind(i) {
  const row = findRows[i];
  if (!row) return;
  finder.close();
  row.run();
}
function openFind() {
  if (busy || $('#app').hidden || document.querySelector('dialog[open]')) return;
  findInput.value = '';
  findInput.placeholder = mode === 'work' ? '搜尋工作環境，或輸入「新增」' : '搜尋私人環境，或輸入「新增」';
  renderFind();
  finder.showModal();
  findInput.focus();
}
findInput.addEventListener('input', renderFind);
findInput.addEventListener('keydown', (e) => {
  if (e.isComposing) return; // 注音、拼音選字時的 Enter 不算
  if (e.key === 'Enter') { e.preventDefault(); runFind(findAt); }
  if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !findRows.length) return;
  e.preventDefault();
  markFind((findAt + (e.key === 'ArrowDown' ? 1 : -1) + findRows.length) % findRows.length);
  $(`#find-${findAt}`).scrollIntoView({ block: 'nearest' });
});
finder.addEventListener('click', (e) => { if (e.target === finder) finder.close(); });
$('#open-find').addEventListener('click', openFind);
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && !$('#app').hidden) {
    e.preventDefault();
    openFind();
  }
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
    h('button', { className: 'open', onclick: () => (filter.status === 'home' ? goTo('events', e.id) : select(e.id)) },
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
  if (!$('#app').hidden && ['tasks', 'home'].includes(filter.status)) renderBoard();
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
  if (kind() === 'stocks') { renderStocks(); return; }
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
  const home = filter.status === 'home';
  return h('li', { className: `row${done ? ' done' : ''}${selected === t.id ? ' selected' : ''}`, 'data-id': t.id },
    !home && (done ? h('span', { className: 'grip' }) : gripFor(t, t.title)),
    h('button', { className: 'check', 'aria-pressed': String(done), 'aria-label': done ? `將「${t.title}」改回未完成` : `完成「${t.title}」`,
      onclick: async () => {
        try {
          putRecord('tasks', await call('PATCH', `/api/tasks/${t.id}`, { done: !done }));
          renderBoard();
        } catch (e) { toast(e.message, true); }
      } }, icon('check')),
    h('button', { className: 'open', onclick: () => (home ? goTo('tasks', t.id) : select(t.id)) },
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

/* ---------- 股票 ---------- */
function takeStocks({ rows, ...info }) {
  lists.stocks = rows;
  stockInfo = { ...stockInfo, ...info };
}
let polling = false;
async function pollStocks() {
  const ready = () => !$('#app').hidden && ['stocks', 'home'].includes(filter.status);
  if (polling || !ready() || document.hidden || !lists.stocks.length) return;
  polling = true;
  try {
    const fresh = await call('POST', '/api/stocks/refresh');
    if (!ready() || $('.row.dragging')) return;
    // 更新途中可能新增、刪除或排序過，只取報價，不覆蓋清單
    const byId = new Map(fresh.rows.map((r) => [r.id, r]));
    takeStocks({ ...fresh, rows: lists.stocks.map((r) => ({ ...r, ...byId.get(r.id), position: r.position })) });
    renderBoard();
  } catch (e) { if (ready()) toast(e.message, true); } finally { polling = false; }
}
setInterval(pollStocks, 60_000);
document.addEventListener('visibilitychange', pollStocks);

const digits = (n, max) => n.toLocaleString('zh-TW', { minimumFractionDigits: 0, maximumFractionDigits: max });
const priceText = (n) => (n == null ? '－' : n.toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const isUs = (r) => r.market === 'us';
const money = (n, us) => `${n < 0 ? '−' : ''}${us ? `US$${priceText(Math.abs(n))}` : `NT$${digits(Math.abs(n), 0)}`}`;
// 台灣習慣：漲紅跌綠，另外用箭頭表示，不只靠顏色
function delta(value, text) {
  const dir = Math.abs(value) < 1e-9 ? 'flat' : value > 0 ? 'up' : 'down';
  return h('span', { className: `delta ${dir}` }, h('i', { 'aria-label': { up: '漲', down: '跌', flat: '持平' }[dir] }, { up: '▲', down: '▼', flat: '－' }[dir]), text);
}
const percent = (n) => `${priceText(Math.abs(n) * 100)}%`;
const change = (r) => (r.price && r.prev ? r.price - r.prev : null);
const profit = (r) => (r.price ?? 0) * r.shares - r.cost;

function sparkline(points) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 90 30');
  svg.setAttribute('class', 'spark');
  svg.setAttribute('aria-hidden', 'true');
  if (points.length > 1) {
    const lo = Math.min(...points);
    const span = Math.max(...points) - lo || 1;
    s('path', { d: points.map((p, i) => `${i ? 'L' : 'M'}${(2 + (i / (points.length - 1)) * 86).toFixed(1)} ${(27 - ((p - lo) / span) * 24).toFixed(1)}`).join('') }, svg);
  }
  return svg;
}

function stockRow(r) {
  const c = change(r);
  const home = filter.status === 'home';
  return h('li', { className: `row${!home && selected === r.id ? ' selected' : ''}`, 'data-id': r.id },
    !home && gripFor(r, r.name),
    h('button', { className: 'open stock', onclick: () => (home ? goTo('stocks', r.id) : select(r.id)) },
      h('span', { className: 'text' }, h('b', {}, r.name), h('span', { className: 'preview' }, r.symbol)),
      sparkline(r.spark),
      h('span', { className: 'quote' }, h('b', {}, priceText(r.price)), c != null && delta(c, percent(c / r.prev))),
      r.shares > 0 && h('span', { className: 'holding' },
        h('span', {}, `${digits(r.shares, 4)} 股`), h('b', {}, money(r.shares * (r.price ?? 0), isUs(r))),
        delta(profit(r), `${money(Math.abs(profit(r)), isUs(r))}（${percent(profit(r) / r.cost)}）`))));
}
function renderStocks() {
  const q = filter.q.trim().toLowerCase();
  const all = [...lists.stocks].sort((a, b) => a.position - b.position);
  const rows = all.filter((r) => !q || r.symbol.toLowerCase().includes(q) || r.name.toLowerCase().includes(q));
  if (!rows.length) {
    $('#list').replaceChildren(h('li', { className: 'empty' }, q ? '沒有符合條件的股票。' : '還沒有自選股，從「新增股票」加入第一檔。'));
    return;
  }
  $('#list').replaceChildren(
    ...(q ? [] : [renderHoldings(all)]),
    ...rows.map(stockRow),
    h('li', { className: 'sources' },
      ...stockInfo.problems.map((p) => h('p', { className: 'error' }, p)),
      h('p', {}, '報價可能延遲，僅供參考。損益沒有計入股利、賣出時的手續費和交易稅，走勢沒有還原除權息。'),
      h('p', {}, '台股：臺灣證券交易所、櫃買中心。美股：Twelve Data。匯率：',
        h('a', { href: 'https://www.exchangerate-api.com', target: '_blank', rel: 'noreferrer' }, 'Rates By Exchange Rate API'),
        stockInfo.rate ? `，1 美元 = ${digits(stockInfo.rate.rate, 2)} 台幣。` : '。')));
}
function renderHoldings(all) {
  const sum = (rows) => rows.reduce((t, r) => ({
    value: t.value + r.shares * (r.price ?? 0), cost: t.cost + r.cost, realized: t.realized + r.realized, day: t.day + r.shares * (change(r) ?? 0),
  }), { value: 0, cost: 0, realized: 0, day: 0 });
  const touched = all.filter((r) => r.shares > 0 || r.realized !== 0);
  if (!touched.length) return h('li', { className: 'sum-hint' }, '點一檔股票記錄買進，就會在這裡顯示市值和損益。');
  const tw = sum(touched.filter((r) => !isUs(r)));
  const us = sum(touched.filter(isUs));
  const block = (title, t, foreign) => h('div', { className: 'sum' },
    h('h2', {}, title),
    h('b', {}, money(t.value, foreign)),
    h('dl', {},
      h('dt', {}, '未實現'), h('dd', {}, delta(t.value - t.cost, money(Math.abs(t.value - t.cost), foreign) + (t.cost ? `（${percent((t.value - t.cost) / t.cost)}）` : ''))),
      h('dt', {}, '單日'), h('dd', {}, delta(t.day, money(Math.abs(t.day), foreign))),
      t.realized !== 0 && h('dt', {}, '已實現'), t.realized !== 0 && h('dd', {}, delta(t.realized, money(Math.abs(t.realized), foreign)))));
  const blocks = [];
  const hasTw = touched.some((r) => !isUs(r));
  const hasUs = touched.some(isUs);
  if (hasTw) blocks.push(block('台股市值', tw, false));
  if (hasUs) blocks.push(block('美股市值', us, true));
  const rate = stockInfo.rate?.rate;
  if (hasTw && hasUs && rate) {
    blocks.push(h('div', { className: 'sum total' }, h('h2', {}, '合計（換算台幣）'), h('b', {}, money(tw.value + us.value * rate, false)),
      h('p', {}, '美股以目前匯率換算，未計入匯差。')));
  }
  return h('li', { className: 'sums' }, ...blocks);
}

/* 走勢圖：單一線條，滑過或用左右鍵看每天的收盤價 */
function priceChart(prices) {
  const box = h('div', { className: 'chart' });
  const draw = (months) => {
    const from = new Date();
    from.setMonth(from.getMonth() - months);
    const data = prices.filter((p) => p.date >= ymd(from));
    const tabs = h('div', { className: 'ranges', role: 'group', 'aria-label': '期間' }, [1, 3, 6].map((m) =>
      h('button', { type: 'button', 'aria-pressed': String(m === months), onclick: () => draw(m) }, `${m} 個月`)));
    if (data.length < 2) {
      box.replaceChildren(tabs, h('p', { className: 'hint' }, '走勢資料還在補，台股每檔大約需要 20 秒，稍後再打開就會出現。'));
      return;
    }
    const [W, H, L, T, B] = [340, 170, 46, 10, 146];
    const closes = data.map((p) => p.close);
    let lo = Math.min(...closes);
    let hi = Math.max(...closes);
    const step = [1, 2, 2.5, 5, 10].map((k) => k * 10 ** Math.floor(Math.log10((hi - lo || hi * 0.02) / 3))).find((k) => (hi - lo || hi * 0.02) / k <= 4);
    lo = Math.floor(lo / step) * step;
    hi = Math.max(Math.ceil(hi / step) * step, lo + step);
    const x = (i) => L + (i / (data.length - 1)) * (W - L - 8);
    const y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `${data[0].date} 到 ${data.at(-1).date} 收盤價，從 ${priceText(closes[0])} 到 ${priceText(closes.at(-1))}`);
    for (let v = lo; v <= hi + step / 2; v += step) {
      s('line', { x1: L, x2: W - 8, y1: y(v), y2: y(v), class: 'grid' }, svg);
      s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg).textContent = digits(v, 2);
    }
    [0, Math.floor((data.length - 1) / 2), data.length - 1].forEach((i, n) => {
      s('text', { x: x(i), y: H - 6, 'text-anchor': ['start', 'middle', 'end'][n] }, svg).textContent = md(data[i].date);
    });
    s('path', { d: data.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.close).toFixed(1)}`).join(''), class: 'price-line' }, svg);
    const cross = s('line', { y1: T, y2: B, class: 'cross' }, svg);
    const dot = s('circle', { r: 5, class: 'dot' }, svg);
    const read = h('p', { className: 'readout', 'aria-live': 'polite' });
    let at = data.length - 1;
    const point = (i, active = true) => {
      at = Math.max(0, Math.min(data.length - 1, i));
      cross.setAttribute('visibility', active ? 'visible' : 'hidden');
      for (const k of ['x1', 'x2']) cross.setAttribute(k, x(at));
      dot.setAttribute('cx', x(at));
      dot.setAttribute('cy', y(closes[at]));
      const diff = closes[at] - closes[0];
      read.replaceChildren(`${data[at].date.replaceAll('-', '.')}　收盤 `, h('b', {}, priceText(closes[at])), '　期間 ', delta(diff, percent(diff / closes[0])));
    };
    const plot = h('div', { className: 'plot', tabIndex: 0,
      onpointermove: (e) => { const r = svg.getBoundingClientRect(); point(Math.round((((e.clientX - r.left) / r.width) * W - L) / (W - L - 8) * (data.length - 1))); },
      onpointerleave: () => point(data.length - 1, false),
      onblur: () => point(data.length - 1, false),
      onkeydown: (e) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        point(at + (e.key === 'ArrowLeft' ? -1 : 1));
      } }, svg);
    point(at, false);
    const table = h('details', {}, h('summary', {}, '用表格看'), h('table', {}, h('tbody', {}, [...data].reverse().map((p) =>
      h('tr', {}, h('td', {}, p.date), h('td', {}, priceText(p.close)))))));
    box.replaceChildren(tabs, read, plot, table);
  };
  draw(3);
  return box;
}

function stockPanelHead(title, showNew) {
  return h('header', { className: 'panel-head' }, h('h2', {}, title),
    showNew && h('button', { className: 'to-new', onclick: () => select(null) }, '新增股票'),
    h('button', { className: 'close', 'aria-label': '關閉', onclick: closePanel }, icon('x')));
}
// 送出表單的共同流程；成功時執行 done
function submitting(formEl, work) {
  formEl.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    formEl.inert = true;
    try { await work(); } catch (err) { toast(err.message, true); } finally { busy = false; formEl.inert = false; }
  });
  return formEl;
}
const labelled = (label, el) => h('label', { className: 'field' }, h('span', {}, label), el);

function renderStockPanel() {
  const row = lists.stocks.find((r) => r.id === selected);
  if (!row) {
    const symbol = h('input', { maxLength: 10, required: true, autocomplete: 'off', spellcheck: false, placeholder: '例如 2330' });
    const market = h('select', { onchange: () => { symbol.placeholder = market.value === 'us' ? '例如 AAPL' : '例如 2330'; keyBox.hidden = market.value !== 'us'; } },
      h('option', { value: 'tw' }, '台股'), h('option', { value: 'us' }, '美股'));
    const keyBox = usKeyBox();
    keyBox.hidden = true;
    const formEl = submitting(h('form', {}, h('div', { className: 'pair' }, labelled('市場', market), labelled('股票代號', symbol)),
      h('div', { className: 'actions' }, h('button', { className: 'primary' }, h('span', {}, '新增股票'), icon('plus')))), async () => {
      const added = await call('POST', '/api/stocks', { market: market.value, symbol: symbol.value });
      if ($('#app').hidden || kind() !== 'stocks') return;
      putRecord('stocks', added);
      selected = added.id;
      renderBoard();
      renderPanel();
      toast(`已加入 ${added.name}`);
    });
    $('#panel').replaceChildren(stockPanelHead('新增股票'), formEl, keyBox);
    return;
  }
  $('#panel').replaceChildren(stockPanelHead(`${row.name}　${row.symbol}`, true), h('p', { className: 'hint' }, '載入中…'));
  $('#panel').scrollTop = 0;
  call('GET', `/api/stocks/${row.id}`).then((d) => {
    if (selected === row.id && kind() === 'stocks' && !$('#app').hidden) showStock(d);
  }).catch((e) => toast(e.message, true));
}

function usKeyBox() {
  const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: false, maxLength: 80, required: true });
  const formEl = submitting(h('form', {}, labelled('API 金鑰', key), h('button', { className: 'secondary' }, '儲存金鑰')), async () => {
    await call('POST', '/api/stocks/key', { key: key.value.trim() });
    stockInfo.hasKey = true;
    toast('金鑰可以使用，已儲存');
    const fresh = usKeyBox();
    box.replaceWith(fresh);
    pollStocks();
  });
  const box = h('details', { className: 'key-box', open: !stockInfo.hasKey },
    h('summary', {}, stockInfo.hasKey ? '美股金鑰已設定，要更換請點這裡' : '看美股要先設定免費金鑰'),
    h('p', { className: 'hint' }, '到 ', h('a', { href: 'https://twelvedata.com/pricing', target: '_blank', rel: 'noreferrer' }, 'Twelve Data'),
      ' 註冊免費方案，把帳戶裡的 API Key 貼到這裡。免費額度是每分鐘 8 次、每天 800 次。'),
    formEl);
  return box;
}

function showStock(d) {
  const us = isUs(d);
  const c = change(d);
  const reload = (next) => { putRecord('stocks', next); renderBoard(); showStock(next); };
  const side = h('select', {}, h('option', { value: 'buy' }, '買進'), h('option', { value: 'sell' }, '賣出'));
  const date = h('input', { type: 'date', required: true, max: today(), value: today() });
  const shares = h('input', { type: 'number', min: 0, step: 'any', required: true, inputMode: 'decimal' });
  const price = h('input', { type: 'number', min: 0, step: 'any', required: true, inputMode: 'decimal' });
  const fee = h('input', { type: 'number', min: 0, step: 'any', inputMode: 'decimal', placeholder: '0' });
  const tradeForm = submitting(h('form', {},
    h('div', { className: 'pair' }, labelled('類型', side), labelled('日期', date)),
    h('div', { className: 'pair' }, labelled(us ? '股數' : '股數（1 張 = 1000 股）', shares), labelled(us ? '每股價格（美元）' : '每股價格', price)),
    labelled('手續費和稅（可不填）', fee),
    h('button', { className: 'primary' }, h('span', {}, '記錄這筆'), icon('plus'))), async () => {
    reload(await call('POST', `/api/stocks/${d.id}/trades`, { side: side.value, date: date.value, shares: shares.value, price: price.value, fee: fee.value || 0 }));
    toast('已記錄');
  });
  $('#panel').replaceChildren(
    stockPanelHead(`${d.name}　${d.symbol}`, true),
    h('div', { className: 'stock-detail' },
      h('p', { className: 'big-price' }, h('b', {}, priceText(d.price)), c != null && delta(c, `${priceText(Math.abs(c))}（${percent(c / d.prev)}）`),
        h('span', {}, d.time ? `${d.time.replaceAll('-', '.')}${d.time.length > 10 ? '' : ' 收盤或最近成交'}` : '還沒有報價')),
      priceChart(d.prices),
      (d.shares > 0 || d.realized !== 0) && h('dl', { className: 'facts' },
        h('dt', {}, '持有'), h('dd', {}, `${digits(d.shares, 4)} 股`),
        d.shares > 0 && h('dt', {}, '平均成本'), d.shares > 0 && h('dd', {}, priceText(d.cost / d.shares)),
        d.shares > 0 && h('dt', {}, '市值'), d.shares > 0 && h('dd', {}, money(d.shares * (d.price ?? 0), us)),
        d.shares > 0 && h('dt', {}, '未實現損益'), d.shares > 0 && h('dd', {}, delta(profit(d), `${money(Math.abs(profit(d)), us)}（${percent(profit(d) / d.cost)}）`)),
        d.realized !== 0 && h('dt', {}, '已實現損益'), d.realized !== 0 && h('dd', {}, delta(d.realized, money(Math.abs(d.realized), us)))),
      h('h3', {}, '記錄買賣'),
      h('p', { className: 'hint' }, '只是記錄，不會連到券商或下單。'),
      tradeForm,
      d.trades.length > 0 && h('h3', {}, '買賣紀錄'),
      d.trades.length > 0 && h('ul', { className: 'trades' }, d.trades.map((t) => h('li', {},
        h('span', {}, h('b', {}, t.side === 'buy' ? '買進' : '賣出'), `　${t.date.replaceAll('-', '.')}`),
        h('span', {}, `${digits(t.shares, 4)} 股 × ${priceText(t.price)}${t.fee ? `，費用 ${digits(t.fee, 2)}` : ''}`),
        armed(h('button', { type: 'button', className: 'chip' }, '刪除'), '確定刪除', async () => {
          try {
            await call('DELETE', `/api/trades/${t.id}`);
            const next = await call('GET', `/api/stocks/${d.id}`);
            if (selected === d.id && kind() === 'stocks') reload(next);
          } catch (e) { toast(e.message, true); }
        })))),
      armed(h('button', { type: 'button', className: 'danger' }, '從自選股移除'), '再按一次移除', async () => {
        try {
          await call('DELETE', `/api/stocks/${d.id}`);
          lists.stocks = lists.stocks.filter((r) => r.id !== d.id);
          selected = null;
          closePanel();
          renderBoard();
          renderPanel();
          deletedToast('stocks', d.id);
        } catch (e) { toast(e.message, true); }
      })));
}

/* ---------- 桌面提醒 ---------- */
// 通知權限是跟著瀏覽器的，所以設定也存在瀏覽器裡
const readStore = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const remindForm = $('#remind-form');
const canNotify = () => 'Notification' in window && Notification.permission === 'granted';
const remindSettings = () => ({ on: false, time: '09:00', ...readStore('reminders', {}) });

function notify(title, body, tag, onOpen) {
  if (!canNotify()) return false;
  try {
    const n = new Notification(title, { body, tag, icon: '/icon.svg', lang: 'zh-Hant' });
    n.onclick = () => { window.focus(); n.close(); onOpen?.(); };
    return true;
  } catch { return false; } // 有些手機瀏覽器不支援這種通知
}
function dueReminders() {
  if (mode === 'private') {
    return lists.events.filter((e) => eventState(e).key === 'last').map((e) => ({
      key: `event-${e.id}-${e.ends}`, title: `${e.title} 剩 ${eventState(e).text}`,
      body: [e.game, `${clock(e.ends)} 結束`].filter(Boolean).join('　'), open: () => goTo('events', e.id),
    }));
  }
  const now = new Date();
  const { time } = remindSettings();
  if (`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}` < time) return [];
  const open = items.filter((i) => !i.done);
  const late = open.filter(isOverdue);
  const due = open.filter((i) => i.due === today());
  const ask = open.filter((i) => !late.includes(i) && !due.includes(i) && followState(i)?.long);
  const all = [...late, ...due, ...ask];
  if (!all.length) return [];
  return [{
    key: `work-${today()}`,
    title: [late.length && `逾期 ${late.length} 件`, due.length && `今天到期 ${due.length} 件`, ask.length && `該再追問 ${ask.length} 件`].filter(Boolean).join('、'),
    body: all.slice(0, 3).map((i) => i.title).join('\n') + (all.length > 3 ? `\n還有 ${all.length - 3} 件` : ''),
    open: () => goTo('home'),
  }];
}
function checkReminders() {
  if ($('#app').hidden || !remindSettings().on || !canNotify()) return;
  const env = mode;
  // 每次重新讀取：開了好幾個分頁時才不會重複提醒
  const sent = readStore('reminded', {});
  for (const r of dueReminders()) {
    if (sent[r.key]) continue;
    // 點通知時如果已經登出或換了環境，就只把視窗叫到前面
    const shown = notify(r.title, r.body, r.key, () => {
      if ($('#app').hidden || mode !== env) return;
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      r.open();
    });
    if (shown) sent[r.key] = Date.now();
  }
  const keep = Object.entries(sent).filter(([, at]) => Date.now() - at < 60 * 864e5);
  localStorage.setItem('reminded', JSON.stringify(Object.fromEntries(keep)));
}
setInterval(checkReminders, 60_000);

function showRemind() {
  const { on, time } = remindSettings();
  remindForm.on.checked = on && canNotify();
  remindForm.time.value = time;
  $('#remind-test').hidden = !remindForm.on.checked;
  $('#remind-status').textContent = !('Notification' in window) ? '這個瀏覽器不支援桌面通知。'
    : Notification.permission === 'denied' ? '瀏覽器封鎖了這個網站的通知，請從網址列左邊的網站設定改為允許。' : '';
}
remindForm.addEventListener('submit', (e) => e.preventDefault());
remindForm.on.addEventListener('change', async () => {
  const on = remindForm.on.checked;
  if (on && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  localStorage.setItem('reminders', JSON.stringify({ ...remindSettings(), on: on && canNotify() }));
  showRemind();
  if (on && !canNotify() && !$('#remind-status').textContent) $('#remind-status').textContent = '沒有取得通知權限，提醒還沒開啟。';
  checkReminders();
});
remindForm.time.addEventListener('change', () => {
  if (!remindForm.time.value) return;
  localStorage.setItem('reminders', JSON.stringify({ ...remindSettings(), time: remindForm.time.value }));
});
$('#remind-test').addEventListener('click', () => {
  const ok = notify('提醒測試', '看得到這則，就表示提醒可以使用。', 'test');
  $('#remind-status').textContent = ok ? '已送出。如果沒看到，請檢查 Windows 的通知設定和勿擾模式。' : '這個瀏覽器無法送出通知。';
});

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
  showRemind();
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
$('#settings-switch').addEventListener('click', () => { $('#settings').close(); $('#switch').click(); });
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
if (/Mac|iPhone|iPad/.test(navigator.platform)) $('#open-find kbd').textContent = '⌘ K';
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
