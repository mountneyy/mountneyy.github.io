// 雲端同步：帳本主要在手機，每次改動之後把整本加密存一份到雲端；別台改過就合併。
// 沒網路、雲端壞掉都不影響記帳，連上之後會自己補傳。
import { b64, deriveVault, digest, hex, merge, newSecret, seal, unb64, unhex, unseal } from '../lib/vault.js';
import { isNetworkError } from './outbox.js';

const WAIT = 4000;      // 停手幾秒才傳
const REST = 20000;     // 回到畫面時，離上次檢查多久才再問一次
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 10);

/** local：這台的帳本（createLocalBackend 的 device 模式）、store：同一個 IndexedDB，多放一格 cloud */
export function createCloud({ local, store, api, passkey, wait = WAIT }) {
  let c = null;        // { secret, rev, hash, base, at }：存在手機
  let v = null;        // 由 secret 算出來的
  let pending = null;  // 設定到一半（Passkey 建好了但還沒存上去）：再按一次會接著做，不會多建一把
  let state = { ready: false, on: false, busy: false, at: null, error: null, offline: false };
  const subs = new Set(); const news = new Set();
  const set = (p) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
  const keep = async (p) => { c = { ...c, ...p }; await store.setX('cloud', c); };
  const pack = () => { const s = local.snapshot(); return { json: JSON.stringify({ uid: s.uid, tables: s.tables }), n: s.n }; };

  const ready = (async () => {
    await local.ready.catch(() => {});
    try { c = (await store.getX('cloud')) ?? null; pending = (await store.getX('cloudPending')) ?? null; if (c) v = await deriveVault(c.secret); } catch { c = null; }
    set({ ready: true, on: !!c, at: c?.at ?? null });
  })();

  async function off(error) { c = null; v = null; await store.setX('cloud', undefined); set({ on: false, busy: false, at: null, error }); }

  // ---------- 同步 ----------
  let timer = null; let running = null; let again = false; let last = 0;
  async function round() {
    for (let i = 0; i < 5; i++) {
      const { json, n } = pack(); const hash = await digest(json);
      if (hash !== c.hash) {
        const bytes = await seal(v, json); const r = await api.put(v, c.rev, b64(bytes));
        if (r?.gone) return off('雲端資料已刪除。此裝置的資料不受影響。');
        if (r?.rev && !r.conflict) { await keep({ rev: r.rev, hash, base: bytes, at: Date.now() }); return undefined; }
        // 別台先存過了：抓下來合併，再存一次
        const got = await api.get(v, c.rev); if (got?.gone) return off('雲端資料已刪除。此裝置的資料不受影響。');
        if (!got?.data) continue;
        const theirBytes = unb64(got.data); const theirs = await unseal(v, theirBytes); const base = c.base ? (await unseal(v, c.base)).tables : null;
        await local.mutate((mine) => merge(base, mine, theirs.tables));
        await keep({ rev: got.rev, hash: await digest(JSON.stringify(theirs)), base: theirBytes });
        tell();
      } else {
        const got = await api.get(v, c.rev); if (got?.gone) return off('雲端資料已刪除。此裝置的資料不受影響。');
        if (!got?.data) { await keep({ at: Date.now() }); return undefined; }
        const bytes = unb64(got.data); const theirs = await unseal(v, bytes);
        if (local.snapshot().n !== n) continue; // 抓的時候剛好又記了一筆：重來，改走合併
        await local.mutate(() => theirs.tables);
        await keep({ rev: got.rev, hash: await digest(pack().json), base: bytes, at: Date.now() });
        tell();
        return undefined;
      }
    }
    throw new Error('同步未完成，請稍後再試');
  }
  /** 現在就同步。回傳有沒有成功；沒網路不算錯誤 */
  function sync() {
    clearTimeout(timer); timer = null;
    if (!c) return Promise.resolve(false);
    if (running) { again = true; return running; }
    running = (async () => {
      set({ busy: true });
      try {
        await round(); last = Date.now();
        set({ busy: false, on: !!c, at: c?.at ?? null, offline: false, ...(c ? { error: null } : {}) });
        return !!c;
      } catch (e) {
        const net = isNetworkError(e); set({ busy: false, offline: net, error: net ? null : e.message });
        return false;
      } finally { running = null; if (again) { again = false; soon(); } }
    })();
    return running;
  }
  const soon = (ms = wait) => { if (!c) return; clearTimeout(timer); timer = setTimeout(sync, ms); };
  local.onSaved(() => soon());

  /** 新的一份：先存上去，成功才算開啟 */
  async function first(secret) {
    const nv = await deriveVault(secret); const { json } = pack(); const bytes = await seal(nv, json);
    let r = await api.put(nv, 0, b64(bytes));
    if (r?.conflict) { const g = await api.get(nv, 0); r = await api.put(nv, g.rev, b64(bytes)); } // 上次存上去了但沒收到回覆
    if (!r?.rev) throw new Error('雲端服務暫時無法使用，請稍後再試');
    return { v: nv, c: { secret, rev: r.rev, hash: await digest(json), base: bytes, at: Date.now() } };
  }
  async function turnOn(x) { v = x.v; c = x.c; pending = null; await store.setX('cloud', c); await store.setX('cloudPending', undefined); set({ on: true, at: c.at, error: null, offline: false }); }
  const hold = async (p) => { pending = p; await store.setX('cloudPending', p); };
  const tell = () => news.forEach((f) => f());
  const note = async (p) => { await local.patchSettings((s) => ({ cloud: { ...s.cloud, ...p } })); tell(); };

  return {
    ready, sync, soon,
    get state() { return state; },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    /** 別台的改動合併進來了：畫面要重新讀 */
    onNews(f) { news.add(f); return () => news.delete(f); },
    /** 回到畫面、恢復連線時叫 */
    wake() { if (c && Date.now() - last > REST) sync(); },
    hide() { if (timer) sync(); },

    canFace: passkey.supported,
    mailReady: api.mailReady,
    mailCode: api.mailCode,

    /** 用 Face ID 開啟。要直接從按鈕叫（瀏覽器規定） */
    async startFace() {
      let p = pending?.face ? pending : null;
      if (!p) { const secret = pending?.secret ?? newSecret(); const r = await passkey.save(secret); p = { secret, face: true, synced: r.synced }; await hold(p); }
      const x = await first(p.secret); await turnOn(x); await note({ face: today() });
      return { synced: p.synced };
    },
    /** 已經開啟，再加一把（例如原本用 Email，或換到另一家的手機） */
    async addFace() { const r = await passkey.save(c.secret); await note({ face: today() }); return r; },
    /** 用 Email 開啟，或把 Email 加進來。回傳 'ok' | 'taken'（這個 Email 已經有另一份帳本） */
    async linkMail(email, code) {
      let x = null; const secret = c?.secret ?? pending?.secret ?? newSecret();
      if (!c) { if (!pending) await hold({ secret }); x = await first(secret); }
      const r = await api.mailLink(x?.v ?? v, email, code, hex(secret));
      if (r?.wrong) throw new Error('驗證碼不正確或已過期');
      if (r?.taken) return 'taken';
      if (!r?.ok) throw new Error('連結失敗，請稍後再試');
      if (x) await turnOn(x);
      await note({ mail: email.trim().toLowerCase() });
      return 'ok';
    },
    async unlinkMail() { await api.mailUnlink(v); await note({ mail: null }); },

    /** 登入：先看找不找得到、有幾筆，還不動這台的資料 */
    async findFace() { return this.find(await passkey.read()); },
    async findMail(email, code) {
      const r = await api.mailOpen(email, code);
      if (r?.wrong) throw new Error('驗證碼不正確或已過期');
      if (r?.none || !r?.key) throw new Error('此 Email 尚未開啟雲端同步');
      return this.find(unhex(r.key));
    },
    async find(secret) {
      const nv = await deriveVault(secret); const g = await api.get(nv, 0);
      if (g?.gone || !g?.data) throw new Error('找不到雲端資料，可能已刪除');
      const bytes = unb64(g.data); const x = await unseal(nv, bytes);
      return { n: x.tables.transactions?.length ?? 0, use: async () => {
        await local.adopt(x.uid, x.tables);
        await turnOn({ v: nv, c: { secret, rev: g.rev, hash: await digest(pack().json), base: bytes, at: Date.now() } });
      } };
    },

    info: () => api.info(v),
    async restoreDay(day) {
      const s = await api.day(v, day); if (!s) throw new Error('找不到此版本');
      const x = await unseal(v, unb64(s)); await local.mutate(() => x.tables); tell(); await sync();
    },
    /** 登出這台：先確定都存上去了 */
    async signOut() { await sync(); if (!c || !(await sync()) || (await digest(pack().json)) !== c.hash) throw new Error('尚有資料未同步，請連線後再登出'); clearTimeout(timer); c = null; await store.clear(); },
    /** 刪掉雲端的（這台的另外刪） */
    async destroy() { if (c) await api.remove(v); clearTimeout(timer); c = null; v = null; },
  };
}
