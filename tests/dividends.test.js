import { describe, expect, test } from 'bun:test';
import { dividendPlan, grossOf, sharesBefore } from '../src/lib/dividends.js';

const T = '2026-12-23';
const tr = (o) => ({ brokerage_account_id: 'brokerA-1', market: 'TW', symbol: '9999', name: '測試', side: 'buy', trade_date: '2026-10-01', shares: 1000, settlement_account_id: null, ...o });
const ev = (o) => ({ market: 'TW', symbol: '9999', ex_date: '2026-11-20', pay_date: '2026-12-20', cash: 2, stock: 0, ...o });
const plan = (o) => dividendPlan({ events: [ev()], trades: [tr()], today: T, ...o });

describe('台股股利', () => {
  test('股數：除息日當天買的不算、當天賣的還算', () => {
    const t = [tr(), tr({ trade_date: '2026-11-20', shares: 500 }), tr({ trade_date: '2026-11-20', side: 'sell', shares: 300 }), tr({ trade_date: '2026-11-19', side: 'sell', shares: 100 })];
    expect(sharesBefore(t, '2026-11-20')).toBe(900); expect(grossOf(1000, 7.00000137)).toBe(7000); expect(grossOf(1000, 0.072)).toBe(72); expect(grossOf(33, 0.866)).toBe(28);
  });
  test('發放日到了：扣匯費；還沒到的放接下來', () => {
    const r = plan({ events: [ev(), ev({ ex_date: '2026-12-16', pay_date: '2027-01-13', cash: 0.072 })] });
    expect(r.due[0]).toMatchObject({ gross: 2000, wire: 10, nhi: 0, net: 1990, shares: 1000, pay_date: '2026-12-20' }); expect(r.next.map((x) => x.net)).toEqual([62]);
  });
  test('滿 2 萬扣二代健保', () => { expect(plan({ trades: [tr({ shares: 10000 })] }).due[0]).toMatchObject({ gross: 20000, nhi: 422, net: 19568 }); });
  test('除息前賣光了沒有；除息後才賣光的還是會發', () => {
    expect(plan({ trades: [tr(), tr({ side: 'sell', trade_date: '2026-11-19' })] }).due).toEqual([]);
    expect(plan({ trades: [tr(), tr({ side: 'sell', trade_date: '2026-11-25' })] }).due.length).toBe(1);
  });
  test('記過、跳過、太久以前、沒公告發放日的都不出現', () => {
    const div = { market: 'TW', symbol: '9999', brokerage_account_id: 'brokerA-1', pay_date: '2026-12-22', withholding: 0, transaction_id: 'x' };
    expect(plan({ dividends: [div] }).due).toEqual([]);
    expect(plan({ skip: [plan().due[0].key] }).due).toEqual([]);
    expect(plan({ events: [ev({ pay_date: '2026-11-22' })] }).due).toEqual([]); expect(plan({ events: [ev({ pay_date: null })] }).due).toEqual([]);
    expect(plan({ trades: [tr({ market: 'US' })] }).due).toEqual([]);
  });
  test('用別的方式記過的股利收入（同時間、名稱或金額對得上）不重複提醒', () => {
    const tx = (o) => ({ id: 't', type: 'income', source: 'manual', category_id: 'div', occurred_at: '2026-12-21T04:00:00Z', amount: 500, note: '', ...o });
    expect(plan({ dividendCats: new Set(['div']), txns: [tx({ amount: 2000 })] }).due).toEqual([]); expect(plan({ dividendCats: new Set(['div']), txns: [tx({ note: '測試股利' })] }).due).toEqual([]);
    expect(plan({ dividendCats: new Set(['div']), txns: [tx()] }).due.length).toBe(1); expect(plan({ dividendCats: new Set(['div']), txns: [tx({ amount: 2000, category_id: 'z' })] }).due.length).toBe(1);
  });
  test('匯費和入帳帳戶記住上次那檔的；第一次用設定的交割戶', () => {
    const div = { market: 'TW', symbol: '9999', brokerage_account_id: 'brokerA-1', pay_date: '2026-06-22', withholding: 0, transaction_id: 'x' };
    expect(plan({ dividends: [div], txns: [{ id: 'x', type: 'income', source: 'dividend', account_id: 'post', occurred_at: '2026-06-22T00:00:00Z', amount: 1 }], settlement: 'bank' }).due[0]).toMatchObject({ wire: 0, net: 2000, deposit_account_id: 'post' });
    expect(plan({ settlement: 'bank' }).due[0].deposit_account_id).toBe('bank');
    expect(plan({ trades: [tr({ settlement_account_id: 'old' })] }).due[0].deposit_account_id).toBe('old'); expect(plan().due[0].deposit_account_id).toBe(null);
  });
  test('從以前自己記的實拿金額學匯費', () => {
    const events = [ev({ ex_date: '2026-09-16', pay_date: '2026-10-08', cash: 0.4 }), ev()];
    const txns = [{ id: 'a', type: 'income', source: 'cw_import', category_id: 'div', occurred_at: '2026-10-10T00:00:00Z', amount: 395, note: '' }];
    expect(plan({ events, txns, trades: [tr({ trade_date: '2026-01-01' })], dividendCats: new Set(['div']) }).due[0]).toMatchObject({ gross: 2000, wire: 5, net: 1995 });
  });
  test('兩個證券戶分開算；配股告訴你幾股', () => {
    expect(plan({ trades: [tr(), tr({ brokerage_account_id: 'brokerB-2', shares: 500 })] }).due.map((x) => x.gross).sort()).toEqual([1000, 2000]);
    expect(plan({ events: [ev({ stock: 1 })] }).due[0].bonus).toBe(100);
  });
});
