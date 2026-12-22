// 這台裝置存的「上次的資料」：秒開和離線看帳用。
// 放 IndexedDB：localStorage 在 iPhone 上只有約 5 MB（中文算兩倍），幾千筆帳就存不下，存不下就不能秒開。
// 每張表分開存，只寫有變的那幾張。

const DB = 'mountney-data';
const STORE = 'snap';
const oldKey = (id) => `ledger.snapshot.${id}`;   // 以前存在 localStorage 的位置
const markKey = (id) => `ledger.snapmark.${id}`;  // 記著「有存」，讓開 app 時馬上知道

/** 交易表加欄位、或資料庫整批改過舊資料卻沒動 updated_at 時，把這個數字加一：手機會整份重抓 */
export const SNAP_VERSION = 1;

const ls = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

let dbp = null;
function open() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const db = req.result;
      const drop = () => { dbp = null; };
      db.onclose = drop; db.onversionchange = () => { db.close(); drop(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  }).catch((e) => { dbp = null; throw e; });
  return dbp;
}

async function run(mode, fn, retry = true) {
  const db = await open();
  let t;
  try { t = db.transaction(STORE, mode); } catch (e) {
    dbp = null; // iOS 把放在背景的連線關掉了：重開一次
    if (retry) return run(mode, fn, false);
    throw e;
  }
  return new Promise((resolve, reject) => {
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const timeout = (p, ms) => Promise.race([p, new Promise((_, no) => { setTimeout(() => no(new Error('timeout')), ms); })]);
const rangeOf = (id) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

/** 開 app 時馬上要知道有沒有得先畫 */
export const hasSnapshot = (id) => !!id && (ls.get(markKey(id)) != null || ls.get(oldKey(id)) != null);

// 加到主畫面的 app：請系統空間不夠時不要先清掉這份（問一次就好）
let asked = false;
function keep() {
  if (asked) return;
  asked = true;
  try { if (matchMedia('(display-mode: standalone)').matches) navigator.storage?.persist?.().catch(() => {}); } catch { /* ignore */ }
}

const written = new Map(); // 使用者 → 手機上存著的那份（比對哪些表有變）

/** 讀出 { tables, shared, at, v }；沒有就回 null */
export async function readSnapshot(id) {
  try {
    const [keys, vals] = await timeout(run('readonly', (s) => [s.getAllKeys(rangeOf(id)), s.getAll(rangeOf(id))]), 4000);
    const m = new Map(keys.result.map((k, i) => [k.slice(id.length + 1), vals.result[i]]));
    const meta = m.get('meta');
    if (meta) {
      const tables = {};
      for (const [k, v] of m) if (k.startsWith('t:')) tables[k.slice(2)] = v;
      if (meta.v === SNAP_VERSION) written.set(id, { tables: { ...tables }, shared: m.get('shared') });
      return { tables, shared: m.get('shared'), at: meta.at, v: meta.v };
    }
  } catch { /* 讀不到就看舊的 */ }
  try {
    const old = JSON.parse(ls.get(oldKey(id)) || 'null');
    return old?.tables ? { ...old, v: 0 } : null;
  } catch { return null; }
}

export async function writeSnapshot(id, { tables, shared }) {
  const last = written.get(id) ?? { tables: {} };
  const changed = Object.keys(tables).filter((k) => tables[k] !== last.tables[k]);
  const sharedChanged = shared !== last.shared;
  if (!changed.length && !sharedChanged) return true;
  try {
    await run('readwrite', (s) => {
      for (const k of changed) s.put(tables[k], `${id}/t:${k}`);
      if (sharedChanged) s.put(shared, `${id}/shared`);
      s.put({ at: Date.now(), v: SNAP_VERSION }, `${id}/meta`);
    });
    written.set(id, { tables: { ...tables }, shared });
    ls.set(markKey(id), '1');
    keep();
    ls.del(oldKey(id)); // 空間讓出來給離線待上傳的帳
    return true;
  } catch { return false; }
}

/** 登出：這台不再留著帳本內容 */
export async function clearSnapshot(id) {
  written.delete(id); ls.del(markKey(id)); ls.del(oldKey(id));
  try { await run('readwrite', (s) => s.delete(rangeOf(id))); } catch { /* 沒有就算了 */ }
}
