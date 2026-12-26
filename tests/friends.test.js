import { test, expect } from 'bun:test';
import { friendBalances, NO_NAME } from '../src/lib/friends.js';

const FO = 'fo';
const x = (id, day, o) => ({ id, occurred_at: `2026-11-${day}T12:00:00Z`, fx_rate: 1, to_fx_rate: 1, ...o });
const lend = (id, day, who, amt) => x(id, day, { type: 'transfer', account_id: 'cash', to_account_id: FO, amount: amt, to_amount: amt, counterparty: who });
const back = (id, day, who, amt) => x(id, day, { type: 'transfer', account_id: FO, to_account_id: 'bank', amount: amt, to_amount: amt, counterparty: who });

test('按人分開算，還清的歸零，沒寫名字另外一組', () => {
  const r = friendBalances([
    lend('1', '01', '小明', 300), lend('2', '02', '小明', 200), back('3', '03', '小明', 500), lend('4', '05', '小明', 120),
    lend('5', '04', '阿華', 1000), back('6', '06', '阿華', 400),
    lend('7', '01', null, 50),
    x('8', '01', { type: 'expense', account_id: 'cash', amount: 99, category_id: 'c' }),
  ], FO);
  expect(r.map((p) => [p.name, p.balance, p.open])).toEqual([['阿華', 600, 1], ['小明', 120, 1], ['代墊 · 11/01', 50, 1]]);
  expect(r[1].txns.map((t) => t.id)).toEqual(['4', '3', '2', '1']);
});

test('直接在朋友欠我帳戶記支出（不用還了）也會扣掉', () => {
  const r = friendBalances([lend('1', '01', '小明', 300), x('2', '02', { type: 'expense', account_id: FO, amount: 300, counterparty: '小明' })], FO);
  expect(r[0].balance).toBe(0);
});

test('沒寫名字的每筆分開，還款先對金額一樣的那筆', () => {
  const l = (id, day, amt, note) => ({ ...lend(id, day, null, amt), note });
  const r = friendBalances([
    l('a', '01', 100, '午餐（代墊）'), l('b', '02', 200, '電影（代墊）'), l('c', '03', 45, ''),
    back('d', '04', null, 200), back('e', '05', null, 30),
  ], FO);
  expect(r.map((p) => [p.name, p.balance])).toEqual([['午餐 · 11/01', 70], ['代墊 · 11/03', 45], ['電影 · 11/02', 0]]);
  expect(r.find((p) => p.key === 'b').txns.map((t) => t.id)).toEqual(['d', 'b']);
});

test('沒寫名字還太多：多的變成我欠（沒寫名字）', () => {
  const r = friendBalances([lend('a', '01', null, 100), back('b', '02', null, 150)], FO);
  expect(r.map((p) => [p.name, p.balance])).toEqual([['代墊 · 11/01', 0], [NO_NAME, -50]]);
});

test('凌晨記的代墊，日期用當地的那一天', () => {
  const at = new Date(2026, 5, 20, 0, 30).toISOString();
  const [x] = friendBalances([{ id: 'n', type: 'transfer', occurred_at: at, account_id: 'c', amount: 50, fx_rate: 1, to_account_id: 'F', to_amount: 50, to_fx_rate: 1, note: '' }], 'F');
  expect(x.name).toBe('代墊 · 06/20');
});
