// 零依賴的個人網站伺服器：帳號、項目、圖片。資料都存在 data/ 裡。
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createStocks } from './stocks.js';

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
  CREATE TABLE IF NOT EXISTS vault (
    id INTEGER PRIMARY KEY CHECK (id = 1), salt TEXT NOT NULL, wrapped TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game TEXT NOT NULL, server TEXT NOT NULL DEFAULT '', nickname TEXT NOT NULL DEFAULT '',
    uid TEXT NOT NULL DEFAULT '', login TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '',
    position INTEGER NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, game TEXT NOT NULL DEFAULT '',
    repeat TEXT NOT NULL DEFAULT 'daily' CHECK (repeat IN ('daily', 'weekly')),
    done_at INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL, game TEXT NOT NULL DEFAULT '', type TEXT NOT NULL DEFAULT '活動',
    starts TEXT NOT NULL DEFAULT '', ends TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('ask', 'reply')), date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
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

// deleted 是丟進回收桶的時間，0 代表沒有刪除
for (const table of ['items', 'games', 'tasks', 'events']) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === 'deleted')) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0`);
  }
}

if (process.argv.includes('--reset-account')) {
  // 遊戲密碼是用登入密碼加密的，忘記登入密碼就解不開
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM games WHERE secret != ''").get();
  if (n && !process.argv.includes('--forget-passwords')) {
    console.log(`有 ${n} 組遊戲帳號存了加密的密碼，重設後將永久無法還原，所以這次沒有做任何變更。`);
    console.log('確定要放棄這些密碼，請執行： npm run reset-account -- --forget-passwords');
    process.exit(1);
  }
  db.exec("BEGIN; DELETE FROM account; DELETE FROM sessions; DELETE FROM vault; UPDATE games SET secret = ''; COMMIT;");
  console.log('登入帳號已清除，其他內容都還在。重新啟動網站後可設定新的帳號密碼。');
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

// 連錯 5 次就鎖 30 秒，登入、解鎖和修改密碼共用
let failures = 0;
let lockedUntil = 0;
async function checkPassword(account, password, alsoOk = true) {
  if (Date.now() < lockedUntil) throw new HttpError(429, `錯誤次數過多，請 ${Math.ceil((lockedUntil - Date.now()) / 1000)} 秒後再試`);
  const given = Buffer.from(await hashPassword(String(password ?? ''), account.salt), 'hex');
  const ok = crypto.timingSafeEqual(given, Buffer.from(account.hash, 'hex')) && alsoOk;
  if (ok) failures = 0;
  else if (++failures >= 5) { failures = 0; lockedUntil = Date.now() + 30_000; }
  return ok;
}
function requireNewPassword(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) throw new HttpError(400, '密碼至少要 8 個字元');
}

/* ---------- 遊戲密碼加密 ----------
   資料用一把隨機金鑰加密，那把金鑰再用登入密碼鎖住。
   解鎖後金鑰只留在記憶體，閒置 10 分鐘或重新啟動就會消失。 */
const VAULT_MS = 10 * 60 * 1000;
const unlocked = new Map(); // 登入階段 → { key, expires }
function seal(key, data, label) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(label));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function unseal(key, text, label) {
  const b = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)).setAAD(Buffer.from(label)).setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}
async function openVault(password) {
  let vault = db.prepare('SELECT * FROM vault').get();
  if (!vault) {
    const salt = crypto.randomBytes(16).toString('hex');
    const wrapped = seal(await scrypt(password, salt, 32), crypto.randomBytes(32), 'vault');
    db.prepare('INSERT OR IGNORE INTO vault VALUES (1, ?, ?)').run(salt, wrapped);
    vault = db.prepare('SELECT * FROM vault').get();
  }
  return unseal(await scrypt(password, vault.salt, 32), vault.wrapped, 'vault');
}
function vaultKey(req) {
  const entry = unlocked.get(tokenOf(req));
  if (!entry || entry.expires < Date.now()) throw new HttpError(423, '請先解鎖');
  entry.expires = Date.now() + VAULT_MS;
  return entry.key;
}
setInterval(() => {
  for (const [token, entry] of unlocked) if (entry.expires < Date.now()) unlocked.delete(token);
}, 60_000).unref();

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
function cleanText(input, limits) {
  const out = {};
  for (const [key, max] of Object.entries(limits)) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== 'string') throw new HttpError(400, '資料格式不正確');
    out[key] = input[key].trim();
    if (out[key].length > max) throw new HttpError(400, `文字太長，上限 ${max} 字`);
  }
  return out;
}
function cleanFields(input) {
  const out = cleanText(input, LIMITS);
  if (out.title === '') throw new HttpError(400, '請填寫標題');
  if (input.due !== undefined) {
    if (typeof input.due !== 'string' || !/^(\d{4}-\d{2}-\d{2})?$/.test(input.due)) throw new HttpError(400, '日期格式不正確');
    out.due = input.due;
  }
  if (input.done !== undefined) out.done = input.done ? 1 : 0;
  return out;
}
const imagesOf = (id) => db.prepare('SELECT id, name FROM images WHERE item_id = ? ORDER BY created, rowid').all(id);
const followupsOf = (id) => db.prepare('SELECT id, kind, date, note FROM followups WHERE item_id = ? ORDER BY date, id').all(id);
function getItem(id) {
  const item = db.prepare('SELECT * FROM items WHERE id = ? AND deleted = 0').get(id);
  if (!item) throw new HttpError(404, '找不到這個項目');
  return { ...item, done: !!item.done, images: imagesOf(id), followups: followupsOf(id) };
}

/* ---------- 遊戲帳號與每日任務 ---------- */
const topPosition = (table) => db.prepare(`SELECT COALESCE(MIN(position), 1) - 1 AS top FROM ${table}`).get().top;
function transaction(work) {
  db.exec('BEGIN');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
function findRow(table, id) {
  const row = db.prepare(`SELECT * FROM ${table} WHERE id = ? AND deleted = 0`).get(id);
  if (!row) throw new HttpError(404, '找不到這筆資料');
  return row;
}
// 清單只說「有沒有存密碼」，密碼本身要解鎖後另外取
const publicGame = (row) => ({ ...row, secret: row.secret !== '' });

const RECORDS = {
  games: {
    show: publicGame,
    save(req, input, id) {
      const f = cleanText(input, { game: 100, server: 100, nickname: 100, uid: 100, login: 200 });
      const old = id ? findRow('games', id) : { game: '', server: '', nickname: '', uid: '', login: '', secret: '' };
      const n = { ...old, ...f };
      if (!n.game) throw new HttpError(400, '請填寫遊戲名稱');
      let secret = null;
      if (input.secret !== undefined) {
        const s = input.secret;
        if (typeof s?.password !== 'string' || typeof s?.note !== 'string' || s.password.length > 500 || s.note.length > 5000) throw new HttpError(400, '密碼或加密備註的格式不正確');
        secret = s.password || s.note ? JSON.stringify({ password: s.password, note: s.note }) : '';
      }
      const key = secret ? vaultKey(req) : null;
      return transaction(() => {
        const now = Date.now();
        if (id) {
          db.prepare('UPDATE games SET game = ?, server = ?, nickname = ?, uid = ?, login = ?, updated = ? WHERE id = ?')
            .run(n.game, n.server, n.nickname, n.uid, n.login, now, id);
        } else {
          id = Number(db.prepare('INSERT INTO games (game, server, nickname, uid, login, position, created, updated) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            .run(n.game, n.server, n.nickname, n.uid, n.login, topPosition('games'), now, now).lastInsertRowid);
        }
        if (secret !== null) db.prepare('UPDATE games SET secret = ? WHERE id = ?').run(secret && seal(key, secret, `game:${id}`), id);
        return publicGame(findRow('games', id));
      });
    },
  },
  tasks: {
    show: (row) => row,
    save(req, input, id) {
      const f = cleanText(input, { title: 200, game: 100, repeat: 10 });
      const n = { ...(id ? findRow('tasks', id) : { title: '', game: '', repeat: 'daily', done_at: 0 }), ...f };
      if (!n.title) throw new HttpError(400, '請填寫任務名稱');
      if (!['daily', 'weekly'].includes(n.repeat)) throw new HttpError(400, '重複週期不正確');
      if (input.done !== undefined) n.done_at = input.done ? Date.now() : 0;
      if (id) db.prepare('UPDATE tasks SET title = ?, game = ?, repeat = ?, done_at = ? WHERE id = ?').run(n.title, n.game, n.repeat, n.done_at, id);
      else {
        id = Number(db.prepare('INSERT INTO tasks (title, game, repeat, position, created) VALUES (?, ?, ?, ?, ?)')
          .run(n.title, n.game, n.repeat, topPosition('tasks'), Date.now()).lastInsertRowid);
      }
      return findRow('tasks', id);
    },
  },
};

RECORDS.events = {
  show: (row) => row,
  save(req, input, id) {
    const f = cleanText(input, { title: 200, game: 100, type: 10, starts: 16, ends: 16 });
    const n = { ...(id ? findRow('events', id) : { title: '', game: '', type: '活動', starts: '', ends: '' }), ...f };
    if (!n.title) throw new HttpError(400, '請填寫活動名稱');
    if (!['活動', '卡池', '其他'].includes(n.type)) throw new HttpError(400, '類型不正確');
    const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
    if (!time.test(n.ends)) throw new HttpError(400, '請填寫結束時間');
    if (n.starts && !time.test(n.starts)) throw new HttpError(400, '開始時間不正確');
    if (n.starts && n.starts >= n.ends) throw new HttpError(400, '結束時間要晚於開始時間');
    if (id) db.prepare('UPDATE events SET title = ?, game = ?, type = ?, starts = ?, ends = ? WHERE id = ?').run(n.title, n.game, n.type, n.starts, n.ends, id);
    else {
      id = Number(db.prepare('INSERT INTO events (title, game, type, starts, ends, created) VALUES (?, ?, ?, ?, ?, ?)')
        .run(n.title, n.game, n.type, n.starts, n.ends, Date.now()).lastInsertRowid);
    }
    return findRow('events', id);
  },
};

const stocks = createStocks({ db, HttpError, transaction, readJson, send });

/* ---------- 回收桶：保留 30 天 ---------- */
const TRASH_MS = 30 * 24 * 60 * 60 * 1000;
const TRASHABLE = { items: 'title', games: 'game', tasks: 'title', events: 'title', stocks: 'name' };
const toTrash = (table, id) => db.prepare(`UPDATE ${table} SET deleted = ? WHERE id = ?`).run(Date.now(), id);
function listTrash(mode) {
  const tables = mode === 'private' ? Object.keys(TRASHABLE) : ['items'];
  return tables.flatMap((table) => db.prepare(
    `SELECT id, ${TRASHABLE[table]} AS title, deleted FROM ${table} WHERE deleted > 0 ${table === 'items' ? 'AND mode = ?' : ''}`,
  ).all(...(table === 'items' ? [mode] : [])).map((r) => ({
    ...r, table, expires: r.deleted + TRASH_MS, images: table === 'items' ? imagesOf(r.id).length : 0,
  }))).sort((a, b) => b.deleted - a.deleted);
}
function destroy(table, id) {
  const images = table === 'items' ? imagesOf(id) : [];
  const r = db.prepare(`DELETE FROM ${table} WHERE id = ? AND deleted > 0`).run(id);
  if (r.changes) images.forEach((i) => removeFile(i.id));
}
function purgeTrash() {
  for (const table of Object.keys(TRASHABLE)) {
    for (const { id } of db.prepare(`SELECT id FROM ${table} WHERE deleted > 0 AND deleted < ?`).all(Date.now() - TRASH_MS)) destroy(table, id);
  }
}

/* ---------- 備份：不壓縮的 ZIP，解開後就是 data 資料夾 ---------- */
async function* zip(files) {
  const central = [];
  let offset = 0;
  const now = new Date();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [name, file] of files) {
    const data = await fs.promises.readFile(file);
    const nameBytes = Buffer.from(name);
    const common = Buffer.alloc(26); // 本機與中央目錄共用的欄位
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(time, 6);
    common.writeUInt16LE(date, 8);
    common.writeUInt32LE(zlib.crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(nameBytes.length, 22);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), common, tail, nameBytes]));
    const head = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, nameBytes]);
    yield head;
    if (data.length) yield data;
    offset += head.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([directory, end]);
}
const dayStamp = (d = new Date()) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('');
async function writeBackup(open) {
  const copy = path.join(DATA, `backup-${crypto.randomUUID()}.tmp`);
  try {
    db.prepare('VACUUM INTO ?').run(copy);
    const images = db.prepare('SELECT id FROM images').all().map((i) => [`data/uploads/${i.id}`, path.join(UPLOADS, i.id)]).filter(([, f]) => fs.existsSync(f));
    const files = [['data/site.db', copy], ...images];
    const size = files.reduce((n, [, f]) => n + fs.statSync(f).size, 0);
    if (size > 4e9 || files.length > 65000) throw new HttpError(413, '資料太大，請直接複製 data 資料夾備份');
    await pipeline(Readable.from(zip(files)), open());
  } finally {
    fs.rmSync(copy, { force: true });
  }
}
const sendBackup = (res) => writeBackup(() => res.writeHead(200, {
  'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="base-backup-${dayStamp()}.zip"`, 'Cache-Control': 'no-store',
}));

/* ---------- 每天自動備份 ---------- */
const AUTO_NAME = /^base-auto-\d{8}\.zip$/;
const AUTO_DEFAULT = { enabled: false, folder: path.join(os.homedir(), 'Documents', '我的據點備份'), keep: 7, last: 0, error: '' };
function getAuto() {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'auto-backup'").get();
  return { ...AUTO_DEFAULT, ...(row ? JSON.parse(row.value) : {}) };
}
function setAuto(change) {
  const next = { ...getAuto(), ...change };
  db.prepare("INSERT INTO settings VALUES ('auto-backup', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  return next;
}
let autoRunning = null;
const runAuto = () => (autoRunning ??= autoBackup().finally(() => { autoRunning = null; }));
async function autoBackup() {
  const { folder, keep } = getAuto();
  const target = path.join(folder, `base-auto-${dayStamp()}.zip`);
  const partial = `${target}.part`;
  try {
    fs.mkdirSync(folder, { recursive: true });
    await writeBackup(() => fs.createWriteStream(partial));
    fs.renameSync(partial, target); // 寫完整了才取代當天的舊檔
    // 只清理自己產生的檔案
    fs.readdirSync(folder).filter((f) => AUTO_NAME.test(f)).sort().slice(0, -keep).forEach((f) => fs.rmSync(path.join(folder, f), { force: true }));
    return setAuto({ last: Date.now(), error: '' });
  } catch (e) {
    try { fs.rmSync(partial, { force: true }); } catch { /* 資料夾可能已經不在 */ }
    console.error('自動備份失敗', e);
    return setAuto({ error: e instanceof HttpError ? e.message : `無法寫入資料夾（${e.code || '未知錯誤'}）` });
  }
}
function saveAuto(input) {
  const enabled = input.enabled === true;
  const folder = typeof input.folder === 'string' ? input.folder.trim() : '';
  const keep = Number(input.keep);
  if (!Number.isInteger(keep) || keep < 1 || keep > 90) throw new HttpError(400, '保留份數要在 1 到 90 之間');
  if (!path.isAbsolute(folder)) throw new HttpError(400, '請填寫完整的資料夾路徑，例如 D:\\備份');
  const inside = path.relative(DATA, path.resolve(folder));
  if (!inside || (!inside.startsWith('..') && !path.isAbsolute(inside))) throw new HttpError(400, '備份不能放在網站自己的 data 資料夾裡');
  return setAuto({ enabled, folder: path.resolve(folder), keep, error: '' });
}
function housekeeping() {
  purgeTrash();
  const auto = getAuto();
  if (auto.enabled && (!auto.last || dayStamp(new Date(auto.last)) !== dayStamp())) runAuto();
}

// 追問紀錄：一次可以替多件事項記錄（複製成訊息時使用）
function addFollowups({ ids, kind, date, note = '' }) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every(Number.isSafeInteger)) throw new HttpError(400, '資料格式不正確');
  if (!['ask', 'reply'].includes(kind)) throw new HttpError(400, '紀錄類型不正確');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new HttpError(400, '請填寫日期');
  if (typeof note !== 'string' || note.length > 2000) throw new HttpError(400, '內容太長，上限 2000 字');
  return transaction(() => ids.map((id) => {
    if (getItem(id).mode !== 'work') throw new HttpError(400, '只有待確認事項可以記錄追問');
    db.prepare('INSERT INTO followups (item_id, kind, date, note) VALUES (?, ?, ?, ?)').run(id, kind, date, note.trim());
    return getItem(id);
  }));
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
    requireNewPassword(password);
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = await hashPassword(password, salt);
    const r = db.prepare('INSERT OR IGNORE INTO account VALUES (1, ?, ?, ?)').run(name.trim(), salt, hash);
    if (!r.changes) throw new HttpError(409, '帳號已經設定過了，請直接登入');
    startSession(res);
    return send(res, 200, { name: name.trim() });
  }
  if (route === 'POST /api/login') {
    const { name, password } = await readJson(req);
    const account = getAccount();
    if (!account) throw new HttpError(409, '尚未設定帳號，請重新整理頁面');
    if (!await checkPassword(account, password, String(name ?? '').trim() === account.name)) throw new HttpError(401, '帳號或密碼不正確');
    startSession(res);
    return send(res, 200, { name: account.name });
  }

  if (!isLoggedIn(req)) throw new HttpError(401, '請先登入');

  if (route === 'POST /api/logout') {
    unlocked.delete(tokenOf(req));
    db.prepare('DELETE FROM sessions WHERE token = ?').run(tokenOf(req));
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return send(res, 200, {});
  }
  if (route === 'POST /api/password') {
    const { current, next } = await readJson(req);
    requireNewPassword(next);
    const account = getAccount();
    if (!await checkPassword(account, current)) throw new HttpError(403, '目前的密碼不正確');
    const salt = crypto.randomBytes(16).toString('hex');
    const vaultSalt = crypto.randomBytes(16).toString('hex');
    const [hash, wrapKey, dataKey] = await Promise.all([hashPassword(next, salt), scrypt(next, vaultSalt, 32), openVault(current)]);
    const token = tokenOf(req);
    transaction(() => {
      // 等待期間若密碼已被改過，就不要覆蓋
      const r = db.prepare('UPDATE account SET salt = ?, hash = ? WHERE id = 1 AND hash = ?').run(salt, hash, account.hash);
      if (!r.changes) throw new HttpError(409, '密碼剛剛已經改過了，請重新登入');
      db.prepare('UPDATE vault SET salt = ?, wrapped = ? WHERE id = 1').run(vaultSalt, seal(wrapKey, dataKey, 'vault'));
      db.prepare('DELETE FROM sessions WHERE token != ?').run(token);
    });
    for (const t of unlocked.keys()) if (t !== token) unlocked.delete(t);
    return send(res, 200, {});
  }
  if (route === 'POST /api/vault/unlock') {
    const { password } = await readJson(req);
    if (!await checkPassword(getAccount(), password)) throw new HttpError(403, '密碼不正確');
    unlocked.set(tokenOf(req), { key: await openVault(password), expires: Date.now() + VAULT_MS });
    return send(res, 200, {});
  }
  if (route === 'POST /api/vault/lock') {
    unlocked.delete(tokenOf(req));
    return send(res, 200, {});
  }
  if (route === 'GET /api/backup') return sendBackup(res);

  if (route === 'GET /api/auto-backup') return send(res, 200, getAuto());
  if (route === 'PUT /api/auto-backup') {
    const saved = saveAuto(await readJson(req));
    if (autoRunning) await autoRunning;
    return send(res, 200, saved.enabled ? await runAuto() : saved);
  }

  if (route === 'GET /api/trash') return send(res, 200, listTrash(url.searchParams.get('mode')));
  if (route === 'POST /api/trash/empty') {
    const { mode } = await readJson(req);
    if (!['work', 'private'].includes(mode)) throw new HttpError(400, '模式不正確');
    listTrash(mode).forEach((r) => destroy(r.table, r.id));
    return send(res, 200, {});
  }
  const bin = /^\/api\/trash\/(items|games|tasks|events|stocks)\/(\d+)(\/restore)?$/.exec(url.pathname);
  if (bin) {
    const [, table, id, restore] = bin;
    if (restore && req.method === 'POST') {
      const r = db.prepare(`UPDATE ${table} SET deleted = 0 WHERE id = ? AND deleted > 0`).run(Number(id));
      if (!r.changes) throw new HttpError(404, '這筆資料已經不在回收桶裡');
      return send(res, 200, {});
    }
    if (!restore && req.method === 'DELETE') {
      destroy(table, Number(id));
      return send(res, 200, {});
    }
  }

  if (await stocks.handle(req, res, url)) return;

  const rec = /^\/api\/(games|tasks|events)(?:\/(\d+)(\/secret)?)?$/.exec(url.pathname);
  if (rec) {
    const [, table, idText, wantsSecret] = rec;
    const id = Number(idText);
    const { show, save } = RECORDS[table];
    if (!idText && req.method === 'GET') return send(res, 200, db.prepare(`SELECT * FROM ${table} WHERE deleted = 0 ORDER BY id`).all().map(show));
    if (!idText && req.method === 'POST') return send(res, 201, save(req, await readJson(req)));
    if (idText && !wantsSecret && req.method === 'PATCH') return send(res, 200, save(req, await readJson(req), id));
    if (idText && !wantsSecret && req.method === 'DELETE') {
      findRow(table, id);
      toTrash(table, id);
      return send(res, 200, {});
    }
    if (table === 'games' && wantsSecret && req.method === 'GET') {
      const row = findRow('games', id);
      const key = vaultKey(req);
      return send(res, 200, row.secret ? JSON.parse(unseal(key, row.secret, `game:${id}`).toString('utf8')) : { password: '', note: '' });
    }
  }

  if (route === 'GET /api/items') {
    const rows = db.prepare('SELECT id FROM items WHERE mode = ? AND deleted = 0 ORDER BY created DESC').all(url.searchParams.get('mode') || '');
    return send(res, 200, rows.map((r) => getItem(r.id)));
  }
  if (route === 'POST /api/followups') return send(res, 201, addFollowups(await readJson(req)));
  const follow = /^\/api\/followups\/(\d+)$/.exec(url.pathname);
  if (follow && req.method === 'DELETE') {
    const row = db.prepare('SELECT * FROM followups WHERE id = ?').get(Number(follow[1]));
    if (!row) throw new HttpError(404, '找不到這筆紀錄');
    getItem(row.item_id); // 回收桶裡的項目不能改
    db.prepare('DELETE FROM followups WHERE id = ?').run(row.id);
    return send(res, 200, getItem(row.item_id));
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
    const { ids, table = 'items' } = await readJson(req);
    if (!['items', 'games', 'tasks', 'stocks'].includes(table)) throw new HttpError(400, '資料格式不正確');
    if (!Array.isArray(ids) || !ids.every(Number.isSafeInteger)) throw new HttpError(400, '資料格式不正確');
    const update = db.prepare(`UPDATE ${table} SET position = ? WHERE id = ?`);
    transaction(() => ids.forEach((id, i) => update.run(i, id)));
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
      toTrash('items', id);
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
      getItem(image.item_id); // 回收桶裡的項目不能改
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

housekeeping();
setInterval(housekeeping, 60 * 60 * 1000).unref();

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
