// 股票：自選股、買賣紀錄、報價。
// 台股報價來自證交所與櫃買中心，美股來自 Twelve Data，匯率來自 ExchangeRate-API。
// 對外只會送出股票代號，不會送出持股數量或金額。

const DAY = 24 * 60 * 60 * 1000;
const HISTORY_MONTHS = 6;
const US_CREDITS = 8; // 免費方案每分鐘的額度

const pad = (n) => String(n).padStart(2, '0');
const taipei = (t = Date.now()) => new Date(t + 8 * 60 * 60 * 1000); // 用 getUTC* 讀取
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
const number = (v) => {
  const n = Number(String(v ?? '').replaceAll(',', '').trim() || NaN);
  return Number.isFinite(n) && n > 0 ? n : null;
};

// 平均成本法。同一天先算買進再算賣出
export function position(trades) {
  const sorted = [...trades].sort((a, b) => a.date.localeCompare(b.date) || (a.side === 'sell') - (b.side === 'sell') || a.id - b.id);
  let shares = 0;
  let cost = 0;
  let realized = 0;
  for (const t of sorted) {
    if (t.side === 'buy') {
      shares += t.shares;
      cost += t.shares * t.price + t.fee;
      continue;
    }
    if (t.shares > shares + 1e-9) return null; // 賣得比持有的多
    const part = cost * (t.shares / shares);
    realized += t.shares * t.price - t.fee - part;
    cost -= part;
    shares -= t.shares;
    if (shares < 1e-9) { shares = 0; cost = 0; }
  }
  return { shares, cost, realized };
}

export function createStocks({ db, HttpError, transaction, readJson, send }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS stocks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      market TEXT NOT NULL CHECK (market IN ('tse', 'otc', 'us')), symbol TEXT NOT NULL, name TEXT NOT NULL,
      price REAL, prev REAL, time TEXT NOT NULL DEFAULT '', fetched INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL, created INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
      UNIQUE (market, symbol));
    CREATE TABLE IF NOT EXISTS trades (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stock_id INTEGER NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
      side TEXT NOT NULL CHECK (side IN ('buy', 'sell')), date TEXT NOT NULL,
      shares REAL NOT NULL, price REAL NOT NULL, fee REAL NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS prices (
      stock_id INTEGER NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
      date TEXT NOT NULL, close REAL NOT NULL, PRIMARY KEY (stock_id, date)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS price_months (
      stock_id INTEGER NOT NULL REFERENCES stocks(id) ON DELETE CASCADE,
      month TEXT NOT NULL, fetched INTEGER NOT NULL, PRIMARY KEY (stock_id, month)) WITHOUT ROWID;
  `);

  const getSetting = (key) => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : null;
  };
  const setSetting = (key, value) => db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(key, JSON.stringify(value));
  const apiKey = () => getSetting('twelve-data-key') ?? '';
  const active = () => db.prepare('SELECT * FROM stocks WHERE deleted = 0 ORDER BY position, id').all();
  const find = (id) => {
    const row = db.prepare('SELECT * FROM stocks WHERE id = ? AND deleted = 0').get(id);
    if (!row) throw new HttpError(404, '找不到這檔股票');
    return row;
  };
  const savePrice = (id, date, close) => db.prepare('INSERT INTO prices VALUES (?, ?, ?) ON CONFLICT (stock_id, date) DO UPDATE SET close = excluded.close').run(id, date, close);
  const saveQuote = (id, q) => {
    db.prepare('UPDATE stocks SET price = ?, prev = ?, time = ?, fetched = ? WHERE id = ?').run(q.price, q.prev, q.time, Date.now(), id);
    savePrice(id, q.time.slice(0, 10), q.price);
  };

  async function getJson(url, source, headers = {}) {
    let res;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
      return await res.json();
    } catch {
      throw new HttpError(502, `暫時無法從${source}取得資料，請稍後再試`);
    }
  }

  /* ---------- 台股 ---------- */
  function readTaiwan(m) {
    const prev = number(m.y);
    // 盤中剛好沒有成交時 z 會是 "-"，依序改用最近成交價、買價、昨收
    const price = number(m.z) ?? number(m.trade?.z) ?? number(m.pz) ?? number(m.b?.split('_')[0]) ?? prev;
    if (!price || !/^\d{8}$/.test(m.d ?? '')) return null;
    return { price, prev, time: `${m.d.slice(0, 4)}-${m.d.slice(4, 6)}-${m.d.slice(6)} ${(m.t ?? '').slice(0, 5)}`.trim() };
  }
  async function taiwanQuotes(channels) {
    const data = await getJson(`https://mis.twse.com.tw/stock/api/getStockInfo.jsp?ex_ch=${encodeURIComponent(channels.join('|'))}&json=1&delay=0`, '證交所');
    return (data.msgArray ?? []).filter((m) => m.c && m.n);
  }
  let taiwanTried = 0;
  async function refreshTaiwan(rows) {
    const now = taipei();
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    const open = now.getUTCDay() % 6 !== 0 && minutes >= 535 && minutes <= 875;
    if (!rows.length || Date.now() - taiwanTried < (open ? 20_000 : 600_000) && rows.every((r) => r.fetched)) return;
    taiwanTried = Date.now();
    for (let i = 0; i < rows.length; i += 50) {
      const part = rows.slice(i, i + 50);
      const quotes = await taiwanQuotes(part.map((r) => `${r.market}_${r.symbol}.tw`));
      for (const m of quotes) {
        const row = part.find((r) => r.symbol === m.c && r.market === m.ex);
        const q = readTaiwan(m);
        if (row && q) saveQuote(row.id, q);
      }
    }
  }
  // 日線一次只能查一個月，慢慢補，避免對證交所造成負擔
  let historyJob = null;
  let historyAgain = false; // 補資料途中又加了新股票，做完再跑一次
  function fillHistory(restart = false) {
    if (historyJob) { historyAgain ||= restart; return; }
    historyJob = (async () => {
      for (const row of active().filter((r) => r.market !== 'us')) {
        const now = taipei();
        for (let k = 0; k < HISTORY_MONTHS; k++) {
          const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
          const month = `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}`;
          const after = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) + DAY;
          const seen = db.prepare('SELECT fetched FROM price_months WHERE stock_id = ? AND month = ?').get(row.id, month)?.fetched ?? 0;
          if (seen > after || (k === 0 && Date.now() - seen < DAY / 2) || (k > 0 && Date.now() - seen < DAY)) continue;
          const [y, mm] = month.split('-');
          const data = row.market === 'tse'
            ? await getJson(`https://www.twse.com.tw/rwd/zh/afterTrading/STOCK_DAY?date=${y}${mm}01&stockNo=${row.symbol}&response=json`, '證交所')
            : await getJson(`https://www.tpex.org.tw/www/zh-tw/afterTrading/tradingStock?code=${row.symbol}&date=${y}/${mm}/01&response=json`, '櫃買中心');
          const lines = (row.market === 'tse' ? data.data : data.tables?.[0]?.data) ?? [];
          transaction(() => {
            if (!db.prepare('SELECT 1 FROM stocks WHERE id = ?').get(row.id)) return;
            for (const line of lines) {
              const [ry, rm, rd] = String(line[0]).split('/');
              const close = number(line[6]);
              if (close && rd) savePrice(row.id, `${Number(ry) + 1911}-${rm}-${rd.slice(0, 2)}`, close);
            }
            db.prepare('INSERT INTO price_months VALUES (?, ?, ?) ON CONFLICT (stock_id, month) DO UPDATE SET fetched = excluded.fetched').run(row.id, month, Date.now());
          });
          await sleep(2500);
        }
      }
    })().catch((e) => console.error('補日線失敗，稍後會再試：', e.message)).finally(() => {
      historyJob = null;
      if (historyAgain) { historyAgain = false; fillHistory(); }
    });
  }

  /* ---------- 美股 ---------- */
  let credits = [];
  function takeCredit(n = 1) {
    credits = credits.filter((t) => Date.now() - t < 61_000);
    if (credits.length + n > US_CREDITS) return false;
    credits.push(...Array(n).fill(Date.now()));
    return true;
  }
  async function twelve(path, key = apiKey()) {
    const data = await getJson(`https://api.twelvedata.com/${path}`, 'Twelve Data', { Authorization: `apikey ${key}` });
    if (data.status !== 'error') return data;
    if (data.code === 401 || data.code === 403) throw new HttpError(400, '美股金鑰不正確，或這個金鑰不能查這檔股票');
    if (data.code === 429) throw new HttpError(429, '美股報價的免費額度暫時用完了，請稍後再試');
    throw new HttpError(404, '查不到這檔美股');
  }
  const usTried = new Map();
  function usDue(row) {
    const now = new Date();
    const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
    if (Date.now() - (usTried.get(row.id) ?? 0) < 5 * 60_000) return false;
    if (now.getUTCDay() % 6 !== 0 && minutes >= 810 && minutes <= 1275) return Date.now() - row.fetched > 15 * 60_000;
    const lastClose = new Date(now).setUTCHours(21, 15, 0, 0) - (minutes < 1275 ? DAY : 0);
    return row.fetched < lastClose;
  }
  // 一次請求同時拿到現價、昨收和走勢，只用一個額度
  async function loadUs(row) {
    usTried.set(row.id, Date.now());
    const data = await twelve(`time_series?symbol=${encodeURIComponent(row.symbol)}&interval=1day&outputsize=130&country=United%20States`);
    const values = (data.values ?? []).map((v) => ({ date: v.datetime.slice(0, 10), close: number(v.close) })).filter((v) => v.close);
    if (!values.length) throw new HttpError(404, `查不到 ${row.symbol} 的報價`);
    transaction(() => {
      for (const v of values) savePrice(row.id, v.date, v.close);
      saveQuote(row.id, { price: values[0].close, prev: values[1]?.close ?? null, time: values[0].date });
    });
  }
  async function refreshRate() {
    const old = getSetting('usd-twd');
    if (old && Date.now() - old.at < DAY / 2) return;
    const data = await getJson('https://open.er-api.com/v6/latest/USD', '匯率服務');
    const rate = number(data.rates?.TWD);
    if (rate) setSetting('usd-twd', { rate, at: Date.now() });
  }

  let refreshing = null;
  function refresh() {
    refreshing ??= (async () => {
      const rows = active();
      const problems = new Set();
      const attempt = async (work) => { try { await work(); } catch (e) { problems.add(e instanceof HttpError ? e.message : '更新報價時發生錯誤'); if (!(e instanceof HttpError)) console.error(e); } };
      await attempt(() => refreshTaiwan(rows.filter((r) => r.market !== 'us')));
      const us = rows.filter((r) => r.market === 'us');
      if (us.length) {
        await attempt(refreshRate);
        if (!apiKey()) problems.add('還沒設定美股金鑰，美股報價不會更新');
        else {
          for (const row of us.filter(usDue)) {
            if (!takeCredit()) { problems.add('美股較多，其餘的會在下一分鐘更新'); break; }
            await attempt(() => loadUs(row));
          }
        }
      }
      fillHistory();
      return [...problems];
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  /* ---------- 輸出 ---------- */
  const tradesOf = (id) => db.prepare('SELECT * FROM trades WHERE stock_id = ? ORDER BY date DESC, id DESC').all(id);
  const pricesOf = (id, limit) => db.prepare('SELECT date, close FROM prices WHERE stock_id = ? ORDER BY date DESC LIMIT ?').all(id, limit).reverse();
  const show = (row) => ({ ...row, ...position(tradesOf(row.id)), spark: pricesOf(row.id, 60).map((p) => p.close) });
  const overview = (problems = []) => ({ rows: active().map(show), rate: getSetting('usd-twd'), hasKey: !!apiKey(), problems });

  async function add(input) {
    const symbol = String(input.symbol ?? '').trim().toUpperCase();
    const us = input.market === 'us';
    if (!(us ? /^[A-Z][A-Z.\-]{0,9}$/ : /^\d{4,6}[A-Z]?$/).test(symbol)) throw new HttpError(400, us ? '請輸入美股代號，例如 AAPL' : '請輸入台股代號，例如 2330');
    const old = db.prepare(`SELECT deleted FROM stocks WHERE symbol = ? AND ${us ? "market = 'us'" : "market != 'us'"}`).get(symbol);
    if (old) throw new HttpError(409, old.deleted ? '這檔股票在回收桶裡，請先到「設定」的回收桶復原' : '這檔股票已經在清單裡了');

    let found;
    if (us) {
      if (!apiKey()) throw new HttpError(400, '看美股要先設定免費金鑰');
      if (!takeCredit()) throw new HttpError(429, '一分鐘內查詢太多次了，請稍等一下再試');
      const q = await twelve(`quote?symbol=${encodeURIComponent(symbol)}&country=United%20States`);
      if (q.currency !== 'USD' || !number(q.close)) throw new HttpError(404, '查不到這檔美股');
      found = { market: 'us', name: q.name || symbol, quote: { price: number(q.close), prev: number(q.previous_close), time: q.datetime.slice(0, 10) } };
    } else {
      const [m] = await taiwanQuotes([`tse_${symbol}.tw`, `otc_${symbol}.tw`]);
      if (!m) throw new HttpError(404, '查不到這檔台股');
      found = { market: m.ex === 'otc' ? 'otc' : 'tse', name: m.n, quote: readTaiwan(m) };
    }
    const id = transaction(() => {
      const { top } = db.prepare('SELECT COALESCE(MIN(position), 1) - 1 AS top FROM stocks').get();
      const r = db.prepare('INSERT OR IGNORE INTO stocks (market, symbol, name, position, created) VALUES (?, ?, ?, ?, ?)').run(found.market, symbol, found.name, top, Date.now());
      if (!r.changes) throw new HttpError(409, '這檔股票已經在清單裡了');
      const newId = Number(r.lastInsertRowid);
      if (found.quote) saveQuote(newId, found.quote);
      return newId;
    });
    if (us && takeCredit()) await loadUs(find(id)).catch(() => usTried.delete(id));
    if (us) await refreshRate().catch(() => {});
    if (us && pricesOf(id, 2).length < 2) db.prepare('UPDATE stocks SET fetched = 0 WHERE id = ?').run(id); // 走勢沒拿到，下次更新再補
    fillHistory(true);
    return show(find(id));
  }

  function addTrade(stock, input) {
    const { side, date } = input;
    const shares = Number(input.shares);
    const price = Number(input.price);
    const fee = Number(input.fee || 0);
    if (!['buy', 'sell'].includes(side)) throw new HttpError(400, '請選擇買進或賣出');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw new HttpError(400, '請填寫日期');
    if (!(shares > 0 && shares <= 1e10)) throw new HttpError(400, '股數不正確');
    if (!(price > 0 && price <= 1e8)) throw new HttpError(400, '價格不正確');
    if (!(fee >= 0 && fee <= 1e9)) throw new HttpError(400, '手續費不正確');
    transaction(() => {
      db.prepare('INSERT INTO trades (stock_id, side, date, shares, price, fee) VALUES (?, ?, ?, ?, ?, ?)').run(stock.id, side, date, shares, price, fee);
      if (!position(tradesOf(stock.id))) throw new HttpError(409, '賣出的股數比當時持有的多');
    });
  }

  // 有處理就回傳 true
  async function handle(req, res, url) {
    const route = `${req.method} ${url.pathname}`;
    if (route === 'GET /api/stocks') return send(res, 200, overview()), true;
    if (route === 'POST /api/stocks') return send(res, 201, await add(await readJson(req))), true;
    if (route === 'POST /api/stocks/refresh') return send(res, 200, overview(await refresh())), true;
    if (route === 'POST /api/stocks/key') {
      const key = String((await readJson(req)).key ?? '').trim();
      if (key) {
        if (!/^[\w-]{4,80}$/.test(key)) throw new HttpError(400, '金鑰格式不正確');
        if (!takeCredit()) throw new HttpError(429, '一分鐘內查詢太多次了，請稍等一下再試');
        await twelve('quote?symbol=AAPL', key); // 先確認能用再存
      }
      setSetting('twelve-data-key', key);
      usTried.clear();
      return send(res, 200, { hasKey: !!key }), true;
    }
    const m = /^\/api\/stocks\/(\d+)(\/trades)?$/.exec(url.pathname);
    if (m) {
      const stock = find(Number(m[1]));
      const detail = () => ({ ...show(find(stock.id)), trades: tradesOf(stock.id), prices: pricesOf(stock.id, 140) });
      if (!m[2] && req.method === 'GET') return send(res, 200, detail()), true;
      if (!m[2] && req.method === 'DELETE') {
        db.prepare('UPDATE stocks SET deleted = ? WHERE id = ?').run(Date.now(), stock.id);
        return send(res, 200, {}), true;
      }
      if (m[2] && req.method === 'POST') {
        addTrade(stock, await readJson(req));
        return send(res, 201, detail()), true;
      }
    }
    const t = /^\/api\/trades\/(\d+)$/.exec(url.pathname);
    if (t && req.method === 'DELETE') {
      const trade = db.prepare('SELECT * FROM trades WHERE id = ?').get(Number(t[1]));
      if (!trade) throw new HttpError(404, '找不到這筆紀錄');
      find(trade.stock_id);
      transaction(() => {
        db.prepare('DELETE FROM trades WHERE id = ?').run(trade.id);
        if (!position(tradesOf(trade.stock_id))) throw new HttpError(409, '刪掉這筆買進後，賣出的股數會比持有的多，請先刪除賣出紀錄');
      });
      return send(res, 200, {}), true;
    }
    return false;
  }
  return { handle };
}
