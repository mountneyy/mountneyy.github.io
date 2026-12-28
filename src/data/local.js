// 不用註冊的後端，資料只在這台手機。有兩種用法：
//   - 範例模式：看假資料用的，存在 localStorage
//   - 自己的帳本（device: true）：存在 IndexedDB，見 devicestore.js
// 會照資料庫的規則檢查（不能刪有交易的帳戶、同一筆不能確認兩次…），行為跟登入版一樣。

import { TABLES, planDelete, applyDelete } from './relations.js';
import { buildTree, validateCategory } from '../lib/categories.js';
import { uid } from '../lib/ledger.js';

const KEY = 'ledger.demo.v1';

const DEFAULTS = {
  accounts: { currency: 'TWD', opening_balance: 0, hidden: false, sort_order: 0, system_key: null, card_keys: [] },
  categories: { parent_id: null, archived: false, sort_order: 0, system_key: null },
  transactions: {
    fx_rate: 1, to_account_id: null, to_amount: null, to_fx_rate: null, category_id: null, note: '',
    is_exception: false, parent_id: null, group_id: null, source: 'manual', pending_item_id: null, spread_months: null, refund_of: null,
  },
  templates: { mode: 'fill', account_id: null, to_account_id: null, category_id: null, amount: null, note: '', is_exception: false, sort_order: 0 },
  recurring_rules: { to_account_id: null, category_id: null, note: '', interval_count: 1, end_date: null, next_index: 0, active: true, split: null },
  subscriptions: { period_months: 1, recurring_id: null, end_date: null, note: '' },
  pending_items: { recurring_id: null, occurrence_index: null, dedupe_key: null, payload: {}, status: 'pending', resolved_at: null },
  stock_trades: {
    name: '', kind: 'stock', settle_date: null, fee: 0, tax: 0, settlement_account_id: null, settle_amount: null,
    settlement_txn_id: null, pnl_txn_id: null, order_no: null, pending_item_id: null, note: '',
  },
  dividends: { withholding: 0, nhi_premium: 0, note: '' },
  manual_prices: {},
  profiles: { settings: {} },
};

const fail = (msg) => { throw new Error(msg); };
const clone = (x) => JSON.parse(JSON.stringify(x));
const emptyTables = () => Object.fromEntries(TABLES.map((t) => [t, []]));

const sameRows = (a, b) => a === b || (a.length === b.length && a.every((r, i) => r === b[i]));

/** device：createDeviceStore() 的結果；不給就是範例模式。fx：抓最新匯率的函式（沒有網路就用上次的） */
export function createLocalBackend({ device = null, fx = null } = {}) {
  let db = null;
  if (!device) { try { db = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { db = null; } }
  const ready = device ? device.load().then((x) => { db = x; }) : Promise.resolve();
  ready.catch(() => {});
  const listeners = new Set();
  const saved = new Set(); // 帳本真的存好之後通知（雲端同步用）
  let edits = 0;
  const save = async (changed) => {
    if (device) { await device.save(db, changed); return; }
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* 範例資料，存不了就只留在記憶體 */ }
  };
  // 一次改動要嘛全部存進去，要嘛完全沒改；排隊做，不會互相蓋掉
  let queue = Promise.resolve();
  const change = (fn) => {
    const run = async () => {
      const before = Object.fromEntries(TABLES.map((t) => [t, (db.tables[t] ??= []).slice()]));
      try {
        const out = fn();
        const changed = TABLES.filter((t) => !sameRows(before[t], db.tables[t]));
        await save(changed);
        if (changed.length) { edits += 1; saved.forEach((f) => f()); }
        return out;
      } catch (e) { db.tables = before; throw e; }
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  };
  const emit = () => listeners.forEach((cb) => cb(db?.signedIn ? db.user : null));
  const T = (t) => db.tables[t];

  function checkPending(row) {
    if (!row.pending_item_id) return;
    const i = T('pending_items').findIndex((x) => x.id === row.pending_item_id);
    if (i < 0) fail('找不到待確認項目');
    if (T('pending_items')[i].status !== 'pending') fail('此待確認項目已處理');
    T('pending_items')[i] = { ...T('pending_items')[i], status: 'confirmed', resolved_at: new Date().toISOString() };
  }

  function validate(table, row, isUpdate) {
    if (table === 'accounts') {
      if (!row.name?.trim()) fail('請輸入帳戶名稱');
      if (T('accounts').some((a) => a.id !== row.id && a.name === row.name)) fail('已有同名帳戶');
    }
    if (table === 'categories') {
      const tree = buildTree(T('categories'));
      const err = validateCategory(tree, row);
      if (err) fail(err);
      if (isUpdate) {
        const old = T('categories').find((c) => c.id === row.id);
        if (old && old.kind !== row.kind && (T('categories').some((c) => c.parent_id === row.id) || T('transactions').some((t) => t.category_id === row.id))) {
          fail('已有子分類或交易，無法變更收支類型');
        }
      }
    }
    if (table === 'transactions' || table === 'templates' || table === 'recurring_rules') {
      const full = table === 'transactions' || table === 'recurring_rules' || row.mode === 'instant';
      if (row.type === 'transfer') {
        if (full && (!row.to_account_id || row.to_account_id === row.account_id)) fail('轉出與轉入帳戶不可相同');
        if (table === 'transactions' && row.to_amount == null) fail('請輸入轉入金額');
      } else if (full && !row.category_id) fail('請選擇分類');
      if (row.category_id) {
        const c = T('categories').find((x) => x.id === row.category_id);
        if (table === 'transactions' && row.refund_of) {
          if (row.type !== 'income' || (c && c.kind !== 'expense')) fail('退款要記在支出分類');
        } else if (c && c.kind !== row.type) fail('分類的收支類型跟交易不一致');
      }
      if (table === 'templates' && row.mode === 'instant' && row.amount == null) fail('直接記帳的範本需設定金額');
    }
    if (table === 'stock_trades' && row.order_no && T('stock_trades').some((x) => x.id !== row.id && x.order_no === row.order_no)) {
      fail('此委託書號已有紀錄');
    }
  }

  // 試用模式模擬端對端加密（開發測試用）：網址加 ?e2ee=1 或 localStorage ledger.demo.e2ee=1
  let demoE2ee = false;
  try { demoE2ee = /[?&]e2ee=1/.test(location.search) || localStorage.getItem('ledger.demo.e2ee') === '1'; } catch { /* ignore */ }
  const e2ee = demoE2ee ? {
    async key() {
      if (!db.e2eeKey) { db.e2eeKey = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))); save(); }
      const T2 = db.tables;
      const legacy = ['accounts', 'categories', 'transactions', 'templates', 'recurring_rules', 'subscriptions', 'stock_trades', 'dividends', 'manual_prices']
        .reduce((n, t) => n + (T2[t] ?? []).filter((r) => !r.enc).length, 0)
        + (T2.pending_items ?? []).filter((r) => !r.enc && r.source === 'recurring' && r.status === 'pending').length
        + (T2.profiles ?? []).filter((r) => !r.enc && r.settings && Object.keys(r.settings).length).length;
      return { exempt: false, key: db.e2eeKey, legacy };
    },
    async trackSymbols() {},
  } : undefined;

  function updateOne(table, id, patch) {
    const list = T(table);
    const key = table === 'profiles' ? 'user_id' : 'id';
    const i = list.findIndex((r) => r[key] === id);
    if (i < 0) fail('找不到這筆資料');
    const row = { ...list[i], ...clone(patch) };
    if (table === 'pending_items' && patch.status && list[i].status !== 'pending' && patch.status !== list[i].status) {
      fail('此待確認項目已處理');
    }
    if (table === 'pending_items' && row.status !== 'pending' && !row.resolved_at) row.resolved_at = new Date().toISOString();
    validate(table, row, true);
    if (table === 'transactions') row.updated_at = new Date().toISOString();
    list[i] = row;
    return clone(row);
  }
  function removeRows(table, ids) {
    const plan = planDelete(db.tables, table, ids);
    if (plan.blocked) fail(plan.blocked);
    db.tables = applyDelete(db.tables, plan);
    return plan;
  }

  return {
    kind: 'local',
    device: !!device,
    ready,
    e2ee,
    hasData: () => !!db?.tables,
    count: () => db?.tables?.transactions?.length ?? 0,
    changedElsewhere: () => (device && db ? device.changedElsewhere() : Promise.resolve(false)),
    async getUser() { return db?.signedIn ? db.user : null; },
    onAuth(cb) { listeners.add(cb); return () => listeners.delete(cb); },

    /** 開始（或繼續）試用；seed(tables) 可以放範例資料 */
    async startDemo(seed, { quiet = false } = {}) {
      if (!db?.tables) {
        const fresh = { user: device ? { id: uid(), email: null, device: true } : { id: uid(), email: null, demo: true }, tables: emptyTables(), shared: { fx_rates: [], stock_prices: [] } };
        if (seed) seed(fresh);
        fresh.signedIn = true;
        db = fresh;
        try { await save(); } catch (e) { db = null; throw e; }
      } else if (!db.signedIn) { db.signedIn = true; await save([]); }
      if (!quiet) emit();
      return db.user;
    },
    async resetDemo() { if (device) await device.clear(); else { try { localStorage.removeItem(KEY); } catch { /* ignore */ } } db = null; emit(); },
    async signOut() { if (db) { db.signedIn = false; await save([]); } emit(); },
    async deleteAccount() { return this.resetDemo(); },
    passkey: { supported: false },

    async loadAll() {
      if (!db?.tables) fail('還沒開始試用');
      return clone(db.tables);
    },
    async loadShared() {
      const have = db?.shared ?? { fx_rates: [], stock_prices: [] };
      if (fx && db && Date.now() - (have.fxAt ?? 0) > 12 * 3600e3) {
        try {
          const rows = await fx();
          if (rows?.length) { db.shared = { ...have, fx_rates: rows, fxAt: Date.now() }; await save([]).catch(() => {}); }
        } catch { /* 沒網路：用上次的 */ }
      }
      const { fxAt, ...out } = db?.shared ?? have; // eslint-disable-line no-unused-vars
      return clone({ stock_prices: [], ...out });
    },

    // ---------- 給雲端同步用 ----------
    onSaved(f) { saved.add(f); return () => saved.delete(f); },
    snapshot: () => ({ uid: db.user.id, tables: db.tables, n: edits }),
    /** 整份換掉（合併、還原之前的版本）；fn 收到現在的 tables，回傳新的 */
    mutate: (fn) => change(() => { db.tables = { ...emptyTables(), ...fn(db.tables) }; }),
    patchSettings: (fn) => change(() => { const p = T('profiles')[0]; T('profiles')[0] = { ...p, settings: { ...p.settings, ...fn(p.settings) } }; }),
    /** 登入別的裝置開的帳本：連使用者編號一起換 */
    async adopt(id, tables) {
      const next = { user: { id, email: null, device: true }, tables: { ...emptyTables(), ...clone(tables) }, shared: db?.shared ?? { fx_rates: [], stock_prices: [] }, signedIn: true };
      const run = async () => { const old = db; db = next; try { await save(); edits += 1; } catch (e) { db = old; throw e; } };
      const p = queue.then(run, run); queue = p.catch(() => {}); return p;
    },

    /** 換成備份檔（或另一支手機貼過來）的內容 */
    async restoreBackup(data, fromUser) {
      const tables = cleanBackup(data, fromUser, db.user.id);
      if (device) { const { copiedAt, ...st } = tables.profiles[0].settings; tables.profiles[0].settings = { ...st, trialId: st.trialId ?? crypto.randomUUID(), onboardingDone: true, promoSeen: true }; } // eslint-disable-line no-unused-vars
      return change(() => { db.tables = { ...emptyTables(), ...tables }; return { transactions: tables.transactions.length }; });
    },

    async insert(table, rows, { ignoreDuplicates = false, onConflict } = {}) {
      return change(() => {
      const now = new Date().toISOString();
      const out = [];
      for (const r of rows) {
        // upsert：同一個 id（profiles 是 user_id）已經有就整列換掉（加密舊資料時用）
        if (!ignoreDuplicates && (onConflict === 'id' || onConflict === 'user_id')) {
          const i = T(table).findIndex((x) => (onConflict === 'id' ? x.id === r.id : true));
          if (i >= 0) { T(table)[i] = { ...T(table)[i], ...clone(r) }; out.push(clone(T(table)[i])); continue; }
        }
        const row = { ...DEFAULTS[table], id: uid(), user_id: db.user.id, created_at: now, ...clone(r) };
        if (table === 'transactions') row.updated_at = now;
        if (table === 'pending_items') {
          const dup = T('pending_items').some((p) => (row.recurring_id && p.recurring_id === row.recurring_id && p.due_date === row.due_date)
            || (row.dedupe_key && p.dedupe_key === row.dedupe_key));
          if (dup) { if (ignoreDuplicates) continue; fail('這筆待確認項目已經存在'); }
        }
        if (table === 'manual_prices') {
          const i = T('manual_prices').findIndex((p) => p.market === row.market && p.symbol === row.symbol && p.price_date === row.price_date);
          if (i >= 0) { T('manual_prices')[i] = { ...T('manual_prices')[i], close: row.close }; out.push(clone(T('manual_prices')[i])); continue; }
        }
        if (table === 'profiles' && T('profiles').length) { if (ignoreDuplicates) continue; fail('已經建立過了'); }
        validate(table, row, false);
        if (table === 'transactions' || table === 'stock_trades') checkPending(row);
        T(table).push(row); // 先放進去，同一批後面的子分類才找得到上層
        out.push(clone(row));
      }
      return out;
      });
    },

    async updateMany(table, ids, patch) { return change(() => ids.map((id) => updateOne(table, id, patch))); },
    async update(table, id, patch) { return change(() => updateOne(table, id, patch)); },
    async removeImported(source = 'cw_import') {
      return change(() => removeRows('transactions', T('transactions').filter((t) => t.source === source).map((t) => t.id)));
    },
    async remove(table, ids) { return change(() => removeRows(table, ids)); },
  };
}

const TYPES = new Set(['expense', 'income', 'transfer']);
/** 備份檔是使用者給的檔案，內容不能直接信：只留認得的表、檢查格式、都改成現在這個人的 */
export function cleanBackup(data, fromUser, userId) {
  const bad = () => fail('這份備份的內容不完整，沒有還原');
  const src = data?.tables;
  if (!src || typeof src !== 'object') bad();
  const out = {};
  for (const t of TABLES) {
    const rows = src[t] ?? [];
    if (!Array.isArray(rows) || rows.length > 100000) bad();
    out[t] = rows.filter((r) => r && typeof r === 'object' && !Array.isArray(r) && (fromUser == null || r.user_id == null || r.user_id === fromUser))
      .map(({ enc, ...r }) => ({ ...r, user_id: userId })); // eslint-disable-line no-unused-vars
  }
  const ids = (t) => new Set(out[t].map((r) => r.id));
  const acc = ids('accounts'); const cat = ids('categories');
  if (!acc.size || !cat.size) bad();
  for (const t of TABLES) if (t !== 'profiles' && t !== 'manual_prices' && out[t].some((r) => typeof r.id !== 'string')) bad();
  for (const t of out.transactions) {
    if (!TYPES.has(t.type) || !Number.isFinite(Number(t.amount)) || Number.isNaN(Date.parse(t.occurred_at)) || !acc.has(t.account_id) || (t.category_id && !cat.has(t.category_id))) bad();
  }
  const p = out.profiles[0];
  out.profiles = [{ created_at: new Date().toISOString(), ...p, user_id: userId, settings: p?.settings && typeof p.settings === 'object' ? p.settings : {} }];
  return out;
}
