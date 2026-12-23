// 對帳：同一批帳，首頁、報表、趨勢、預算、年度回顧、帳戶餘額、淨資產算出來要一致。用亂數產生各種組合
import { expect, test } from 'bun:test';
import { buildSplit, categoryBreakdown, computeBalances, monthlyTrend, netWorth, netWorthSeries, statView, summarize, twdOf } from '../src/lib/ledger.js';
import { buildTree } from '../src/lib/categories.js';
import { spending } from '../src/lib/budget.js';
import { yearReview } from '../src/lib/review.js';
import { monthRange } from '../src/lib/dates.js';

const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
function book(seed) {
  const r = rng(seed); const pick = (a) => a[Math.floor(r() * a.length)]; let n = 0; const id = () => `t${++n}`;
  const accounts = [['cash', 'TWD'], ['bank', 'TWD'], ['credit_card', 'TWD'], ['friends_owe', 'TWD'], ['bank', 'USD']].map(([type, currency], i) => ({ id: `a${i}`, name: `a${i}`, type, currency, opening_balance: Math.floor(r() * 5000), hidden: i === 1 && r() < 0.3, sort_order: i }));
  const cat = (cid, kind, parent_id = null, system_key = null) => ({ id: cid, kind, parent_id, name: cid, archived: false, sort_order: 0, system_key });
  const categories = [cat('food', 'expense'), cat('lunch', 'expense', 'food'), cat('deep', 'expense', 'lunch'), cat('go', 'expense'), cat('job', 'income'), cat('pay', 'income', 'job'), cat('misc', 'income')];
  const txns = []; const day = () => new Date(2026, Math.floor(r() * 12), 1 + Math.floor(r() * 31), Math.floor(r() * 24), Math.floor(r() * 60)).toISOString();
  const money = () => Math.round(r() * 300000) / 100;
  for (let i = 0; i < 160; i++) {
    const k = r(); const acc = pick(accounts.filter((a) => a.type !== 'friends_owe')); const fx = acc.currency === 'TWD' ? 1 : 30 + r() * 3;
    const base = { id: id(), occurred_at: day(), account_id: acc.id, amount: money() + 0.01, fx_rate: fx, is_exception: false, note: '' };
    if (k < 0.55) txns.push({ ...base, type: 'expense', category_id: pick(['food', 'lunch', 'deep', 'go']), is_exception: r() < 0.15, spread_months: r() < 0.1 ? 2 + Math.floor(r() * 11) : null });
    else if (k < 0.7) txns.push({ ...base, type: 'income', category_id: pick(['job', 'pay', 'misc']) });
    else if (k < 0.8) { const to = pick(accounts.filter((a) => a.id !== acc.id)); const f2 = to.currency === 'TWD' ? 1 : 31; txns.push({ ...base, type: 'transfer', category_id: null, to_account_id: to.id, to_fx_rate: f2, to_amount: Math.round(base.amount * fx / f2 * 100) / 100 }); }
    else if (k < 0.9) txns.push(...buildSplit({ accountId: acc.id, total: base.amount, mine: Math.round(base.amount * r() * 100) / 100, categoryId: 'lunch', occurredAt: base.occurred_at, friendsOweId: 'a3', fxRate: fx }));
    else { const o = txns.filter((t) => t.type === 'expense' && !t.spread_months); if (o.length) { const x = pick(o); txns.push({ ...base, type: 'income', category_id: x.category_id, refund_of: x.id, account_id: x.account_id, fx_rate: x.fx_rate, amount: Math.round(x.amount * r() * 100) / 100 + 0.01 }); } }
  }
  return { accounts, accById: new Map(accounts.map((a) => [a.id, a])), tree: buildTree(categories), txns };
}
const near = (a, b, e = 0.06) => expect(Math.abs(a - b)).toBeLessThanOrEqual(e);
const sum = (rows) => rows.reduce((x, r) => x + r.total, 0);

test('200 本亂數帳本：每一頁的數字都對得起來', () => {
  const keys = Array.from({ length: 24 }, (_, i) => `${2026 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`);
  for (let seed = 1; seed <= 200; seed++) {
    const b = book(seed); const stat = statView(b.txns); const Y = { from: new Date(2026, 0, 1), to: new Date(2027, 0, 1) }; const all = { from: new Date(2026, 0, 1), to: new Date(2028, 0, 1) };
    for (const inc of [true, false, 'only']) {
      const y = summarize(stat, b.accById, { ...all, includeExceptions: inc }); const m = monthlyTrend(stat, b.accById, keys, inc);
      near(m.reduce((x, k) => x + k.expense, 0), y.expense, 0.2); near(m.reduce((x, k) => x + k.income, 0), y.income, 0.2);
      for (const kind of ['expense', 'income']) near(sum(categoryBreakdown({ txns: stat, tree: b.tree, accById: b.accById, kind, ...all, includeExceptions: inc })), y[kind], 0.1);
      const top = categoryBreakdown({ txns: stat, tree: b.tree, accById: b.accById, kind: 'expense', ...all, includeExceptions: inc }).find((x) => x.id === 'food')?.total ?? 0;
      near(sum(categoryBreakdown({ txns: stat, tree: b.tree, accById: b.accById, kind: 'expense', ...all, includeExceptions: inc, parentId: 'food' })), top);
    }
    const yr = yearReview({ txns: stat, accById: b.accById, tree: b.tree }, 2026, '2026-12'); const s = summarize(stat, b.accById, Y);
    near(yr.expense, s.expense); near(yr.income, s.income);
    for (const k of ['2026-03', '2026-11']) { const p = spending({ txns: stat, accById: b.accById, tree: b.tree, ...monthRange(k) }); near(p.normal, summarize(stat, b.accById, { ...monthRange(k), includeExceptions: false }).expense); near(p.normal + p.exception, summarize(stat, b.accById, monthRange(k)).expense); near([...p.byRoot.values()].reduce((x, v) => x + v, 0), p.normal); }
    // 平攤、退款不會讓總額變多或變少
    const raw = b.txns.reduce((x, t) => x + (t.type === 'transfer' ? 0 : t.refund_of ? twdOf(t) : t.type === 'income' ? twdOf(t) : -twdOf(t)), 0);
    near(summarize(stat, b.accById, { from: new Date(0), to: new Date(2040, 0, 1) }).net, raw, 0.2);
    // 台幣帳戶：餘額＝期初＋流水，走勢最後一點＝現在的淨資產
    const bal = computeBalances(b.accounts, b.txns, null); const fx = { latest: (c) => (c === 'TWD' ? 1 : 31), rateOn: (c) => (c === 'TWD' ? 1 : 31) };
    const now = netWorth({ accounts: b.accounts, balances: bal, fx }); const line = netWorthSeries({ accounts: b.accounts, txns: b.txns, monthKeys: ['2027-01'], fx, now: new Date(2027, 0, 31) });
    near(now.total, line[0].total);
  }
});
