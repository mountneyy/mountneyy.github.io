import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { deriveVault, digest, merge, newSecret, seal, unseal } from '../src/lib/vault.js';
import { createCloud } from '../src/data/cloud.js';
import { createCloudApi } from '../src/data/cloudApi.js';
import { createLocalBackend } from '../src/data/local.js';
import { seedBlank } from '../src/data/blank.js';
import { nextCard, snoozePatch } from '../src/lib/trial.js';
import { FakeCloud } from './ui/fake-cloud.mjs';

const T = (o = {}) => ({ profiles: [{ user_id: 'u', settings: { a: 1, b: 1 } }], accounts: [{ id: 'A', name: '現金' }, { id: 'B', name: '銀行' }], categories: [{ id: 'C', name: '飲食' }, { id: 'D', name: '交通' }], transactions: [], templates: [], recurring_rules: [], subscriptions: [], pending_items: [], stock_trades: [], dividends: [], manual_prices: [], ...o });
const tx = (id, o = {}) => ({ id, account_id: 'A', category_id: 'C', amount: 10, updated_at: '2026-12-01', ...o });
const ids = (t, k = 'transactions') => t[k].map((r) => r.id).sort();

describe('加密', () => {
  test('同一把鑰匙解得開；別把、被改過都解不開；內容看不出來', async () => {
    const s = newSecret(); const v = await deriveVault(s); const w = await deriveVault(newSecret());
    expect(v.id).toMatch(/^[0-9a-f]{32}$/); expect(v.auth).toMatch(/^[0-9a-f]{64}$/); expect((await deriveVault(s)).id).toBe(v.id); expect(v.auth).not.toContain(v.id);
    const json = JSON.stringify({ uid: 'u', tables: T({ transactions: [tx('t1', { note: '午餐吃麵' })] }) }); const b = await seal(v, json);
    expect(new TextDecoder().decode(b)).not.toContain('午餐'); expect((await unseal(v, b)).tables.transactions[0].note).toBe('午餐吃麵');
    await expect(unseal(w, b)).rejects.toThrow('無法解密'); const bad = b.slice(); bad[40] ^= 1; await expect(unseal(v, bad)).rejects.toThrow('無法解密');
    expect(await seal(v, json)).not.toEqual(b); expect(await digest(json)).toBe(await digest(json));
  });
});

describe('兩台都改過：合併', () => {
  test('各記各的都留著；刪掉的不會回來；同一筆看誰晚改', () => {
    const base = T({ transactions: [tx('1'), tx('2'), tx('3')] });
    const mine = T({ transactions: [tx('1', { amount: 11, updated_at: '2026-12-03' }), tx('3'), tx('m')] });
    const theirs = T({ transactions: [tx('1', { amount: 99, updated_at: '2026-12-02' }), tx('2'), tx('t')] });
    const out = merge(base, mine, theirs); expect(ids(out)).toEqual(['1', 'm', 't']); expect(out.transactions.find((r) => r.id === '1').amount).toBe(11);
    expect(merge(base, theirs, mine).transactions.find((r) => r.id === '1').amount).toBe(11);
  });
  test('一邊刪、一邊改：保留改過的', () => {
    const base = T({ transactions: [tx('1')] }); const edited = T({ transactions: [tx('1', { amount: 5 })] });
    expect(ids(merge(base, T(), edited))).toEqual(['1']); expect(ids(merge(base, edited, T()))).toEqual(['1']); expect(ids(merge(base, T(), base))).toEqual([]);
  });
  test('設定逐項合併', () => {
    const p = (s) => T({ profiles: [{ user_id: 'u', settings: s }] });
    expect(merge(p({ a: 1, b: 1, c: 1 }), p({ a: 2, b: 1, c: 1 }), p({ a: 1, b: 3 })).profiles[0].settings).toEqual({ a: 2, b: 3 });
  });
  test('另一台刪掉的分類、帳戶還有人用：救回來', () => {
    const base = T(); const mine = T({ transactions: [tx('n', { category_id: 'D', account_id: 'B' })] }); const theirs = T({ accounts: [base.accounts[0]], categories: [base.categories[0]] });
    const out = merge(base, mine, theirs); expect(ids(out, 'accounts')).toEqual(['A', 'B']); expect(ids(out, 'categories')).toEqual(['C', 'D']);
    const kid = { id: 'E', name: '捷運', parent_id: 'D' }; expect(ids(merge(base, T({ categories: [...base.categories, kid] }), theirs), 'categories')).toEqual(['C', 'D', 'E']);
  });
  test('固定收支同一期兩台各產生一次：只留一筆，不會重複記', () => {
    const r = { recurring_rules: [{ id: 'R', account_id: 'A', category_id: 'C' }] }; const pi = (id, status) => ({ id, recurring_id: 'R', due_date: '2026-12-05', status });
    expect(ids(merge(T(r), T({ ...r, pending_items: [pi('p1', 'pending')] }), T({ ...r, pending_items: [pi('p2', 'pending')] })), 'pending_items')).toHaveLength(1);
    const out = merge(T(r), T({ ...r, pending_items: [pi('p1', 'confirmed')], transactions: [tx('x1', { pending_item_id: 'p1' })] }), T({ ...r, pending_items: [pi('p2', 'confirmed')], transactions: [tx('x2', { pending_item_id: 'p2' })] }));
    expect(ids(out)).toEqual(['x2']); expect(ids(out, 'pending_items')).toEqual(['p2']);
    const one = merge(T(r), T({ ...r, pending_items: [pi('p1', 'confirmed')], transactions: [tx('x1', { pending_item_id: 'p1' })] }), T({ ...r, pending_items: [pi('p2', 'pending')] })); expect(ids(one)).toEqual(['x1']); expect(ids(one, 'pending_items')).toEqual(['p1']);
  });
  test('刪掉的轉帳，手續費和退款一起不見；同名帳戶加編號', () => {
    const base = T({ transactions: [tx('1'), tx('fee', { parent_id: '1' })] });
    expect(ids(merge(base, T(), T({ transactions: [tx('1'), tx('fee', { parent_id: '1', amount: 15 })] })))).toEqual([]);
    const add = (id) => T({ accounts: [...T().accounts, { id, name: '悠遊卡' }] }); expect(merge(T(), add('X'), add('Y')).accounts.map((a) => a.name)).toEqual(['現金', '銀行', '悠遊卡', '悠遊卡（2）']);
  });
});

// ---------------------------------------------------------------- 整套：兩支手機、一個雲端
const memStore = () => {
  let meta = null; const x = new Map();
  return { async load() { return meta ? structuredClone(meta) : null; }, async save(db) { meta = structuredClone(db); }, async clear() { meta = null; x.clear(); }, async changedElsewhere() { return false; }, async getX(k) { return x.get(k); }, async setX(k, v) { if (v === undefined) x.delete(k); else x.set(k, v); } };
};
let cloud; let ring; const realFetch = globalThis.fetch;
beforeEach(() => {
  cloud = new FakeCloud(); ring = { s: null, synced: true, no: false }; // ring：iCloud 鑰匙圈
  globalThis.fetch = async (url, o) => { try { return new Response(JSON.stringify(cloud.call(new URL(url).pathname, JSON.parse(o.body)))); } catch (e) { if (!e.status) throw e; return new Response(JSON.stringify({ message: e.message }), { status: e.status }); } };
});
afterEach(() => { globalThis.fetch = realFetch; });
async function phone(store = memStore()) {
  const b = createLocalBackend({ device: store }); await b.ready; if (!b.hasData()) await b.startDemo(seedBlank, { quiet: true });
  const c = createCloud({ local: b, store, api: createCloudApi({ url: 'https://x.test', key: 'k' }), wait: 1e6, passkey: { supported: true, save: async (s) => { if (ring.no) throw Object.assign(new Error('已取消'), { cancel: true }); ring.n = (ring.n ?? 0) + 1; ring.s = s; return { synced: ring.synced }; }, read: async () => ring.s } });
  await c.ready; const all = () => b.loadAll();
  const buy = async (note) => { const t = await all(); return (await b.insert('transactions', [{ type: 'expense', account_id: t.accounts[0].id, category_id: t.categories.find((x) => x.kind === 'expense' && !t.categories.some((k) => k.parent_id === x.id)).id, amount: 50, occurred_at: '2026-12-20T04:00:00Z', note }]))[0]; };
  return { b, c, buy, store, notes: async () => (await all()).transactions.map((x) => x.note).sort() };
}
describe('雲端同步', () => {
  test('開啟 → 換手機用 Face ID 登入，全部都在；雲端看不到內容', async () => {
    const a = await phone(); await a.buy('午餐'); await a.c.startFace(); expect(a.c.state.on).toBe(true); await a.buy('晚餐'); expect(await a.c.sync()).toBe(true);
    expect(JSON.stringify(cloud.calls)).not.toMatch(/午餐|晚餐/); expect(JSON.stringify(cloud.calls)).not.toContain(Buffer.from(ring.s).toString('hex'));
    const b = await phone(); const f = await b.c.findFace(); expect(f.n).toBe(2); expect(await b.notes()).toEqual([]); await f.use(); expect(await b.notes()).toEqual(['午餐', '晚餐']);
    const puts = cloud.calls.filter(([p]) => p.endsWith('vault_put')).length; await b.c.sync(); expect(cloud.calls.filter(([p]) => p.endsWith('vault_put')).length).toBe(puts); // 剛登入不用再傳一次
    const again = await phone(b.store); expect(again.c.state.on).toBe(true); expect(await again.notes()).toEqual(['午餐', '晚餐']); // 重開 app 還在
  });
  test('兩台輪流記、同時記都不會掉', async () => {
    const a = await phone(); await a.c.startFace(); const b = await phone(); await (await b.c.findFace()).use();
    await a.buy('A1'); await a.c.sync(); await b.c.sync(); expect(await b.notes()).toEqual(['A1']);
    await a.buy('A2'); await b.buy('B1'); await a.c.sync(); await b.c.sync(); await a.c.sync(); expect(await a.notes()).toEqual(['A1', 'A2', 'B1']); expect(await b.notes()).toEqual(['A1', 'A2', 'B1']);
    const t = (await a.b.loadAll()).transactions.find((x) => x.note === 'A1'); await a.b.remove('transactions', [t.id]); await b.buy('B2'); await b.c.sync(); await a.c.sync(); await b.c.sync(); expect(await a.notes()).toEqual(['A2', 'B1', 'B2']); expect(await b.notes()).toEqual(['A2', 'B1', 'B2']);
  });
  test('沒網路照樣記，連上再補傳；存失敗會說', async () => {
    const a = await phone(); await a.c.startFace(); cloud.down = true; await a.buy('離線'); expect(await a.c.sync()).toBe(false); expect(a.c.state).toMatchObject({ offline: true, error: null, on: true });
    await expect(a.c.signOut()).rejects.toThrow('尚有資料未同步'); expect(await a.notes()).toEqual(['離線']);
    cloud.down = false; expect(await a.c.sync()).toBe(true); expect(a.c.state.offline).toBe(false); const b = await phone(); expect((await b.c.findFace()).n).toBe(1);
  });
  test('設定到一半失敗：不算開啟，再按一次不會多建一把 Passkey', async () => {
    const a = await phone(); cloud.full = true; await expect(a.c.startFace()).rejects.toThrow('名額已滿'); expect(a.c.state.on).toBe(false);
    cloud.full = false; const again = await phone(a.store); await again.c.startFace(); expect(ring.n).toBe(1); expect(again.c.state.on).toBe(true);
    ring.no = true; const b = await phone(); await expect(b.c.startFace()).rejects.toMatchObject({ cancel: true }); expect(b.c.state.on).toBe(false);
  });
  test('Email：開啟、登入、驗證碼錯、已經有別份、解除', async () => {
    const a = await phone(); await a.buy('早餐'); await a.c.mailCode('me@x.co'); const code = cloud.codes.get('me@x.co'); await expect(a.c.linkMail('me@x.co', '000000')).rejects.toThrow('驗證碼'); expect(a.c.state.on).toBe(false);
    expect(await a.c.linkMail('Me@x.co', code)).toBe('ok'); expect(a.c.state.on).toBe(true); expect((await a.b.loadAll()).profiles[0].settings.cloud.mail).toBe('me@x.co'); await a.c.sync();
    const b = await phone(); await b.buy('別的'); expect(await b.c.linkMail('me@x.co', code)).toBe('taken'); expect(b.c.state.on).toBe(false); await (await b.c.findMail('me@x.co', code)).use(); expect(await b.notes()).toEqual(['早餐']);
    await a.c.unlinkMail(); const d = await phone(); await expect(d.c.findMail('me@x.co', code)).rejects.toThrow('尚未開啟');
    await a.c.addFace(); await a.c.sync(); expect((await (await phone()).c.findFace()).n).toBe(1);
  });
  test('還原先前版本、刪除、登出', async () => {
    const a = await phone(); await a.buy('留著'); await a.c.startFace(); await a.c.sync(); const [id, x] = [...cloud.v][0]; cloud.days.set(id, new Map([['2026-12-27', x.data]]));
    const t = (await a.b.loadAll()).transactions[0]; await a.b.remove('transactions', [t.id]); await a.c.sync(); expect(await a.notes()).toEqual([]); await a.c.restoreDay('2026-12-27'); expect(await a.notes()).toEqual(['留著']);
    const b = await phone(); await (await b.c.findFace()).use(); expect(await b.notes()).toEqual(['留著']); await b.c.signOut(); expect(cloud.v.size).toBe(1);
    const c = await phone(); await (await c.c.findFace()).use(); await a.c.destroy(); expect(cloud.v.size).toBe(0); await c.buy('後來'); await c.c.sync(); expect(c.c.state).toMatchObject({ on: false }); expect(c.c.state.error).toContain('已刪除'); expect(await c.notes()).toEqual(['後來', '留著']); expect(cloud.v.size).toBe(0);
    await expect((await phone()).c.findFace()).rejects.toThrow('找不到雲端資料');
  });
  test('首頁提醒：記 3 筆後提醒開啟；開了就不再催備份和搬家', () => {
    const env = { os: 'ios', standalone: false }; const st = (s, n) => ({ settings: s, since: '2026-12-01T00:00:00Z', transactions: Array.from({ length: n }, (_, i) => ({ id: i, created_at: '2026-12-02T00:00:00Z', source: 'manual' })) });
    expect(nextCard(st({}, 2), env, '2026-12-10', 'off')).toBe('install'); expect(nextCard(st({}, 3), env, '2026-12-10', 'off')).toBe('cloud'); expect(nextCard(st(snoozePatch({}, 'cloud', '2026-12-10'), 3), env, '2026-12-10', 'off')).toBe('install');
    expect(nextCard(st({ copiedAt: 'x', moneyAsked: true }, 20), { os: 'ios', standalone: true }, '2026-12-20', 'on')).toBeNull(); expect(nextCard(st({ moneyAsked: true }, 20), { os: 'ios', standalone: true }, '2026-12-20', null)).toBe('backup');
  });
});
