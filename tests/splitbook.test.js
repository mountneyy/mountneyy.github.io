import { test, expect } from 'bun:test';
import { bookKeys, bookNets, bookSettles, checkItem, ledgerDraft, newToken, isToken, openRow, sealRow } from '../src/lib/splitbook.js';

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
  expect(checkItem(exp({ amount: 100, payer: 'a', shares: { a: 50, b: 40 } }))).toMatch('不一樣');
  expect(checkItem(exp({ amount: 0, payer: 'a', shares: { a: 0 } }))).toMatch('金額');
});

test('記到自己帳本：我付的勾分帳、別人付的記成從應收款付、跟我無關不記', () => {
  const book = { name: '東京', currency: 'TWD' };
  const it = exp({ currency: 'JPY', rate: 0.2, amount: 5510, payer: 'a', shares: { a: 2755, b: 2755 } });
  expect(ledgerDraft({ book, item: it, meId: 'a', people, foId: 'fo' })).toMatchObject({ type: 'expense', amount: 1102, split_mine: 551, counterparty: '東京' });
  expect(ledgerDraft({ book, item: it, meId: 'b', people, foId: 'fo' })).toMatchObject({ type: 'expense', account_id: 'fo', amount: 551 });
  expect(ledgerDraft({ book, item: it, meId: 'c', people, foId: 'fo' })).toBeNull();
  const solo = exp({ amount: 300, payer: 'a', shares: { a: 300 } });
  expect(ledgerDraft({ book, item: solo, meId: 'a', people, foId: 'fo' }).split_mine).toBeUndefined();
  const pay = { kind: 'pay', date: '2026-08-21', currency: 'TWD', rate: 1, amount: 338, payer: 'a', shares: { b: 338 } };
  expect(ledgerDraft({ book, item: pay, meId: 'a', people, foId: 'fo' })).toMatchObject({ type: 'transfer', to_account_id: 'fo', amount: 338 });
  expect(ledgerDraft({ book, item: pay, meId: 'b', people, foId: 'fo' })).toMatchObject({ type: 'transfer', account_id: 'fo', amount: 338 });
});
