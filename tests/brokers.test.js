import { describe, expect, test } from 'bun:test';
import { BROKERS, brokerOf, brokerPatch, guessDiscount, toZhe } from '../src/lib/brokers.js';
import { settleDays } from '../src/lib/stocks.js';
import { DEFAULT_SETTINGS } from '../src/lib/defaults.js';

const tr = (fee, amount, o = {}) => ({ market: 'TW', side: 'buy', trade_date: '2026-10-01', shares: 1000, price: amount / 1000, fee, ...o });
describe('券商手續費', () => {
  test('選券商帶入折扣和最低手續費；數字一樣就認得是哪一家', () => {
    expect(brokerPatch(BROKERS[0])).toEqual({ broker: 'cathay', feeDiscount: 0.28, minFeeLot: 1, minFeeOdd: 1 });
    expect(brokerOf({ feeDiscount: 0.28, minFeeLot: 1, minFeeOdd: 1 })).toBe('cathay');
    expect(brokerOf({ broker: 'cathay', feeDiscount: 0.3, minFeeLot: 1, minFeeOdd: 1 })).toBe('cathay');
    expect(brokerOf({ broker: 'other', feeDiscount: 0.28, minFeeLot: 1, minFeeOdd: 1 })).toBe('other');
    expect(brokerOf(DEFAULT_SETTINGS)).toBe(null);
    expect([0.28, 0.6, 1, 0.168].map(toZhe)).toEqual(['2.8', '6', '10', '1.68']);
  });
  test('從成交推算折數：至少 3 筆、低於門檻的不算、先收全額的不建議', () => {
    const at = (d) => (amt) => tr(Math.floor(amt * 0.001425 * d), amt);
    expect(guessDiscount([100000, 80000, 250000].map(at(0.28)))).toBe(0.28);
    expect(guessDiscount([100000, 80000, 250000].map(at(0.6)))).toBe(0.6);
    expect(guessDiscount([100000, 80000].map(at(0.28)))).toBe(null);
    expect(guessDiscount([tr(1, 500), tr(20, 5000), tr(20, 3000), tr(1, 900)])).toBe(null);
    expect(guessDiscount([100000, 80000, 250000].map(at(1)))).toBe(null);
    expect(guessDiscount([100000, 80000, 250000].map((a) => ({ ...at(0.28)(a), market: 'US' })))).toBe(null);
  });
  test('交割天數：台股 T+2；美股買進 T+1、賣出 T+2，分開設定', () => {
    expect(settleDays('TW', 'sell', DEFAULT_SETTINGS)).toBe(2);
    expect(settleDays('US', 'buy', DEFAULT_SETTINGS)).toBe(1);
    expect(settleDays('US', 'sell', DEFAULT_SETTINGS)).toBe(2);
    expect(settleDays('US', 'sell', { usSettleDays: 1, usSellDays: 3 })).toBe(3);
  });
});
