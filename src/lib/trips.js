// 旅行：設定日期，期間的支出自動算進來；接了分帳本的話，那本裡我的部分不管哪天都算；
// 出發前先付的（機票）手動加，不相關的手動拿掉。分類照平常用，不用另外開。
import { addDays, localDate, sortByTime } from './dates.js';

export const readTrips = (settings) => (Array.isArray(settings?.trips) ? settings.trips : []);
export const tripDays = (t) => Math.round((Date.parse(`${t.to}T00:00:00Z`) - Date.parse(`${t.from}T00:00:00Z`)) / 864e5) + 1;
/** before｜now｜after，n＝還有幾天出發／第幾天 */
export function tripState(t, today) {
  if (today < t.from) return { s: 'before', n: Math.round((Date.parse(`${t.from}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5) };
  if (today > t.to) return { s: 'after', n: 0 };
  return { s: 'now', n: Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${t.from}T00:00:00Z`)) / 864e5) + 1 };
}
const short = (d, today) => `${d.slice(0, 4) !== today.slice(0, 4) ? `${d.slice(0, 4)}/` : ''}${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
/** 「1/13–1/19 · 11 天後出發」 */
export function tripLine(t, today) {
  const s = tripState(t, today);
  return `${short(t.from, today)}–${short(t.to, t.from)} · ${s.s === 'before' ? (s.n === 1 ? '明天出發' : `${s.n} 天後出發`) : s.s === 'now' ? `第 ${s.n} 天` : `共 ${tripDays(t)} 天`}`;
}
const spend = (t) => t.type === 'expense' || !!t.refund_of;
/** 這趟接的分帳本裡，記過的那些 id（交易的 group_id） */
export function tripLinks(settings, trip) {
  const e = trip?.book && (settings?.splitBooks ?? []).find((b) => b.token === trip.book);
  return e ? new Set([...(e.rec ?? []), ...Object.keys(e.sig ?? {})]) : null;
}
export const inTrip = (trip, t, links = null) => {
  if (!spend(t)) return false;
  if (trip.skip?.includes(t.id)) return false;
  if (trip.add?.includes(t.id) || (t.group_id && links?.has(t.group_id))) return true;
  const d = localDate(t.occurred_at);
  return d >= trip.from && d <= trip.to;
};
/** 這趟的統計：總額、出發前、途中、每天、各分類（最上層） */
/** links：tripLinks()；pending：分帳本裡還沒記進帳本的、我的部分（台幣），先算進總額 */
export function tripSummary(trip, txns, tree, today, { links = null, pending = 0, foId = null } = {}) {
  const list = sortByTime(txns.filter((t) => inTrip(trip, t, links)), true);
  const v = (t) => Number(t.amount) * Number(t.fx_rate || 1) * (t.refund_of ? -1 : 1);
  let total = 0; let before = 0; const cats = new Map(); const days = new Map();
  for (const t of list) {
    const x = v(t); total += x;
    const d = localDate(t.occurred_at);
    if (d < trip.from || d > trip.to) before += x; else days.set(d, (days.get(d) ?? 0) + x);
    const root = tree.chain(t.category_id)[0];
    const c = cats.get(root?.id ?? '') ?? { id: root?.id ?? null, name: root?.name ?? '未分類', total: 0 };
    c.total += x; cats.set(root?.id ?? '', c);
  }
  // 每種付款方式付了多少（幫別人墊的也算，因為是從這個帳戶出去的）
  const pays = new Map(); const groups = new Set(list.map((t) => t.group_id).filter(Boolean));
  const paid = (id, x) => pays.set(id, (pays.get(id) ?? 0) + x);
  for (const t of list) if (!t.refund_of) paid(t.account_id, v(t));
  for (const t of txns) if (t.type === 'transfer' && t.source === 'split' && t.group_id && (groups.has(t.group_id) || links?.has(t.group_id)) && t.to_account_id === foId) paid(t.account_id, Number(t.amount) * Number(t.fx_rate || 1));
  const st = tripState(trip, today); const gone = st.s === 'after' ? tripDays(trip) : st.s === 'now' ? st.n : 0;
  const on = total - before; total += pending;
  const left = trip.budget > 0 ? trip.budget - total : null; const rest = st.s === 'now' ? tripDays(trip) - st.n + 1 : 0;
  return {
    pays: [...pays].map(([id, x]) => ({ id, total: Math.round(x) })).filter((x) => x.total > 0).sort((a, b) => b.total - a.total),
    list, total: Math.round(total), before: Math.round(before), on: Math.round(on), pending: Math.round(pending), perDay: gone ? Math.round((on + pending) / gone) : null,
    cats: [...cats.values()].map((c) => ({ ...c, total: Math.round(c.total) })).sort((a, b) => b.total - a.total),
    days: Array.from({ length: Math.min(60, tripDays(trip)) }, (_, i) => addDays(trip.from, i)).map((d) => ({ d, total: Math.round(days.get(d) ?? 0) })),
    left: left == null ? null : Math.round(left), leftPerDay: left > 0 && rest ? Math.floor(left / rest) : null,
  };
}
/** 今天正在進行的那一趟 */
export const activeTrip = (settings, today) => readTrips(settings).find((t) => t.from <= today && today <= t.to) ?? null;
