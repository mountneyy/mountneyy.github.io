// 信件送來的電子發票：只留沒記到的現金。店名、號碼、金額都是假的
import { describe, expect, test } from 'bun:test';
import { looksCash, readInvoice, sortInvoices } from '../src/lib/invoiceInbox.js';

const C = [['F', '飲食'], ['l', '午餐', 'F'], ['k', '飲料', 'F']];
const byId = new Map(C.map(([id, name, parent_id = null]) => [id, { id, name, parent_id, kind: 'expense', archived: false, children: [] }])); byId.forEach((c) => byId.get(c.parent_id)?.children.push(c));
const tw = (s) => new Date(`${s}+08:00`).toISOString(); let k = 0;
const inv = (no, at, amount, merchant, items, flags = 't', o = {}) => ({ id: `p${no}`, source: 'email', status: 'pending', due_date: at.slice(0, 10), payload: { bank: 'einvoice', amount, at: tw(at), merchant, card: '12345678', subject: `AB1234567${no}|${flags}|${items}`, ...o } });
const tx = (at, amount, o = {}) => ({ id: `${String(++k).padStart(8, '0')}-x`, type: 'expense', occurred_at: tw(at), account_id: 'b', amount, fx_rate: 1, category_id: 'l', note: '', group_id: null, parent_id: null, refund_of: null, ...o });
const base = { tree: { byId }, friendsOweId: 'fo', accounts: [{ id: 'b', type: 'bank', currency: 'TWD' }, { id: 'h', type: 'cash', hidden: true, currency: 'TWD' }, { id: 'c', type: 'cash', currency: 'TWD' }] };
const run = (pending, transactions = [], o = {}) => sortInvoices(pending, { ...base, transactions, ...o });

describe('讀機器人送來的發票', () => {
  test('號碼、旗標、品項', () => {
    const v = readInvoice(inv(1, '2026-03-05T12:00:00', 40, '某店', '紅茶=30|A=B=10', 'tc'));
    expect([v.no, v.timed, v.cashless, v.total, v.items.map((i) => [i.name, i.sub])]).toEqual(['AB12345671', true, true, 40, [['紅茶', 30], ['A=B', 10]]]);
    expect(readInvoice({ id: 'z', payload: { amount: 5, at: tw('2026-03-05T00:00:00') } }).no).toBe('z');
  });
  test('線上扣款、帳單、發票寫了刷卡的不像現金', () => {
    const v = (m, i, f) => looksCash(readInvoice(inv(1, '2026-03-05T12:00:00', 40, m, i, f)));
    expect([v('小吃店', '乾麵=40'), v('統一超商股份有限公司', '飯糰=40'), v('某某電信股份有限公司', '月租費=40'), v('Google Asia Pacific Pte Ltd', 'YouTube=40'), v('漢堡店', '套餐=40|付款:LINE PAY=0'), v('漢堡店', '套餐=40', 'tc')]).toEqual([true, true, false, false, false, false]);
  });
});

describe('篩選', () => {
  test('漏記的現金才留下，帶好現金帳戶、分類、備註；其他類型的待確認不動', () => {
    const other = { id: 'r', source: 'recurring', due_date: '2026-03-01', payload: {} };
    const r = run([other, inv(1, '2026-03-05T12:00:00', 25, '好茶有限公司', '冰綠茶=25'), inv(2, '2026-03-05T13:00:00', 588, '某某電信', '月租費=588')]);
    expect(r.pending.map((p) => p.id)).toEqual(['r', 'p1']); const x = r.pending[1].payload;
    expect([x.account_id, x.category_id, x.note, x.merchant]).toEqual(['c', 'k', '好茶・冰綠茶', '好茶']); expect(r.done.map((d) => [d.p.id, d.txn, d.note])).toEqual([['p2', null, null]]);
  });
  test('記過的自己收掉並補品項；自己打的備註不動；各付一半的不問', () => {
    const t = [tx('2026-03-05T12:01:00', 60, { note: '餐飲' }), tx('2026-03-05T18:00:00', 90, { note: '自己打的' }), tx('2026-03-05T19:00:00', 500)];
    const r = run([inv(1, '2026-03-05T12:00:00', 60, '麵店', '乾麵=60'), inv(2, '2026-03-05T18:00:00', 90, '麵店', '湯麵=90'), inv(3, '2026-03-05T12:00:00', 1000, '餐廳', '餐=1000', '')], t);
    expect(r.pending).toEqual([]); expect(r.done.map((d) => [d.p.id, d.note])).toEqual([['p1', '麵店・乾麵'], ['p2', null], ['p3', null]]);
  });
  test('刷卡那筆還沒確認：不重複問，也先不收掉；設定不列出的店收掉；已經用這筆記好的不再處理', () => {
    const card = { id: 'q', source: 'card', due_date: '2026-03-05', payload: { amount: 60, at: tw('2026-03-05T12:01:00'), account_id: 'b' } };
    const r = run([card, inv(1, '2026-03-05T12:00:00', 60, '麵店', '乾麵=60')]); expect([r.pending, r.done]).toEqual([[card], []]);
    expect(run([inv(1, '2026-03-05T12:00:00', 60, '麵店', '乾麵=60')], [], { settings: { invoiceMuted: ['麵店'] } }).done.length).toBe(1);
    expect(run([inv(1, '2026-03-05T12:00:00', 60, '麵店', '乾麵=60')], [tx('2026-03-05T12:00:00', 55, { pending_item_id: 'p1' })])).toEqual({ pending: [], done: [] });
  });
});
