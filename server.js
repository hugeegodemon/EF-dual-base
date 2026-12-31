// 零依賴的個人網站伺服器：帳號、項目、圖片。資料都存在 data/ 裡。
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const PORT = Number(arg('port', process.env.PORT || 4173));
const HOST = arg('host', process.env.HOST || '127.0.0.1');
const DATA = path.resolve(ROOT, arg('data', process.env.DATA_DIR || 'data'));
const UPLOADS = path.join(DATA, 'uploads');
const MAX_IMAGE = 15 * 1024 * 1024;
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;

fs.mkdirSync(UPLOADS, { recursive: true });
const db = new DatabaseSync(path.join(DATA, 'site.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS account (
    id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mode TEXT NOT NULL CHECK (mode IN ('work', 'private')),
    title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', contact TEXT NOT NULL DEFAULT '',
    due TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL DEFAULT '',
    done INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS images (
    id TEXT PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    type TEXT NOT NULL, name TEXT NOT NULL, created INTEGER NOT NULL);
`);

// 舊資料庫補上排序欄位，初始順序沿用原本的「依期限」
if (!db.prepare('PRAGMA table_info(items)').all().some((c) => c.name === 'position')) {
  db.exec(`
    BEGIN;
    ALTER TABLE items ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
    UPDATE items SET position = o.n FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY mode ORDER BY done, due = '', due, created DESC) AS n FROM items
    ) AS o WHERE o.id = items.id;
    COMMIT;
  `);
}

if (process.argv.includes('--reset-account')) {
  db.exec('DELETE FROM account; DELETE FROM sessions;');
  console.log('帳號已清除，內容都還在。重新啟動網站後可設定新的帳號密碼。');
  process.exit(0);
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------- 帳號與登入 ---------- */
const scrypt = promisify(crypto.scrypt);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const hashPassword = async (password, salt) => (await scrypt(password, salt, 64)).toString('hex');
const getAccount = () => db.prepare('SELECT * FROM account WHERE id = 1').get();

function tokenOf(req) {
  const m = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
  return m ? sha(m[1]) : null;
}
function isLoggedIn(req) {
  const token = tokenOf(req);
  return !!token && !!db.prepare('SELECT 1 FROM sessions WHERE token = ? AND expires > ?').get(token, Date.now());
}
function startSession(res) {
  const raw = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?)').run(sha(raw), Date.now() + SESSION_MS);
  res.setHeader('Set-Cookie', `sid=${raw}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}`);
}

// 連錯 5 次就鎖 30 秒
let failures = 0;
let lockedUntil = 0;

/* ---------- 工具 ---------- */
async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new HttpError(413, '檔案太大');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, '檔案太大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  try {
    const value = JSON.parse((await readBody(req, 200_000)).toString('utf8'));
    if (value && typeof value === 'object') return value;
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  throw new HttpError(400, '資料格式不正確');
}
function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}
// 看檔案內容判斷格式，不相信副檔名
function sniffImage(b) {
  if (b.length < 12) return null;
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (/^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 4, 12) === 'ftypavif') return 'image/avif';
  return null;
}
const removeFile = (id) => fs.rmSync(path.join(UPLOADS, id), { force: true });

/* ---------- 項目 ---------- */
const LIMITS = { title: 200, body: 20000, contact: 100, answer: 20000 };
function cleanFields(input) {
  const out = {};
  for (const [key, max] of Object.entries(LIMITS)) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') throw new HttpError(400, '資料格式不正確');
    out[key] = input[key].trim();
    if (out[key].length > max) throw new HttpError(400, `文字太長，上限 ${max} 字`);
  }
  if (out.title === '') throw new HttpError(400, '請填寫標題');
  if (input.due !== undefined) {
    if (typeof input.due !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(input.due)) throw new HttpError(400, '日期格式不正確');
    out.due = input.due;
  }
  if (input.done !== undefined) out.done = input.done ? 1 : 0;
  return out;
}
const imagesOf = (id) => db.prepare('SELECT id, name FROM images WHERE item_id = ? ORDER BY created, rowid').all(id);
function getItem(id) {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(id);
  if (!item) throw new HttpError(404, '找不到這個項目');
  return { ...item, done: !!item.done, images: imagesOf(id) };
}

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;

  if (route === 'GET /api/state') {
    const account = getAccount();
    const loggedIn = isLoggedIn(req);
    return send(res, 200, { needsSetup: !account, loggedIn, name: loggedIn ? account?.name : null });
  }
  if (route === 'POST /api/setup') {
    const { name, password } = await readJson(req);
    if (typeof name !== 'string' || !name.trim() || name.length > 50) throw new HttpError(400, '請填寫帳號名稱');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, '密碼至少要 8 個字元');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await hashPassword(password, salt);
    const r = db.prepare('INSERT OR IGNORE INTO account VALUES (1, ?, ?, ?)').run(name.trim(), salt, hash);
    if (!r.changes) throw new HttpError(409, '帳號已經設定過了，請直接登入');
    startSession(res);
    return send(res, 200, { name: name.trim() });
  }
  if (route === 'POST /api/login') {
    if (Date.now() < lockedUntil) throw new HttpError(429, `錯誤次數過多，請 ${Math.ceil((lockedUntil - Date.now()) / 1000)} 秒後再試`);
    const { name, password } = await readJson(req);
    const account = getAccount();
    if (!account) throw new HttpError(409, '尚未設定帳號，請重新整理頁面');
    const given = Buffer.from(await hashPassword(String(password ?? ''), account.salt), 'hex');
    const ok = crypto.timingSafeEqual(given, Buffer.from(account.hash, 'hex')) && String(name ?? '').trim() === account.name;
    if (!ok) {
      if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 30_000; }
      throw new HttpError(401, '帳號或密碼不正確');
    }
    failures = 0;
    startSession(res);
    return send(res, 200, { name: account.name });
  }

  if (!isLoggedIn(req)) throw new HttpError(401, '請先登入');

  if (route === 'POST /api/logout') {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenOf(req));
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(res, 200, {});
  }
  if (route === 'GET /api/items') {
    const rows = db.prepare('SELECT id FROM items WHERE mode = ? ORDER BY created DESC').all(url.searchParams.get('mode') || '');
    return send(res, 200, rows.map((r) => getItem(r.id)));
  }
  if (route === 'POST /api/items') {
    const input = await readJson(req);
    if (!['work', 'private'].includes(input.mode)) throw new HttpError(400, '模式不正確');
    const f = cleanFields({ title: '', ...input });
    const now = Date.now();
    // 新項目排在最上面
    const { top } = db.prepare('SELECT COALESCE(MIN(position), 1) - 1 AS top FROM items WHERE mode = ?').get(input.mode);
    const r = db.prepare('INSERT INTO items (mode, title, body, contact, due, created, updated, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(input.mode, f.title, f.body ?? '', f.contact ?? '', f.due ?? '', now, now, top);
    return send(res, 201, getItem(Number(r.lastInsertRowid)));
  }

  if (route === 'PUT /api/order') {
    const { ids } = await readJson(req);
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new HttpError(400, '資料格式不正確');
    const update = db.prepare('UPDATE items SET position = ? WHERE id = ?');
    db.exec('BEGIN');
    try {
      ids.forEach((id, i) => update.run(i, id));
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    return send(res, 200, {});
  }

  let m = /^\/api\/items\/(\d+)(\/images)?$/.exec(url.pathname);
  if (m) {
    const id = Number(m[1]);
    const item = getItem(id);
    if (m[2] && req.method === 'POST') {
      const data = await readBody(req, MAX_IMAGE);
      const type = sniffImage(data);
      if (!type) throw new HttpError(415, '只支援 PNG、JPG、WebP、GIF、AVIF 圖片');
      let name = '圖片';
      try { name = decodeURIComponent(req.headers['x-file-name'] || '').slice(0, 200) || name; } catch { /* 用預設名稱 */ }
      const imageId = crypto.randomUUID();
      await fs.promises.writeFile(path.join(UPLOADS, imageId), data);
      try {
        db.prepare('INSERT INTO images VALUES (?, ?, ?, ?, ?)').run(imageId, id, type, name, Date.now());
      } catch (e) {
        removeFile(imageId);
        throw e;
      }
      return send(res, 201, getItem(id));
    }
    if (!m[2] && req.method === 'PATCH') {
      const f = cleanFields(await readJson(req));
      const n = { ...item, ...f };
      db.prepare('UPDATE items SET title = ?, body = ?, contact = ?, due = ?, answer = ?, done = ?, updated = ? WHERE id = ?')
        .run(n.title, n.body, n.contact, n.due, n.answer, n.done ? 1 : 0, Date.now(), id);
      return send(res, 200, getItem(id));
    }
    if (!m[2] && req.method === 'DELETE') {
      db.prepare('DELETE FROM items WHERE id = ?').run(id);
      item.images.forEach((i) => removeFile(i.id));
      return send(res, 200, {});
    }
  }
  m = /^\/api\/images\/([\w-]{36})$/.exec(url.pathname);
  if (m) {
    const image = db.prepare('SELECT * FROM images WHERE id = ?').get(m[1]);
    if (!image) throw new HttpError(404, '找不到圖片');
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': image.type, 'Cache-Control': 'private, no-store' });
      return fs.createReadStream(path.join(UPLOADS, image.id)).on('error', () => res.destroy()).pipe(res);
    }
    if (req.method === 'DELETE') {
      db.prepare('DELETE FROM images WHERE id = ?').run(image.id);
      removeFile(image.id);
      return send(res, 200, getItem(image.item_id));
    }
  }
  throw new HttpError(404, '找不到這個位置');
}

/* ---------- 網頁檔案 ---------- */
const STATIC = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
};

http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; img-src 'self' blob:; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/api/')) {
      // 擋掉其他網站發來的寫入請求
      const origin = req.headers.origin;
      if (req.method !== 'GET' && origin && origin.replace(/^https?:\/\//, '') !== req.headers.host) throw new HttpError(403, '來源不允許');
      return await api(req, res, url);
    }
    const file = STATIC[url.pathname];
    if (!file) throw new HttpError(404, '找不到頁面');
    res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-cache' });
    res.end(await fs.promises.readFile(path.join(ROOT, 'public', file[0])));
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    if (res.headersSent) return res.destroy();
    if (e.status === 413) res.setHeader('Connection', 'close');
    send(res, e.status || 500, { error: e instanceof HttpError ? e.message : '伺服器發生錯誤' });
  }
}).listen(PORT, HOST, () => console.log(`網站已啟動： http://localhost:${PORT}`));
