// 測試用的假帳本：全部是亂數產生的，沒有真人資料
import { randomUUID } from 'node:crypto';

export const UID = '11111111-1111-4111-8111-111111111111';
export function makeDb({ txns = 300 } = {}) {
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const now = Date.now(); const iso = (ms) => new Date(ms).toISOString(); const day = (n) => new Date(now + n * 864e5).toLocaleDateString('sv');
  const C = iso(now - 30 * 864e5);
  const acc = [['現金', 'cash', 'TWD'], ['銀行', 'bank', 'TWD'], ['信用卡', 'credit_card', 'TWD'], ['應收款', 'friends_owe', 'TWD'], ['證券戶', 'brokerage', 'TWD'], ['外幣', 'bank', 'USD']]
    .map(([name, type, currency], i) => ({ id: randomUUID(), user_id: UID, name, type, currency, icon: null, opening_balance: 1000, hidden: false, sort_order: i, system_key: type === 'friends_owe' ? 'friends_owe' : null, created_at: C, foreign_fee_pct: null, card_keys: [], enc: null }));
  const cats = []; const cat = (name, kind, parent_id = null, system_key = null) => { const r = { id: randomUUID(), user_id: UID, parent_id, kind, name, archived: false, sort_order: cats.length, system_key, created_at: C, icon: null, enc: null }; cats.push(r); return r.id; };
  const food = cat('飲食', 'expense'); const go = cat('交通', 'expense'); const other = cat('其他支出', 'expense', null, 'other_expense'); const work = cat('工作收入', 'income'); const inv = cat('投資收入', 'income');
  const leaf = [cat('午餐', 'expense', food), cat('晚餐', 'expense', food), cat('飲料', 'expense', food), cat('捷運', 'expense', go), cat('旅遊', 'expense', go)];
  cat('手續費', 'expense', other, 'fee'); cat('股票虧損', 'expense', other, 'stock_loss'); cat('股利', 'income', inv, 'dividend'); cat('股票獲利', 'income', inv, 'stock_gain'); cat('其他收入', 'income', null, 'other_income');
  const pay = cat('薪水', 'income', work);
  const transactions = Array.from({ length: txns }, (_, i) => {
    const income = rnd() > 0.93; const r = { id: randomUUID(), user_id: UID, type: income ? 'income' : 'expense', occurred_at: iso(now - (10 + rnd() * 120 * 1440) * 60000), account_id: pick(acc.slice(0, 3)).id, amount: 20 + Math.floor(rnd() * 800), fx_rate: 1, to_account_id: null, to_amount: null, to_fx_rate: null, category_id: income ? pay : pick(leaf), note: '', is_exception: false, parent_id: null, group_id: null, source: 'manual', pending_item_id: null, created_at: C, updated_at: iso(now - i * 60000), counterparty: null, orig_currency: null, orig_amount: null, spread_months: null, refund_of: null, enc: null };
    return r;
  });
  const stock_trades = [{ id: randomUUID(), user_id: UID, brokerage_account_id: acc[4].id, market: 'TW', symbol: '9999', name: '測試股', kind: 'stock', side: 'opening', trade_date: day(-200), settle_date: null, shares: 1000, price: 50, fee: 0, tax: 0, currency: 'TWD', settlement_account_id: null, settle_amount: null, settlement_txn_id: null, pnl_txn_id: null, order_no: null, pending_item_id: null, note: '', created_at: C, enc: null }];
  return {
    profiles: [{ user_id: UID, settings: { onboardingDone: true, onboarding: 'done', tipsOff: true, defaultAccountId: acc[1].id }, created_at: C, enc: null }],
    accounts: acc, categories: cats, transactions, stock_trades,
    stock_prices: [{ market: 'TW', symbol: '9999', price_date: day(-1), close: 60, name: '測試股', updated_at: null }],
    dividend_events: [{ market: 'TW', symbol: '9999', ex_date: day(-30), pay_date: day(-1), cash: 2, stock: 0 }],
    fx_rates: ['USD', 'JPY'].map((currency) => ({ currency, rate_date: day(-1), rate: currency === 'USD' ? 32 : 0.2, updated_at: null })),
  };
}
