// 不註冊的人，帳本存在自己手機裡（IndexedDB）。這是唯一的一份，所以：
//   - 每次寫入都等到真的存進去才算成功，存不進去就丟錯誤，畫面會跟使用者講
//   - 同時開兩個分頁時，後寫的那個會被擋下來，不會把另一邊剛記的蓋掉
// 每張表分開存，只寫有變的那幾張。

const DB = 'mountney-device';
const STORE = 'kv';

export const FULL = '手機空間不夠，剛剛這筆沒有存進去。清出一點空間再試一次。';
export const STALE = '這份帳本在另一個視窗改過了，重新整理之後再試一次。';
export const BLOCKED = '這個瀏覽器不能存資料（可能是無痕模式），請用一般視窗打開。';
export const FAILED = '剛剛這筆沒有存進去，請再試一次。';
const fail = (msg, code) => Object.assign(new Error(msg), { code });

export function createDeviceStore(name = DB) {
  let dbp = null;
  let rev = 0;
  const open = () => {
    dbp ??= new Promise((ok, no) => {
      if (typeof indexedDB === 'undefined') { no(fail(BLOCKED, 'blocked')); return; }
      const q = indexedDB.open(name, 1);
      q.onupgradeneeded = () => q.result.createObjectStore(STORE);
      q.onsuccess = () => { const d = q.result; const drop = () => { dbp = null; }; d.onclose = drop; d.onversionchange = () => { d.close(); drop(); }; ok(d); };
      q.onerror = () => no(fail(BLOCKED, 'blocked'));
    }).catch((e) => { dbp = null; throw e; });
    return dbp;
  };
  async function tx(mode, fn, retry = true) {
    const d = await open();
    let t;
    try { t = d.transaction(STORE, mode, mode === 'readwrite' ? { durability: 'strict' } : undefined); } catch (e) {
      dbp = null; // iOS 會把放在背景的連線關掉：重開一次
      if (retry) return tx(mode, fn, false);
      throw e;
    }
    return new Promise((ok, no) => {
      let out; let why = null;
      const stop = (e) => { why = e; try { t.abort(); } catch { /* 已經停了 */ } };
      t.oncomplete = () => ok(out);
      const bad = () => no(why ?? (/quota/i.test(t.error?.name ?? '') ? fail(FULL, 'full') : fail(FAILED, 'failed')));
      t.onabort = bad; t.onerror = bad;
      fn(t.objectStore(STORE), (v) => { out = v; }, stop);
    });
  }

  return {
    /** 整份讀出來；沒有就回 null */
    async load() {
      const [keys, vals] = await tx('readonly', (s, done) => {
        const k = s.getAllKeys(); const v = s.getAll();
        v.onsuccess = () => done([k.result, v.result]);
      });
      const m = new Map(keys.map((k, i) => [k, vals[i]]));
      const meta = m.get('meta');
      rev = meta?.rev ?? 0;
      if (!meta?.user) return null;
      const tables = {};
      for (const [k, v] of m) if (k.startsWith('t:')) tables[k.slice(2)] = v;
      return { user: meta.user, signedIn: meta.signedIn, shared: meta.shared, tables };
    },
    /** 存有變的表；changed 不給就全部存 */
    async save(db, changed = Object.keys(db.tables)) {
      const next = rev + 1;
      await tx('readwrite', (s, done, stop) => {
        const q = s.get('meta');
        q.onsuccess = () => {
          if ((q.result?.rev ?? 0) !== rev) { stop(fail(STALE, 'stale')); return; }
          try {
            for (const k of changed) s.put(db.tables[k], `t:${k}`);
            s.put({ user: db.user, signedIn: db.signedIn, shared: db.shared, rev: next, at: Date.now() }, 'meta');
          } catch (e) { stop(/quota/i.test(e.name) ? fail(FULL, 'full') : fail(FAILED, 'failed')); }
        };
      });
      rev = next;
    },
    /** 跟帳本無關的小東西（雲端同步的狀態）：不影響版本號。給 undefined 就刪掉 */
    async getX(k) { return tx('readonly', (s, done) => { const q = s.get(`x:${k}`); q.onsuccess = () => done(q.result); }); },
    async setX(k, val) { await tx('readwrite', (s) => { if (val === undefined) s.delete(`x:${k}`); else s.put(val, `x:${k}`); }); },
    async clear() {
      const next = rev + 1;
      await tx('readwrite', (s) => { s.clear(); s.put({ rev: next }, 'meta'); });
      rev = next;
    },
    /** 另一個視窗改過了嗎 */
    async changedElsewhere() {
      try { const r = await tx('readonly', (s, done) => { const q = s.get('meta'); q.onsuccess = () => done(q.result?.rev ?? 0); }); return r !== rev; } catch { return false; }
    },
  };
}
