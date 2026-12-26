// 刷卡通知跟固定收支是同一筆就不要記兩次。資料都是假的。
import { describe, expect, test } from 'bun:test';
import { matchRecurring, recurringMaybeDone } from '../src/lib/cardMatch.js';

const at = (d, h = 12, m = 0) => new Date(2026, 11, d, h, m).toISOString();
const base = {
  settings: {}, accounts: [{ id: 'card', currency: 'TWD' }], categories: [{ id: 'mus', name: '音樂' }], transactions: [],
  recurring_rules: [{ id: 'r', name: 'Spotify 家庭', note: '', type: 'expense', account_id: 'card', category_id: 'mus', amount: 77, interval_unit: 'month', interval_count: 1, start_date: '2026-11-26', next_index: 2, active: true }],
  pending_items: [{ id: 'i', source: 'recurring', recurring_id: 'r', occurrence_index: 1, due_date: '2026-12-26', status: 'confirmed' }],
};
const card = (o = {}) => ({ id: 'c', source: 'card', payload: { at: at(27, 0, 51), amount: 77, currency: 'TWD', merchant: 'PAYPAL *SPOTIFY', account_id: 'card', ...o } });

describe('刷卡對固定收支', () => {
  test('隔天凌晨才扣款也認得', () => expect(matchRecurring(card(), base)).toMatchObject({ sure: true, date: '2026-12-26', k: 1, diff: false }));
  test('只有金額一樣：問，不自動', () => expect(matchRecurring(card({ merchant: '便利商店' }), base)).toMatchObject({ sure: false }));
  test('以前按過同一筆的店：自動', () => expect(matchRecurring(card({ merchant: '某公司' }), { ...base, settings: { cardRules: { 某公司: { rule: 'r', last: '2026-11-26' } } } })).toMatchObject({ sure: true }));
  test('那一次已經併過：第二筆是真的消費', () => expect(matchRecurring(card(), { ...base, settings: { cardRules: { PAYPALSPOTIFY: { rule: 'r', last: '2026-12-26' } } } })).toBeNull());
  test('超過三天、別張卡、那次被跳過都不算', () => {
    expect(matchRecurring(card({ at: at(30) }), base)).toBeNull();
    expect(matchRecurring(card({ account_id: 'other' }), base)).toBeNull();
    expect(matchRecurring(card(), { ...base, pending_items: [{ ...base.pending_items[0], status: 'skipped' }] })).toBeNull();
  });
  test('名稱對、金額差一點：問', () => { expect(matchRecurring(card({ amount: 80 }), base)).toMatchObject({ sure: false, diff: true }); expect(matchRecurring(card({ amount: 200 }), base)).toBeNull(); });
  test('比預定日早扣款', () => expect(matchRecurring(card({ at: at(24) }), { ...base, recurring_rules: [{ ...base.recurring_rules[0], next_index: 1 }], pending_items: [] })).toMatchObject({ sure: true, item: null, k: 1 }));
  test('固定收支到期，但先手動記過', () => {
    const p = { ...base.pending_items[0], status: 'pending' }; const x = { type: 'expense', source: 'manual', account_id: 'card', amount: 77, category_id: 'mus', occurred_at: at(25) };
    expect(recurringMaybeDone(p, { ...base, transactions: [x] })).toBe(true); expect(recurringMaybeDone(p, { ...base, transactions: [{ ...x, category_id: 'food', note: '午餐' }] })).toBe(false);
  });
});
