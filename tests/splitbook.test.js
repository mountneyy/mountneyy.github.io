import { describe, test, expect } from 'bun:test';
import { catOfNames, bookKeys, bookNets, bookSettles, checkItem, fixedId, itemSig, ledgerRows, outOfSync, newToken, isToken, openRow, sealRow } from '../src/lib/splitbook.js';

const people = [{ id: 'a', name: '我' }, { id: 'b', name: '小明' }, { id: 'c', name: '阿華' }];
const exp = (o) => ({ kind: 'expense', title: '晚餐', date: '2026-08-20', currency: 'TWD', rate: 1, ...o });

test('邀請碼：同一個碼得到一樣的 lookup，不同碼不一樣；加密解得回來、換碼解不開', async () => {
  const t = newToken();
  expect(isToken(t)).toBe(true);
  const k1 = await bookKeys(t); const k2 = await bookKeys(t); const k3 = await bookKeys(newToken());
  expect(k1.lookup).toBe(k2.lookup);
  expect(k1.lookup).not.toBe(k3.lookup);
  expect(k1.lookup).toMatch(/^[0-9a-f]{64}$/);
  const enc = await sealRow(k1.key, k1.lookup, 'x', 'item', { title: '拉麵' });
  expect(await openRow(k2.key, k2.lookup, 'x', 'item', enc)).toEqual({ title: '拉麵' });
  await expect(openRow(k3.key, k3.lookup, 'x', 'item', enc)).rejects.toThrow();
  await expect(openRow(k1.key, k1.lookup, 'y', 'item', enc)).rejects.toThrow(); // 搬到別列也解不開
});

test('外幣照匯率換成帳本幣別算淨額，還款抵掉', () => {
  const items = [
    exp({ id: '1', currency: 'JPY', rate: 0.2, amount: 5000, payer: 'a', shares: { a: 2500, b: 2500 } }),
    exp({ id: '2', amount: 900, payer: 'b', shares: { a: 300, b: 300, c: 300 } }),
    { id: '3', kind: 'pay', date: '2026-08-21', currency: 'TWD', rate: 1, amount: 100, payer: 'c', shares: { b: 100 } },
    exp({ id: '4', amount: 999, payer: 'c', shares: { c: 999 }, deleted: true }),
  ];
  expect(bookNets(people, items)).toEqual({ a: 200, b: 0, c: -200 });
  expect(bookSettles(people, items)).toEqual([{ from: 'c', to: 'a', amount: 200 }]);
});

test('檢查一筆', () => {
  expect(checkItem(exp({ amount: 100, payer: 'a', shares: { a: 50, b: 50 } }))).toBeNull();
  expect(checkItem(exp({ amount: 100, payer: 'a', shares: { a: 50, b: 40 } }))).toMatch('不符');
  expect(checkItem(exp({ amount: 0, payer: 'a', shares: { a: 0 } }))).toMatch('金額');
});

let n = 0; const uid = () => `r${++n}`;
const TWD = { id: 'bank', currency: 'TWD' }; const YEN = { id: 'yen', currency: 'JPY' };
const rows = (item, o = {}) => ledgerRows({ name: '東京', item: { id: 'g1', ...item }, meId: 'a', people, foId: 'fo', acc: TWD, categoryId: 'food', at: 'T', uid, ...o });
const eff = (rs, id) => rs.reduce((x, r) => x - (r.account_id === id ? r.amount : 0) + (r.to_account_id === id ? r.to_amount : 0), 0);
const yen = exp({ currency: 'JPY', rate: 0.2, amount: 5510, payer: 'a', shares: { a: 2755, b: 2755 } });

describe('記進我的帳本', () => {
  test('我用台幣帳戶付日圓：我的部分是支出、別人的進應收款、對得上帳本淨額', () => {
    const r = rows(yen);
    expect(r[0]).toMatchObject({ type: 'expense', amount: 551, category_id: 'food', orig_currency: 'JPY', orig_amount: 2755, group_id: 'g1', source: 'split' });
    expect(r[1]).toMatchObject({ type: 'transfer', to_account_id: 'fo', amount: 551, to_amount: 551, counterparty: '東京' });
    expect(eff(r, 'fo')).toBe(bookNets(people, [yen]).a);
  });
  test('刷卡海外手續費算我的，別人欠的不變', () => {
    const r = rows(yen, { feePct: 1.5 });
    expect(eff(r, 'fo')).toBe(551); expect(eff(r, 'bank')).toBe(-1119); expect(r[0].amount).toBe(568);
    const all = rows(exp({ currency: 'JPY', rate: 0.2, amount: 1000, payer: 'a', shares: { b: 1000 } }), { feePct: 1.5 });
    expect(all.map((x) => [x.type, x.amount])).toEqual([['expense', 3], ['transfer', 200]]);
    expect(all[0].orig_currency).toBeUndefined();
  });
  test('用日圓現金付：帳戶扣日圓、應收款是台幣；別的外幣帳戶用台幣換', () => {
    const r = rows(yen, { acc: YEN, accRate: 0.21 });
    expect(eff(r, 'yen')).toBe(-5510); expect(eff(r, 'fo')).toBe(551); expect(r[0].fx_rate).toBe(0.21); expect(r[0].orig_currency).toBeUndefined();
    expect(eff(rows(yen, { acc: { id: 'usd', currency: 'USD' }, accRate: 32 }), 'usd')).toBeCloseTo(-34.44, 2);
  });
  test('別人付：我的部分從應收款出；跟我無關不記；只有我自己', () => {
    const r = rows({ ...yen, payer: 'b' }); expect(r.length).toBe(1); expect(r[0]).toMatchObject({ type: 'expense', account_id: 'fo', amount: 551, note: '晚餐（小明付）' });
    expect(rows(yen, { meId: 'c' })).toEqual([]);
    expect(rows(exp({ amount: 300, payer: 'a', shares: { a: 300 } })).map((x) => [x.type, x.amount])).toEqual([['expense', 300]]);
  });
  test('好幾個人一起付：各付多少都對得上結算', () => {
    const it = exp({ amount: 1000, payer: 'a', payers: { a: 700, b: 300 }, shares: { a: 500, b: 500 } });
    expect(checkItem(it)).toBeNull(); expect(checkItem({ ...it, payers: { a: 700, b: 200 } })).toMatch('不符');
    expect(bookNets(people, [it])).toEqual({ a: 200, b: -200, c: 0 });
    const r = rows(it); expect(eff(r, 'bank')).toBe(-700); expect(eff(r, 'fo')).toBe(200);
    // 我付的比我的部分少：差的算我欠
    const q = rows(it, { meId: 'b' }); expect(q.map((x) => [x.type, x.account_id, x.amount])).toEqual([['expense', 'bank', 300], ['expense', 'fo', 200]]); expect(q[1].note).toBe('晚餐（我付）');
    const y = exp({ currency: 'JPY', rate: 0.2, amount: 9000, payer: 'b', payers: { a: 1000, b: 8000 }, shares: { a: 3000, b: 3000, c: 3000 } });
    const z = rows(y, { feePct: 1.5 }); expect(eff(z, 'fo')).toBe(bookNets(people, [y]).a); expect(eff(z, 'bank')).toBe(-203); expect(z.map((x) => x.orig_amount)).toEqual([1000, 2000]);
  });
  test('還款：我給、我收', () => {
    const pay = { kind: 'pay', date: '2026-08-21', currency: 'TWD', rate: 1, amount: 338, payer: 'a', shares: { b: 338 } };
    expect(rows(pay)[0]).toMatchObject({ type: 'transfer', account_id: 'bank', to_account_id: 'fo', amount: 338 });
    expect(rows(pay, { meId: 'b' })[0]).toMatchObject({ type: 'transfer', account_id: 'fo', to_account_id: 'bank', to_amount: 338 });
    expect(rows(pay, { meId: 'c' })).toEqual([]);
  });
  test('除不盡：全部記完再結清，應收款剛好歸零', () => {
    const items = [exp({ amount: 100, payer: 'a', shares: { a: 33.33, b: 33.33, c: 33.34 } }), exp({ amount: 50, payer: 'b', shares: { a: 25, b: 25 } })];
    const net = bookNets(people, items).a; expect(eff(items.flatMap((i) => rows(i)), 'fo')).toBeCloseTo(net, 2);
  });
});

test('對帳：新的、改過的、刪掉的都找得出來；說過不用記的不再問；舊版記過的不動', () => {
  const it = { id: 'x', ...yen }; const has = new Set(['x', 'gone']); const rowsOf = (id) => (has.has(id) ? [{}] : []);
  const base = { meId: 'a', rowsOf };
  expect(outOfSync({ ...base, items: [it], entry: { rec: ['x'], sig: { x: itemSig(it, 'a') } } })).toEqual([]);
  expect(outOfSync({ ...base, items: [{ ...it, amount: 6000, shares: { a: 3000, b: 3000 } }], entry: { sig: { x: itemSig(it, 'a') } } })[0].state).toBe('changed');
  expect(outOfSync({ ...base, items: [], entry: { sig: { gone: 'q' } } })).toEqual([{ id: 'gone', item: null, state: 'gone' }]);
  const y = { ...it, id: 'y' };
  expect(outOfSync({ ...base, items: [y], entry: null })[0].state).toBe('new');
  expect(outOfSync({ ...base, items: [y], entry: { rec: ['y'], sig: { y: '-' } } })).toEqual([]);
  expect(outOfSync({ ...base, items: [y], entry: { rec: ['y'] } })).toEqual([]);
  expect(outOfSync({ ...base, items: [y], entry: null, meId: 'c' })).toEqual([]);
});

test('固定 id：同樣內容一樣、不同內容不一樣，格式是 uuid', () => {
  expect(fixedId('a|1')).toBe(fixedId('a|1'));
  const s = new Set(Array.from({ length: 20000 }, (_, i) => fixedId(`item-${i % 100}|${i}`))); expect(s.size).toBe(20000);
  for (const x of [...s].slice(0, 200)) expect(x).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('自己的分類換成分帳本的圖示：先看細的，再看主分類', () => {
  expect(catOfNames(['飲料', '飲食'])).toBe('coffee');
  expect(catOfNames(['午餐', '飲食'])).toBe('food');
  expect(catOfNames(['機票', '旅遊'])).toBe('plane');
  expect(catOfNames(['捷運', '交通'])).toBe('bus');
  expect(catOfNames(['日用品', '購物'])).toBe('bag');
  expect(catOfNames(['保險'])).toBe('receipt');
  expect(catOfNames([])).toBe('receipt');
});
