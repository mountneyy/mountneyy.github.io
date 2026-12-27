// 帳單（水電、信用卡、稅金、保險…）：什麼時候要繳、繳了之後換到下一期、接下來要付多少。
// 存在 settings.bills（跟著帳號走、朋友的會加密）。金額每期可能不同，所以跟「固定收支」分開。
import { addDays, addMonthsClamped, cmp, daysInMonth, pad, tms, localDate } from './dates.js';
import { effects } from './ledger.js';
import { nextDate, occurrenceDate, splitMine } from './recurring.js';

export const BILL_KINDS = {
  utility: { name: '水電網路', icon: 'bolt' },
  card: { name: '信用卡', icon: 'card' },
  insurance: { name: '保險', icon: 'shield' },
  tax: { name: '稅金', icon: 'percent' },
  other: { name: '其他', icon: 'receipt' },
};
export const EVERY = [[1, '每個月'], [2, '每 2 個月'], [3, '每 3 個月'], [6, '每半年'], [12, '每年'], [0, '只有一次']];
export const everyLabel = (n) => EVERY.find(([v]) => v === Number(n))?.[1] ?? `每 ${n} 個月`;

/** 常見的帳單，點一下就帶好名稱、圖示、週期；cat 用來找已經有的分類 */
export const BILL_PRESETS = [
  { name: '電費', icon: 'bolt', every: 2, kind: 'utility', cat: /電費|水電/ },
  { name: '水費', icon: 'drop', every: 2, kind: 'utility', cat: /水費|水電/ },
  { name: '瓦斯費', icon: 'gas', every: 2, kind: 'utility', cat: /瓦斯/ },
  { name: '網路', icon: 'wifi', every: 1, kind: 'utility', cat: /網路|宿網/ },
  { name: '手機費', icon: 'phone', every: 1, kind: 'utility', cat: /電話|手機費|電信/ },
  { name: '管理費', icon: 'home', every: 1, kind: 'utility', cat: /管理費/ },
  { name: '學費', icon: 'book', every: 6, kind: 'other', cat: /學費|註冊費/ },
];
/** 台灣每年固定的稅費：開徵期間（遇假日會順延，每年以繳款書為準） */
export const TAX_PRESETS = [
  { name: '牌照稅', icon: 'car', open: '04-01', to: '04-30', hint: '汽車、151cc 以上的機車', cat: /牌照稅/ },
  { name: '所得稅', icon: 'percent', open: '05-01', to: '05-31', hint: '申報去年的收入', cat: /所得稅/ },
  { name: '房屋稅', icon: 'home', open: '05-01', to: '05-31', hint: '名下有房子才有', cat: /房屋稅/ },
  { name: '燃料費', icon: 'gas', open: '07-01', to: '07-31', hint: '汽車、機車都要', cat: /燃料/ },
  { name: '地價稅', icon: 'layers', open: '11-01', to: '11-30', hint: '名下有土地才有', cat: /地價稅/ },
];
export const POLICY_TYPES = [
  { v: 'accident', name: '意外險' }, { v: 'medical', name: '醫療險' }, { v: 'life', name: '壽險' }, { v: 'cancer', name: '癌症／重大疾病' },
  { v: 'saving', name: '儲蓄險' }, { v: 'car', name: '車險' }, { v: 'travel', name: '旅平險' }, { v: 'nhi', name: '健保' }, { v: 'other', name: '其他' },
];
/** 報稅時算人身保險的類型（車險、旅平險裡的產險部分不算） */
export const PERSONAL_POLICY = new Set(['accident', 'medical', 'life', 'cancer', 'saving']);

export const readBills = (settings) => (Array.isArray(settings?.bills) ? settings.bills : []);
const diff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 864e5);
export const defaultRemind = (kind) => (kind === 'tax' ? 14 : kind === 'insurance' ? 7 : 3);

/** 下一期的到期日；只有一次、或保單到期後就沒有了（null）。day 記原本幾號，月底不會越來越前面 */
export function nextDue(b) {
  const n = Number(b.every) || 0;
  if (!n) return null;
  const first = addMonthsClamped(`${b.due.slice(0, 7)}-01`, n);
  const [y, m] = first.split('-').map(Number);
  const d = `${y}-${pad(m)}-${pad(Math.min(Number(b.day) || Number(b.due.slice(8)), daysInMonth(y, m - 1)))}`;
  return b.until && d > b.until ? null : d;
}

/** 從稅金的開徵期間算下一次：今年的截止日還沒過就是今年，過了就是明年 */
export function taxDue(preset, today) {
  const y = Number(today.slice(0, 4));
  return `${y}-${preset.to}` >= today ? `${y}-${preset.to}` : `${y + 1}-${preset.to}`;
}

/**
 * 狀態：done（不用再繳）｜late（過期）｜soon（提醒期間內）｜wait
 * left：還有幾天；openIn：還沒開徵時，還有幾天開始可以繳
 */
export function billState(b, today) {
  if (b.ended || !b.due) return { state: 'done', left: null };
  const left = diff(b.due, today);
  const open = b.open ? `${b.due.slice(0, 4)}-${b.open}` : null;
  const openIn = open && open > today ? diff(open, today) : 0;
  const state = left < 0 ? 'late' : left <= (b.remind ?? defaultRemind(b.kind)) ? 'soon' : 'wait';
  return { state, left, openIn };
}
export const leftLabel = (n) => (n < 0 ? `過期 ${-n} 天` : n === 0 ? '今天' : n === 1 ? '明天' : `${n} 天後`);

/** 清單上的短日期：1/6；離今天超過 10 個月才加年份 */
export const shortDate = (d, today) => `${Math.abs(diff(d, today)) > 300 ? `${d.slice(0, 4)}/` : ''}${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
/** 首頁要提醒的：到提醒期間或過期的帳單（過期超過 60 天就不一直煩人） */
export const dueBills = (bills, today) => bills.filter((b) => { if (b.remind === -1) return false; const s = billState(b, today); return s.state === 'soon' || (s.state === 'late' && s.left >= -60); })
  .sort((a, b) => cmp(a.due, b.due));
/** 30 天內保障要結束的保單 */
export const expiringPolicies = (bills, today, within = 30) => bills.filter((b) => b.kind === 'insurance' && b.until && b.until >= today && diff(b.until, today) <= within);

/** 繳了一期：記到 paid，換到下一期（沒有下一期就結束） */
/** link：對到的是自己早就記好的那筆（取消時不能刪掉它） */
export function markPaid(b, { at, amount, tx = null, link = false }) {
  const next = nextDue(b);
  const paid = [...(b.paid ?? []), { due: b.due, at, amount: Number(amount), tx, ...(link ? { link: true } : {}) }].slice(-36);
  return next ? { ...b, paid, due: next, amount: b.kind === 'card' ? null : Number(amount) } : { ...b, paid, ended: true, amount: Number(amount) };
}
/** 這期不用繳：直接換下一期，不留紀錄 */
export function skipDue(b) { const next = nextDue(b); return next ? { ...b, due: next } : { ...b, ended: true }; }
/** 取消最近一次繳費：回到那一期 */
export function undoPaid(b) {
  const last = (b.paid ?? []).at(-1);
  if (!last) return b;
  const { ended: _e, ...rest } = b;
  return { ...rest, paid: b.paid.slice(0, -1), due: last.due, amount: b.kind === 'card' ? null : last.amount };
}
/** 跟上一期比：{ last, diff }；只有一期就沒得比 */
export function trend(b) {
  const p = b.paid ?? [];
  if (p.length < 2) return null;
  return { last: p.at(-1).amount, diff: Math.round((p.at(-1).amount - p.at(-2).amount) * 100) / 100 };
}

/** 信用卡這一期要繳多少：結帳日的欠款，扣掉結帳後已經繳的、退回來的 */
export function cardOwed({ card, txns, due, close, today }) {
  if (!card) return { amount: 0, closed: false };
  let end = null;
  if (close) { // 結帳日：繳款日之前最近的那個
    const at = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(Math.min(close, daysInMonth(y, m - 1)))}`; };
    end = at(due.slice(0, 7));
    if (end >= due) end = at(addMonthsClamped(`${due.slice(0, 7)}-01`, -1).slice(0, 7));
  }
  const closed = !end || end < today;
  const now = Date.now();
  let bal = Number(card.opening_balance) || 0;
  for (const t of txns) {
    if (t.account_id !== card.id && t.to_account_id !== card.id) continue;
    if (tms(t.occurred_at) > now) continue;
    const d = effects(t).reduce((x, [id, v]) => (id === card.id ? x + v : x), 0);
    if (end && localDate(t.occurred_at) > end && d < 0) continue; // 結帳後才刷的算下一期
    bal += d;
  }
  return { amount: Math.max(0, Math.round(-bal * 100) / 100), closed, end };
}

/** 信用卡自己轉帳繳掉了（這期欠款是 0）：直接看下一期，不用再按一次 */
export function currentBill(b, { accById, txns }, today) {
  if (b.kind !== 'card' || b.ended) return b;
  const card = accById.get(b.card_id);
  let x = b;
  for (let i = 0; i < 36 && card; i++) {
    const o = cardOwed({ card, txns, due: x.due, close: b.close, today });
    if (o.amount > 0 || !o.closed || (!b.close && x.due >= today)) break;
    const d = nextDue(x); if (!d) break;
    x = { ...x, due: d };
  }
  return x;
}
/** 可能就是這期、已經自己記過的那筆：同一個分類、到期前 40 天內、還沒對到別的帳單 */
export function recordedFor(b, bills, txns, today) {
  if (b.kind === 'card' || !b.category_id) return null;
  if (bills.some((x) => x.id !== b.id && !x.ended && x.category_id === b.category_id)) return null; // 好幾張帳單共用分類就分不出來
  const used = new Set(bills.flatMap((x) => (x.paid ?? []).map((p) => p.tx).filter(Boolean)));
  const from = addDays(b.due, -40); const last = (b.paid ?? []).at(-1)?.at;
  return txns.filter((t) => t.type === 'expense' && t.category_id === b.category_id && !used.has(t.id))
    .map((t) => ({ t, d: localDate(t.occurred_at) })).filter(({ d }) => d >= from && d <= today && (!last || d > last))
    .sort((a, z) => cmp(z.d, a.d))[0]?.t ?? null;
}
/** 分類清單裡找名字對得上的（先找子分類） */
export function findCat(tree, ...res) {
  const all = [...tree.byId.values()].filter((n) => n.kind === 'expense' && !n.archived);
  for (const re of res) { if (!re) continue; const hit = all.filter((n) => re.test(n.name)); if (hit.length) return (hit.find((n) => !n.children.length) ?? hit[0]).id; }
  return null;
}
/** 每月幾號 → 今天之後最近的那天 */
export function nextOn(day, today) {
  const at = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(Math.min(day, daysInMonth(y, m - 1)))}`; };
  const a = at(today.slice(0, 7));
  return a >= today ? a : at(addMonthsClamped(`${today.slice(0, 7)}-01`, 1).slice(0, 7));
}

/**
 * 接下來要付的：帳單＋固定支出（含每月訂閱）＋一次付的訂閱到期，照日期排。
 * 回傳 [{ key, date, name, icon, amount（台幣，不知道是 null）, kind, bill? }]
 */
export function upcoming({ bills, rules = [], subs = [], accById, txns = [], rateOf = () => 1, linked = new Set() }, today, days = 30) {
  const end = addDays(today, days);
  const out = [];
  const onCard = (id) => accById.get(id)?.type === 'credit_card'; // 刷卡付的：這期不會從銀行扣，算在下一期卡費
  for (const raw of bills) {
    const b = currentBill(raw, { accById, txns }, today);
    if (billState(b, today).state === 'done') continue;
    let x = b;
    for (let i = 0; i < 6 && x && x.due <= end; i++) {
      const amount = b.kind === 'card'
        ? (i ? null : cardOwed({ card: accById.get(b.card_id), txns, due: x.due, close: b.close, today }).amount)
        : b.amount ?? null;
      out.push({ key: `b${b.id}${i}`, date: x.due, name: b.name, icon: b.icon || BILL_KINDS[b.kind]?.icon, amount, kind: b.kind, bill: i ? null : b, ...(b.kind !== 'card' && onCard(b.account_id) ? { onCard: true } : {}) });
      if (b.kind === 'card') break;
      const d = nextDue(x); x = d ? { ...x, due: d } : null;
    }
  }
  for (const r of rules) {
    if (!r.active || r.type !== 'expense' || !nextDate(r)) continue;
    const acc = accById.get(r.account_id);
    const each = (r.split ? splitMine(r.amount, r.split) : Number(r.amount)) * (acc && acc.currency !== 'TWD' ? rateOf(acc.currency) : 1);
    for (let k = r.next_index ?? 0, n = 0; n < 40; k++, n++) {
      const d = occurrenceDate(r, k);
      if (d > end || (r.end_date && d > r.end_date)) break;
      if (d < today) continue;
      out.push({ key: `r${r.id}${k}`, date: d, name: r.name, icon: 'repeat', amount: Math.round(each), kind: linked.has(r.id) ? 'sub' : 'rule', rule: r.id, ...(onCard(r.account_id) ? { onCard: true } : {}) });
    }
  }
  for (const s of subs) {
    if (s.billing !== 'prepaid' || !s.end_date || s.end_date < today || s.end_date > end) continue;
    out.push({ key: `s${s.id}`, date: s.end_date, name: `${s.name} 續訂`, icon: 'calendar', amount: Number(s.amount), kind: 'sub', sub: s.id, ...(onCard(s.account_id) ? { onCard: true } : {}) });
  }
  return out.sort((a, b) => cmp(a.date, b.date) || cmp(a.name, b.name));
}

/** 保費繳完了、但保障還沒到期 */
export const covered = (b, today) => b.kind === 'insurance' && !!b.until && b.until >= today;
/** 一年大約要付多少（保費總額、帳單總額） */
export const yearly = (list, today = '9999') => Math.round(list.filter((b) => (!b.ended || covered(b, today)) && Number(b.every) > 0).reduce((x, b) => x + (Number(b.amount) || 0) * 12 / Number(b.every), 0));
