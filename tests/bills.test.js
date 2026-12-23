import { describe, expect, test } from 'bun:test';
import { TAX_PRESETS, billState, cardOwed, dueBills, expiringPolicies, markPaid, nextDue, taxDue, trend, undoPaid, upcoming, yearly } from '../src/lib/bills.js';
import { guessTaxCats, rulesFor, taxYear } from '../src/lib/taxes.js';
import { inTrip, tripLinks, tripState, tripSummary } from '../src/lib/trips.js';
import { confident, guessCategories } from '../src/lib/guess.js';
import { buildTree } from '../src/lib/categories.js';

const T = '2026-12-23';
const at = (d, h = 12, m = 0) => new Date(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString();
let n = 0; const tx = (o) => ({ id: `t${++n}`, type: 'expense', account_id: 'bank', amount: 100, fx_rate: 1, occurred_at: at(T), category_id: null, ...o });
const cat = (id, name, kind = 'expense', parent_id = null, o = {}) => ({ id, name, kind, parent_id, archived: false, sort_order: 0, system_key: null, created_at: '2026-01-01', ...o });

describe('帳單', () => {
  const b = { id: 'a', kind: 'utility', name: '電費', every: 2, due: '2026-12-31', day: 31, amount: 800 };
  test('下一期：月底不會越來越前面', () => {
    const x = nextDue(b); expect(x).toBe('2027-02-28'); expect(nextDue({ ...b, due: x })).toBe('2027-04-30'); expect(nextDue({ ...b, due: '2027-04-30' })).toBe('2027-06-30');
    expect(nextDue({ ...b, due: '2027-06-30' })).toBe('2027-08-31'); expect(nextDue({ ...b, every: 0 })).toBe(null); expect(nextDue({ ...b, until: '2027-01-31' })).toBe(null);
  });
  test('繳了換下一期、金額帶著；取消會回到那一期', () => {
    const p = markPaid(b, { at: T, amount: 950, tx: 'x' }); expect(p.due).toBe('2027-02-28'); expect(p.amount).toBe(950); expect(p.paid).toEqual([{ due: '2026-12-31', at: T, amount: 950, tx: 'x' }]);
    const p2 = markPaid(p, { at: '2027-02-20', amount: 1000 }); expect(trend(p2)).toEqual({ last: 1000, diff: 50 });
    const u = undoPaid(p); expect(u.due).toBe('2026-12-31'); expect(u.paid).toEqual([]);
    const once = markPaid({ ...b, every: 0 }, { at: T, amount: 1 }); expect(once.ended).toBe(true); expect('ended' in undoPaid(once)).toBe(false);
  });
  test('提醒：到期前、過期會出現；過期太久不煩', () => {
    expect(billState({ ...b, due: '2026-12-27' }, T).state).toBe('wait'); expect(billState({ ...b, due: '2026-12-26' }, T).state).toBe('soon');
    expect(dueBills([{ ...b, due: '2026-12-22' }, { ...b, due: '2026-12-24' }, { ...b, due: '2026-09-01' }, { ...b, due: '2026-12-22', ended: true }], T).map((x) => x.due)).toEqual(['2026-12-22', '2026-12-24']);
  });
  test('稅金：今年過了算明年；還沒開徵算得出幾天後', () => {
    const car = TAX_PRESETS[0]; expect(taxDue(car, T)).toBe('2027-04-30'); expect(taxDue(car, '2026-04-30')).toBe('2026-04-30');
    expect(billState({ kind: 'tax', due: '2027-04-30', open: '04-01' }, '2027-03-30')).toMatchObject({ openIn: 2, state: 'wait' });
    expect(billState({ kind: 'tax', due: '2027-04-30', open: '04-01' }, '2027-04-16')).toMatchObject({ openIn: 0, state: 'soon' });
  });
  test('信用卡：結帳日的欠款，結帳後刷的算下一期，結帳後繳的扣掉', () => {
    const card = { id: 'c', opening_balance: 0 };
    const txns = [tx({ account_id: 'c', amount: 1000, occurred_at: at('2026-12-01') }), tx({ account_id: 'c', amount: 500, occurred_at: at('2026-12-15') }),
      tx({ type: 'transfer', account_id: 'bank', to_account_id: 'c', amount: 300, to_amount: 300, occurred_at: at('2026-12-18') })];
    const g = (o) => cardOwed({ card, txns, due: '2026-12-28', close: 10, today: T, ...o });
    expect(g()).toMatchObject({ amount: 700, closed: true, end: '2026-12-10' });
    expect(g({ close: null }).amount).toBe(1200);
    expect(g({ due: '2027-01-05', close: 20 })).toMatchObject({ amount: 1200, end: '2026-12-20' });
    expect(g({ due: '2027-01-15', close: 28 })).toMatchObject({ closed: false, end: '2026-12-28' });
  });
  test('接下來要付：帳單、固定支出、訂閱排在一起；停掉的不算', () => {
    const accById = new Map([['bank', { id: 'bank', currency: 'TWD' }], ['us', { id: 'us', currency: 'USD' }]]);
    const rule = (o) => ({ id: 'r', name: '房租', type: 'expense', active: true, account_id: 'bank', amount: 5000, interval_unit: 'month', interval_count: 1, start_date: '2026-01-05', next_index: 12, end_date: null, ...o });
    const u = upcoming({ accById, rateOf: () => 32, linked: new Set(['s']),
      bills: [b, { ...b, id: 'w', name: '週期一個月', every: 1, due: '2026-12-24', day: 24 }, { ...b, id: 'z', ended: true }],
      rules: [rule(), rule({ id: 's', name: '影音', account_id: 'us', amount: 10, start_date: '2026-12-10', next_index: 1 }), rule({ id: 'i', type: 'income' }), rule({ id: 'e', end_date: '2026-12-01' })],
      subs: [{ id: 'p', name: '雲端', billing: 'prepaid', end_date: '2026-12-30', amount: 300 }] }, T, 32);
    expect(u.map((x) => [x.date, x.name, x.amount])).toEqual([['2026-12-24', '週期一個月', 800], ['2026-12-30', '雲端 續訂', 300], ['2026-12-31', '電費', 800], ['2027-01-05', '房租', 5000], ['2027-01-10', '影音', 320], ['2027-01-24', '週期一個月', 800]]);
    expect(u[0].bill.id).toBe('w'); expect(u.at(-1).bill).toBe(null);
  });
  test('保單快到期、一年要付多少', () => {
    expect(expiringPolicies([{ kind: 'insurance', until: '2027-01-10' }, { kind: 'insurance', until: '2027-05-10' }, { kind: 'insurance', until: '2026-12-01' }], T).length).toBe(1);
    expect(yearly([{ amount: 100, every: 1 }, { amount: 1200, every: 12 }, { amount: 999, every: 0 }, { amount: 5, every: 1, ended: true }])).toBe(2400);
  });
});

describe('報稅整理', () => {
  const tree = buildTree([cat('sal', '薪水', 'income'), cat('div', '股利', 'income'), cat('sub', '租補', 'income'), cat('ins', '保險'), cat('carins', '機車保險'), cat('doc', '看醫生'), cat('doc2', '牙醫', 'expense', 'doc'), cat('rent', '租費')]);
  test('照名字先猜分類，上層選了下層不重複', () => {
    const g = guessTaxCats(tree); expect(g.salary).toEqual(['sal']); expect(g.medical).toEqual(['doc']); expect(g.insurance).toEqual(['ins']); expect(g.subsidy).toEqual(['sub']);
  });
  test('收入低：不用繳，股利的 8.5% 可以退', () => {
    const r = taxYear({ year: 2026, tree, txns: [tx({ type: 'income', category_id: 'sal', amount: 100000 }), tx({ type: 'income', category_id: 'div', amount: 10000 }), tx({ type: 'income', category_id: 'sal', amount: 9, occurred_at: at('2025-12-31') })] });
    expect(r.rows.salary.sum).toBe(100000); expect(r.taxable).toBe(0); expect(r.credit).toBe(850); expect(r.due).toBe(-850); expect(r.useItemized).toBe(false);
  });
  test('保險費每人上限 24,000、健保和車險分開、房租扣補助、退款扣掉', () => {
    const p1 = tx({ category_id: 'carins', amount: 30000 }); const p2 = tx({ category_id: 'ins', amount: 5000 }); const p3 = tx({ category_id: 'ins', amount: 800 });
    const e = tx({ category_id: 'doc2', amount: 1000 });
    const r = taxYear({ year: 2026, tree, bills: [{ kind: 'insurance', ptype: 'medical', who: '媽媽', paid: [{ tx: p1.id }] }, { kind: 'insurance', ptype: 'car', paid: [{ tx: p2.id }] }, { kind: 'insurance', ptype: 'nhi', paid: [{ tx: p3.id }] }],
      txns: [p1, p2, p3, e, tx({ type: 'income', refund_of: e.id, category_id: 'doc2', amount: 200 }), tx({ category_id: 'rent', amount: 60000 }), tx({ type: 'income', category_id: 'sub', amount: 20000 })] });
    expect(r.insurance).toBe(24000); expect(r.rows.nhi.sum).toBe(800); expect(r.rows.medical.sum).toBe(800); expect(r.rent).toBe(40000); expect(r.itemized).toBe(25600);
  });
  test('手動填的優先；收入高才算出要繳；超過 5% 級距不亂估', () => {
    const base = { year: 2026, tree, txns: [] };
    expect(taxYear({ ...base, tax: { manual: { 2026: { salary: 600000 } } } })).toMatchObject({ taxable: 136000, due: 6800 });
    expect(taxYear({ ...base, tax: { manual: { 2026: { salary: 2000000 } } } }).due).toBe(null);
    expect(rulesFor(2026)).toMatchObject({ standard: 136000, guessed: false }); expect(rulesFor(2028)).toMatchObject({ year: 2026, guessed: true });
  });
});

describe('旅行', () => {
  const tree = buildTree([cat('food', '飲食'), cat('lunch', '午餐', 'expense', 'food'), cat('go', '交通')]);
  const trip = { id: 'x', name: '日本', from: '2026-08-17', to: '2026-08-20', budget: 10000 };
  const fly = tx({ category_id: 'go', amount: 6000, occurred_at: at('2026-06-01') });
  const a = tx({ category_id: 'lunch', amount: 1000, fx_rate: 0.2, occurred_at: at('2026-08-17', 0, 5) }); const c = tx({ category_id: 'lunch', amount: 400, occurred_at: at('2026-08-20', 23, 50) });
  const skip = tx({ category_id: 'go', amount: 99, occurred_at: at('2026-08-18') });
  test('期間內自動算、先買的加進來、不相關的拿掉、換成台幣', () => {
    const t = { ...trip, add: [fly.id], skip: [skip.id] };
    const s = tripSummary(t, [fly, a, c, skip, tx({ type: 'income', occurred_at: at('2026-08-18') }), tx({ occurred_at: at('2026-08-21') })], tree, T);
    expect(s).toMatchObject({ total: 6600, before: 6000, on: 600, perDay: 150, left: 3400 }); expect(s.cats.map((x) => [x.name, x.total])).toEqual([['交通', 6000], ['飲食', 600]]); expect(s.days.map((x) => x.total)).toEqual([200, 0, 0, 400]);
    expect(inTrip(t, skip)).toBe(false);
  });
  test('接了分帳本：那本的不管哪天都算，還沒記進來的先加進總額', () => {
    const hotel = tx({ category_id: 'go', amount: 3000, group_id: 'h', occurred_at: at('2026-05-01') });
    const links = tripLinks({ splitBooks: [{ token: 'T', rec: ['h'], sig: { z: '1' } }] }, { ...trip, book: 'T' });
    expect([...links]).toEqual(['h', 'z']); expect(tripLinks({}, trip)).toBe(null);
    const lent = tx({ type: 'transfer', source: 'split', account_id: 'bank', to_account_id: 'fo', amount: 3000, to_amount: 3000, group_id: 'h', occurred_at: at('2026-05-01') });
    expect(tripSummary({ ...trip, book: 'T' }, [hotel, lent, { ...a, account_id: 'cash' }], tree, T, { links, foId: 'fo' }).pays).toEqual([{ id: 'bank', total: 6000 }, { id: 'cash', total: 200 }]);
    expect(tripSummary({ ...trip, book: 'T' }, [hotel, a], tree, T, { links, pending: 500 })).toMatchObject({ total: 3700, before: 3000, on: 200, pending: 500, perDay: 175 });
  });
  test('狀態', () => { expect(tripState(trip, '2026-08-15')).toEqual({ s: 'before', n: 2 }); expect(tripState(trip, '2026-08-18')).toEqual({ s: 'now', n: 2 }); expect(tripState(trip, T).s).toBe('after'); });
});

describe('猜分類', () => {
  const tree = buildTree([cat('b', '早餐'), cat('l', '午餐'), cat('d', '晚餐'), cat('k', '飲料'), cat('g', '加油'), cat('w', '薪水', 'income')]);
  const day = (i) => new Date(new Date(`${T}T00:00:00`).getTime() - i * 864e5).toLocaleDateString('sv');
  const hist = Array.from({ length: 20 }, (_, i) => [tx({ category_id: 'l', amount: 90 + i, occurred_at: at(day(i), 12, 10) }), tx({ category_id: 'd', amount: 110 + i, occurred_at: at(day(i), 18, 20) }), ...(i % 3 ? [] : [tx({ category_id: 'k', amount: 30, occurred_at: at(day(i), 12, 40) })]), ...(i % 7 ? [] : [tx({ category_id: 'g', amount: 150, occurred_at: at(day(i), 18, 0) })])]).flat();
  const g = (h, amount, txns = hist) => guessCategories({ txns, tree, at: new Date(`${T}T${h}:00`), amount });
  test('中午是午餐、傍晚是晚餐；中午 30 元是飲料', () => {
    expect(g('12:20')[0].id).toBe('l'); expect(g('18:30')[0].id).toBe('d'); expect(g('12:30', 30)[0].id).toBe('k'); expect(confident(g('12:20', 95))).toBe(true);
  });
  test('沒有紀錄：照時間猜三餐；收入不會猜成支出', () => {
    expect(g('08:00', null, [])[0].id).toBe('b'); expect(guessCategories({ txns: hist, tree, type: 'income', at: new Date() })).toEqual([]);
  });
  test('只有匯入的舊帳（沒有時間）也不會壞', () => { expect(g('12:00', 100, [tx({ category_id: 'g', amount: 100, occurred_at: at(T, 0, 0) })]).length).toBeGreaterThan(0); });
});

test('刷卡付的固定支出標出來：現金這個月不會少', () => {
  const accById = new Map([['c', { id: 'c', type: 'credit_card', currency: 'TWD' }], ['b', { id: 'b', type: 'bank', currency: 'TWD' }]]);
  const rule = (id, account_id) => ({ id, name: id, active: true, type: 'expense', account_id, amount: 100, start_date: '2026-03-05', next_index: 0, interval_unit: 'month', interval_n: 1 });
  const list = upcoming({ bills: [], rules: [rule('影音', 'c'), rule('房租', 'b')], accById }, '2026-03-01');
  expect(list.map((x) => [x.name, !!x.onCard])).toEqual(expect.arrayContaining([['影音', true], ['房租', false]]));
});
