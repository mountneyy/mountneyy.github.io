// 分帳群組：淨額、結算建議、記進帳本的交易
import { describe, expect, test } from 'bun:test';
import { ME, checkExpense, expenseRows, groupNets, settleRow, settleSuggestions } from '../src/lib/groups.js';
import { friendBalances } from '../src/lib/friends.js';

const g = {
  id: 'g', name: '東京', members: [ME, '小明', '小華'],
  expenses: [
    { id: 'e1', payer: ME, amount: 900, shares: { [ME]: 300, 小明: 300, 小華: 300 }, desc: '晚餐' },
    { id: 'e2', payer: '小明', amount: 600, shares: { [ME]: 200, 小明: 200, 小華: 200 }, desc: '車票' },
  ],
  settles: [],
};
let n = 0; const uid = () => `id${++n}`;

describe('群組', () => {
  test('淨額', () => {
    expect(groupNets(g)).toEqual({ [ME]: 400, 小明: 100, 小華: -500 });
  });
  test('結算建議：最少轉帳', () => {
    expect(settleSuggestions(groupNets(g))).toEqual([{ from: '小華', to: ME, amount: 400 }, { from: '小華', to: '小明', amount: 100 }]);
  });
  test('檢查金額', () => {
    expect(checkExpense({ amount: 100, payer: ME, shares: { [ME]: 50, 小明: 40 } })).toContain('不一樣');
    expect(checkExpense({ amount: 100, payer: ME, shares: { [ME]: 50, 小明: 50 } })).toBe(null);
  });
  test('記進帳本後，應收款裡群組的餘額＝我的淨額', () => {
    const rows = [
      ...expenseRows({ group: g, exp: g.expenses[0], accountId: 'cash', categoryId: 'food', foId: 'fo', uid, at: 't' }),
      ...expenseRows({ group: g, exp: g.expenses[1], accountId: 'cash', categoryId: 'traffic', foId: 'fo', uid, at: 't' }),
    ];
    expect(rows.map((r) => [r.type, r.account_id, r.amount])).toEqual([['expense', 'cash', 300], ['transfer', 'cash', 600], ['expense', 'fo', 200]]);
    const bal = friendBalances(rows.map((r) => ({ ...r, occurred_at: '2026-12-01T00:00:00Z' })), 'fo').find((p) => p.name === '東京').balance;
    expect(bal).toBe(400);
    const s = settleRow({ group: g, settle: { id: 's1', from: '小華', to: ME, amount: 400 }, accountId: 'cash', foId: 'fo', uid, at: 't' });
    expect([s.account_id, s.to_account_id, s.amount]).toEqual(['fo', 'cash', 400]);
    const after = friendBalances([...rows, s].map((r) => ({ ...r, occurred_at: '2026-12-01T00:00:00Z' })), 'fo').find((p) => p.name === '東京').balance;
    expect(after).toBe(0);
    expect(settleRow({ group: g, settle: { id: 's2', from: '小華', to: '小明', amount: 100 }, accountId: 'cash', foId: 'fo', uid, at: 't' })).toBe(null);
  });
});
