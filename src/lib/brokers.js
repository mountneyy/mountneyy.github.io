// 券商手續費：選券商就帶入常見的電子下單條件；有成交紀錄的人，改用自己的紀錄推算（最準）
/** discount 0.28＝2.8 折；lot／odd＝整股、零股最低手續費。各家優惠會變，畫面上要請使用者對一下 */
export const BROKERS = [
  { key: 'cathay', name: '國泰證券', discount: 0.28, lot: 1, odd: 1 },
  { key: 'sinopac', name: '永豐大戶投', discount: 0.2, lot: 1, odd: 1 },
  { key: 'fubon', name: '富邦證券', discount: 0.18, lot: 20, odd: 1 },
  { key: 'yuanta', name: '元大證券', discount: 0.6, lot: 20, odd: 1 },
  { key: 'skis', name: '新光證券', discount: 0.28, lot: 20, odd: 1 },
];
export const brokerPatch = (b) => ({ broker: b.key, feeDiscount: b.discount, minFeeLot: b.lot, minFeeOdd: b.odd });
/** 目前選的券商。沒選過、但數字跟某一家一模一樣就當那一家；自己改過數字也保留選的那家 */
export function brokerOf(s) {
  if (s.broker) return s.broker;
  return BROKERS.find((b) => b.discount === s.feeDiscount && b.lot === s.minFeeLot && b.odd === s.minFeeOdd)?.key ?? null;
}
/** 0.28 → '2.8'；1 → '10'（不打折） */
export const toZhe = (d) => String(Math.round(Number(d) * 1000) / 100);

/**
 * 從最近的台股成交推算折數：只看手續費高於最低門檻的（21 元以上），至少 3 筆，取中位數，四捨五入到 0.1 折。
 * 券商是「先收全額、下個月退」的話會算出 10 折，這種不建議 → null。
 */
export function guessDiscount(trades) {
  const r = trades.filter((t) => t.market === 'TW' && t.side !== 'opening' && Number(t.fee) >= 21)
    .sort((a, b) => (a.trade_date < b.trade_date ? 1 : -1)).slice(0, 12)
    .map((t) => (Number(t.fee) + 0.5) / (Number(t.shares) * Number(t.price) * 0.001425)).filter((x) => x > 0.05 && x < 1.05).sort((a, b) => a - b);
  if (r.length < 3) return null;
  const d = Math.round(r[Math.floor(r.length / 2)] * 100) / 100;
  return d >= 0.98 ? null : d;
}
