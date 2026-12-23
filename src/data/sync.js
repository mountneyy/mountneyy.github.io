// 只抓有變動的資料：把伺服器新給的併進手機上原本那份，再用「筆數＋更新時間加總」核對兩邊一不一樣。

/** 時間字串 → 微秒（資料庫的時間到微秒，Date 只到毫秒） */
export function micros(iso) {
  const m = /^(.*?)(?:\.(\d{1,6})\d*)?(Z|[+-]\d\d:?\d\d)$/.exec(iso ?? '');
  const ms = m ? Date.parse(m[1] + m[3]) : NaN;
  return Number.isNaN(ms) ? -1n : BigInt(ms) * 1000n + BigInt((m[2] ?? '').padEnd(6, '0'));
}

/** 原本那份最新的更新時間；有任何一筆不知道時間（剛離線記的）也沒關係，核對時會抓出來 */
export function newestOf(rows) {
  let max = '';
  let ms = -Infinity;
  for (const r of rows) { const x = Date.parse(r.updated_at ?? ''); if (x > ms) { ms = x; max = r.updated_at; } }
  return max || null;
}

const cols = (r) => Object.keys(r).filter((k) => k !== 'enc');

/** 併進新的列。回傳新陣列；完全沒變就回傳原本那個陣列。欄位對不起來（資料表多了欄位）回傳 null → 整份重抓 */
export function mergeRows(prev, fresh) {
  if (!fresh.length) return prev;
  const map = new Map(prev.map((r) => [r.id, r]));
  let changed = false;
  for (const r of fresh) {
    const old = map.get(r.id);
    if (old && old.updated_at && micros(old.updated_at) === micros(r.updated_at)) {
      const has = new Set(Object.keys(old));
      if (!cols(r).every((c) => has.has(c))) return null;
      continue;
    }
    map.set(r.id, r); changed = true;
  }
  return changed ? [...map.values()] : prev;
}

/** 跟伺服器的核對碼（{ n, s }）一不一樣 */
export function matchesStamp(rows, stamp) {
  if (!stamp || rows.length !== Number(stamp.n)) return false;
  let sum = 0n;
  for (const r of rows) sum += micros(r.updated_at);
  return String(sum) === String(stamp.s);
}

/** 內容沒變的表沿用原本的物件：畫面不用重算。全部沒變就回傳 prev 本身 */
export function keepSame(prev, next) {
  if (!prev) return next;
  const out = {};
  let same = Object.keys(prev).length === Object.keys(next).length;
  for (const [k, v] of Object.entries(next)) {
    const p = prev[k];
    const eq = p === v || (Array.isArray(p) && p.length === v.length && p.length < 1500 && JSON.stringify(p) === JSON.stringify(v));
    out[k] = eq ? p : v;
    if (!eq) same = false;
  }
  return same ? prev : out;
}

const RECENT_DAYS = 10;
const FULL_EVERY = 3 * 864e5;

/** 匯率、股價：上次整份抓過（3 天內）而且要的東西沒變多，就只抓最近 10 天的 */
export function sharedPlan(prev, want, now = Date.now()) {
  const m = prev?.meta;
  const ok = m && now - m.fullAt < FULL_EVERY && now >= m.fullAt && m.since <= want.since
    && want.currencies.every((c) => m.currencies.includes(c)) && want.symbols.every((s) => m.symbols.includes(s));
  if (!ok) return { recent: null, meta: { ...want, fullAt: now } };
  return { recent: new Date(now - RECENT_DAYS * 864e5).toISOString().slice(0, 10), meta: m };
}

export function mergeShared(prev, fresh, meta) {
  const by = (list, more, key) => {
    const map = new Map(list.map((r) => [key(r), r]));
    let changed = false;
    for (const r of more) {
      const old = map.get(key(r));
      if (old && JSON.stringify(old) === JSON.stringify(r)) continue;
      map.set(key(r), r); changed = true;
    }
    return changed ? [...map.values()] : list;
  };
  const fx_rates = by(prev.fx_rates, fresh.fx_rates, (r) => `${r.currency}|${r.rate_date}`);
  const stock_prices = by(prev.stock_prices, fresh.stock_prices, (r) => `${r.market}|${r.symbol}|${r.price_date}`);
  // 除息資料每次都整份抓（很少），公告會改日期
  const same = JSON.stringify(prev.dividend_events ?? []) === JSON.stringify(fresh.dividend_events ?? []);
  const dividend_events = same ? prev.dividend_events ?? [] : fresh.dividend_events;
  return fx_rates === prev.fx_rates && stock_prices === prev.stock_prices && same ? prev : { fx_rates, stock_prices, dividend_events, meta };
}
