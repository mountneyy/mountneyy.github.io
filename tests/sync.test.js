import { describe, expect, test } from 'bun:test';
import { createSupabaseBackend } from '../src/data/supabase.js';
import { createEncryptedBackend } from '../src/data/encrypted.js';
import { importDataKey } from '../src/lib/e2ee.js';
import { applyOps, flushOps, stampRows } from '../src/data/outbox.js';
import { keepSame, matchesStamp, mergeRows, mergeShared, micros, sharedPlan } from '../src/data/sync.js';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const at = (min, us = 0) => `${new Date(T0 + min * 60e3).toISOString().slice(0, 19)}.${String(us).padStart(6, '0')}+00:00`;

/** 假資料庫：篩選、排序、分頁、核對碼都照真的做；log 記每次讀了幾列 */
function fake(rows, { noStamp = false } = {}) {
  const db = { transactions: rows };
  const log = [];
  const make = () => ({
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    rpc: async (f) => (noStamp ? { data: null, error: { message: 'no function' } }
      : { data: { n: db.transactions.length, s: String(db.transactions.reduce((a, r) => a + micros(r.updated_at), 0n)) }, error: null, f }),
    from(table) {
      let list = [...(db[table] ?? [])]; let cols = '*'; let filtered = false;
      const done = (from, to) => {
        const out = list.slice(from, to + 1).map((r) => (cols === '*' ? { ...r } : Object.fromEntries(cols.split(',').map((c) => [c, r[c]]))));
        if (table === 'transactions') log.push([cols === '*' ? 'row' : 'id', out.length, filtered]);
        return { data: out, error: null, count: list.length };
      };
      const q = {
        select(c) { cols = c; return q; },
        order(c) { list.sort((a, b) => (a[c] < b[c] ? -1 : 1)); return q; },
        gte(c, v) { filtered = true; list = list.filter((r) => Date.parse(r[c]) >= Date.parse(v)); return q; },
        in(c, v) { filtered = true; list = list.filter((r) => v.includes(r[c])); return q; },
        range: async (a, b) => done(a, b),
        then: (ok) => ok(done(0, 1e9)),
      };
      return q;
    },
  });
  return { db, log, be: () => createSupabaseBackend({ url: 'https://x.supabase.co', key: 'k', createClient: make }), rows: () => log.filter((l) => l[0] === 'row').reduce((a, l) => a + l[1], 0) };
}
const row = (i, o = {}) => ({ id: `t${String(i).padStart(5, '0')}`, amount: i, note: '', created_at: at(i), updated_at: at(i, i), ...o });
const many = (n) => Array.from({ length: n }, (_, i) => row(i));
const same = (a, b) => expect([...a].sort((x, y) => (x.id < y.id ? -1 : 1))).toEqual([...b].sort((x, y) => (x.id < y.id ? -1 : 1)));

describe('只抓有變動的交易', () => {
  const run = async (change, { n = 2500 } = {}) => {
    const f = fake(many(n)); const be = await f.be();
    const first = (await be.loadAll()).transactions; expect(first.length).toBe(n);
    f.log.length = 0; change(f.db, first);
    const second = (await be.loadAll({ transactions: first })).transactions;
    same(second, f.db.transactions);
    return { f, first, second };
  };
  test('沒變：只讀最後 10 分鐘那幾筆，而且沿用同一個陣列（畫面不重算）', async () => {
    const { f, first, second } = await run(() => {});
    expect(second).toBe(first); expect(f.rows()).toBeLessThan(15);
  });
  test('別台新增、修改', async () => {
    const { f } = await run((db) => { db.transactions.push(row(9000)); db.transactions[5] = { ...db.transactions[5], amount: 777, updated_at: at(9001) }; });
    expect(f.rows()).toBeLessThan(20);
  });
  test('別台刪除：比對編號就好，不用整份重抓', async () => {
    const { f } = await run((db) => { db.transactions.splice(100, 3); });
    expect(f.rows()).toBeLessThan(20);
  });
  test('同時刪一筆、補一筆舊時間的（筆數一樣）也抓得到', async () => {
    await run((db) => { db.transactions[7] = row(7, { id: 'zz-old', updated_at: at(3) }); });
  });
  test('還原備份：內容和時間都變舊了，照樣換成資料庫那份', async () => {
    await run((db) => { for (let i = 10; i < 60; i++) db.transactions[i] = { ...db.transactions[i], amount: -1, updated_at: at(0, 5) }; });
  });
  test('資料表多了欄位：整份重抓', async () => {
    const { f, second } = await run((db) => { db.transactions = db.transactions.map((r) => ({ ...r, brand_new: null })); });
    expect(f.rows()).toBeGreaterThan(2499); expect('brand_new' in second[0]).toBe(true);
  });
  test('核對功能壞掉：退回整份重抓', async () => {
    const f = fake(many(1200), { noStamp: true }); const be = await f.be(); const first = (await be.loadAll()).transactions;
    f.db.transactions.splice(3, 1); same((await be.loadAll({ transactions: first })).transactions, f.db.transactions);
  });
  test('斷線：往外丟錯誤，不會拿半套資料', async () => {
    const f = fake(many(20)); const be = await f.be(); const first = (await be.loadAll()).transactions;
    be.client.rpc = async () => ({ data: null, error: new TypeError('Failed to fetch') });
    await expect(be.loadAll({ transactions: first })).rejects.toThrow('Failed to fetch');
  });
  test('離線改過、但被資料庫退回的，不會一直留在畫面上', async () => {
    const f = fake(many(50)); const be = await f.be(); let mine = { transactions: (await be.loadAll()).transactions };
    const ops = [{ op: 'update', table: 'transactions', id: 't00010', patch: { amount: 999 } }, { op: 'insert', table: 'transactions', rows: stampRows([{ id: 'ghost', amount: 5 }], 'u') }];
    mine = applyOps(mine, ops);
    const r = await flushOps({ insert: async () => { throw new Error('不行'); }, update: async () => { throw new Error('不行'); } }, ops); expect(r.failed.length).toBe(2);
    same((await be.loadAll(mine)).transactions, f.db.transactions);
  });
  test('離線新增上傳時，更新時間交給資料庫填', async () => {
    let sent; await flushOps({ insert: async (_t, rows) => { sent = rows; } }, [{ op: 'insert', table: 'transactions', rows: stampRows([{ id: 'a' }], 'u') }]);
    expect('updated_at' in sent[0]).toBe(false); expect(sent[0].user_id).toBe('u');
  });
  test('加密帳號：有變動的解開，沒變的沿用', async () => {
    const key = await importDataKey(new Uint8Array(32).fill(7), false); const f = fake([]); const inner = await f.be(); const be = createEncryptedBackend(inner, { key, userId: 'u' });
    for (let i = 0; i < 30; i++) f.db.transactions.push({ ...(await be._encryptRow('transactions', row(i, { note: `秘密${i}` }))), updated_at: at(i, i) });
    const a = (await be.loadAll()).transactions; expect(a.find((r) => r.id === 't00004').note).toBe('秘密4');
    const b = (await be.loadAll({ transactions: a })).transactions; expect(b).toBe(a);
    f.db.transactions[4] = { ...(await be._encryptRow('transactions', row(4, { note: '改過' }))), updated_at: at(500) };
    const c = (await be.loadAll({ transactions: a })).transactions;
    expect(c.find((r) => r.id === 't00004').note).toBe('改過'); expect(c.find((r) => r.id === 't00003').note).toBe('秘密3'); expect(c.length).toBe(30);
  });
});

test('微秒、核對碼、欄位', () => {
  expect(micros('2026-12-01T00:00:00.123456+00:00')).toBe(BigInt(T0) * 1000n + 123456n);
  expect(micros('2026-12-01T08:00:00.5+08:00')).toBe(BigInt(T0) * 1000n + 500000n);
  expect(micros('2026-12-01T00:00:00Z')).toBe(BigInt(T0) * 1000n); expect(micros(null)).toBe(-1n);
  expect(matchesStamp([], null)).toBe(false);
  expect(mergeRows([row(1)], [{ ...row(1), extra: 1 }])).toBe(null);
});

test('內容沒變的表沿用原本的物件', () => {
  const a = { x: [{ id: 1 }], y: [{ id: 2 }] };
  expect(keepSame(a, { x: [{ id: 1 }], y: [{ id: 2 }] })).toBe(a);
  const b = keepSame(a, { x: [{ id: 1 }], y: [{ id: 3 }] }); expect(b.x).toBe(a.x); expect(b.y[0].id).toBe(3);
});

test('股價、匯率：平常只抓最近 10 天，多了新股票或超過 3 天就整份抓', () => {
  const now = Date.parse('2026-12-23T00:00:00Z'); const want = { currencies: ['USD'], symbols: ['A'], since: '2026-01-01' };
  const first = sharedPlan(null, want, now); expect(first.recent).toBe(null);
  const have = { fx_rates: [{ currency: 'USD', rate_date: '2026-12-22', rate: 30 }], stock_prices: [{ market: 'TW', symbol: 'A', price_date: '2026-12-22', close: 1 }], meta: first.meta };
  expect(sharedPlan(have, want, now + 3600e3).recent).toBe('2026-12-13');
  expect(sharedPlan(have, { ...want, symbols: ['A', 'B'] }, now).recent).toBe(null);
  expect(sharedPlan(have, { ...want, since: '2025-01-01' }, now).recent).toBe(null);
  expect(sharedPlan(have, want, now + 4 * 864e5).recent).toBe(null);
  expect(mergeShared(have, { fx_rates: [{ currency: 'USD', rate_date: '2026-12-22', rate: 30 }], stock_prices: [] }, have.meta)).toBe(have);
  const m = mergeShared(have, { fx_rates: [], stock_prices: [{ market: 'TW', symbol: 'A', price_date: '2026-12-22', close: 2 }, { market: 'TW', symbol: 'A', price_date: '2026-12-23', close: 3 }] }, have.meta);
  expect(m.stock_prices.map((r) => r.close)).toEqual([2, 3]); expect(m.fx_rates).toBe(have.fx_rates);
});
