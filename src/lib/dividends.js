// 台股股利：券商不會寄信，所以用除息公告＋除息前一天的股數自己算。
// 發放日到了出現在待確認，按「入帳了」才記；每次重新算，不另外存（記過或跳過就不再出現）。
import { addDays, cmp, localDate } from './dates.js';
import { estimateNhi } from './stocks.js';

export const DEFAULT_WIRE = 10;  // 匯費：多數公司從股利扣 10 元，確認過一次、或看得出以前實拿多少，就用那檔的
const LOOK_BACK = 30;            // 發放超過 30 天還沒記的就不再提醒
const SAME = 12;                 // 發放日差 12 天內當成同一次

/** date 開盤前持有幾股（除息日當天才買的不算、當天賣的還算） */
export function sharesBefore(trades, date) {
  const n = trades.reduce((s, t) => (t.trade_date < date ? s + (t.side === 'sell' ? -1 : 1) * Number(t.shares) : s), 0);
  return Math.max(0, Math.round(n * 1e6) / 1e6);
}
const near = (a, b, n = SAME) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) <= n * 864e5;

/** 股利總額：每股 × 股數，元以下捨去 */
export const grossOf = (shares, cash) => Math.floor(shares * cash + 1e-6);

/**
 * 回傳 { due: 發放日到了還沒記的, next: 接下來會發的 }，每筆：
 * { key, symbol, name, brokerage_account_id, deposit_account_id, ex_date, pay_date, shares, cash, gross, wire, nhi, net, bonus }
 */
export function dividendPlan({ events = [], trades = [], dividends = [], txns = [], dividendCats = new Set(), skip = [], settlement = null, nameOf = () => '', today }) {
  const due = []; const next = [];
  if (!events.length || !trades.length) return { due, next };
  const skipped = new Set(skip);
  const groups = new Map();
  for (const t of trades) {
    if (t.market !== 'TW') continue;
    const k = `${t.brokerage_account_id}|${t.symbol}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const from = addDays(today, -LOOK_BACK);
  const tw = dividends.filter((x) => x.market === 'TW').sort((a, b) => cmp(b.pay_date, a.pay_date));
  const txnById = new Map(txns.map((t) => [t.id, t]));
  // 用別的方式記過的股利收入（手動記一筆、從別的 App 匯入）
  const other = txns.filter((t) => t.type === 'income' && t.source !== 'dividend' && dividendCats.has(t.category_id)).map((t) => ({ date: localDate(t.occurred_at), amount: Number(t.amount) * Number(t.fx_rate || 1), note: t.note ?? '' }));
  /** 以前自己記的實拿金額，跟算出來的總額差幾元＝這檔的匯費 */
  const learned = (list, symbol) => {
    for (const e of events.filter((x) => x.market === 'TW' && x.symbol === symbol && x.pay_date && x.pay_date < today).sort((a, b) => cmp(b.pay_date, a.pay_date))) {
      const gross = grossOf(sharesBefore(list, e.ex_date), Number(e.cash)); const net = gross - estimateNhi(gross);
      const hit = gross > 50 && other.map((t) => ({ t, fee: net - t.amount })).filter(({ t, fee }) => near(t.date, e.pay_date, 5) && fee >= 0 && fee <= 30).sort((a, b) => a.fee - b.fee)[0];
      if (hit) return hit.fee;
    }
    return null;
  };
  for (const [k, list] of groups) {
    const [accountId, symbol] = k.split('|');
    for (const e of events) {
      if (e.market !== 'TW' || e.symbol !== symbol || !(Number(e.cash) > 0) || !e.pay_date || e.pay_date < from) continue;
      const shares = sharesBefore(list, e.ex_date);
      const cash = Number(e.cash); const gross = grossOf(shares, cash);
      if (!(gross > 0)) continue;
      const key = `${symbol}:${e.ex_date}:${accountId.slice(0, 8)}`;
      if (skipped.has(key)) continue;
      const mine = tw.filter((x) => x.symbol === symbol && x.brokerage_account_id === accountId);
      if (mine.some((x) => near(x.pay_date, e.pay_date))) continue;
      const nhi = estimateNhi(gross);
      const wire = Math.min(gross, mine.length ? Number(mine[0].withholding) || 0 : learned(list, symbol) ?? DEFAULT_WIRE);
      const net = Math.round((gross - nhi - wire) * 100) / 100;
      const name = list.find((t) => t.name)?.name || nameOf(symbol);
      if (other.some((t) => near(t.date, e.pay_date) && (t.note.includes(symbol) || (name && t.note.includes(name)) || Math.abs(t.amount - net) <= 30))) continue;
      const lastTrade = [...list].sort((a, b) => cmp(b.trade_date, a.trade_date)).find((t) => t.settlement_account_id);
      const row = {
        key, symbol, name, brokerage_account_id: accountId, ex_date: e.ex_date, pay_date: e.pay_date, shares, cash, gross, wire, nhi, net,
        deposit_account_id: txnById.get(mine[0]?.transaction_id)?.account_id ?? settlement ?? lastTrade?.settlement_account_id ?? null,
        bonus: Math.floor(shares * (Number(e.stock) || 0) / 10 + 1e-6),
      };
      (e.pay_date <= today ? due : next).push(row);
    }
  }
  const by = (a, b) => cmp(a.pay_date, b.pay_date) || cmp(a.symbol, b.symbol);
  return { due: due.sort(by), next: next.sort(by) };
}
