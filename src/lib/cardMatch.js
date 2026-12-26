// 刷卡通知和固定收支是同一筆的時候，不要記兩次。
// 訂閱常常差一天、甚至跨過半夜才扣款，所以看前後 3 天；名稱對得上（或以前按過「同一筆」）才自動合併，只有金額一樣就問。
import { addDays, localDate } from './dates.js';
import { occurrenceDate } from './recurring.js';

const DAYS = 3;
const norm = (s) => String(s ?? '').normalize('NFKC').toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
export const merchantKey = (s) => norm(s).slice(0, 40);
const gap = (a, b) => Math.round(Math.abs(new Date(`${a}T00:00:00Z`) - new Date(`${b}T00:00:00Z`)) / 864e5);

/** 店名裡有沒有固定收支的名稱：英數 4 個字以上、中文 2 個字以上的詞；分類名稱只看英數（「餐飲」這種太常見） */
export function sameName(merchant, rule, category) {
  const m = norm(merchant);
  if (!m) return false;
  const words = [rule.name, rule.note].flatMap((s) => String(s ?? '').normalize('NFKC').toUpperCase().match(/[A-Z0-9]{4,}|\p{Script=Han}{2,}/gu) ?? []);
  words.push(...(String(category ?? '').toUpperCase().match(/[A-Z0-9]{4,}/g) ?? []));
  return words.some((w) => !/^\d+$/.test(w) && m.includes(w));
}

/**
 * 這筆刷卡（還沒處理的待確認）是不是某個固定收支的某一次。
 * 回傳 { rule, item（已經產生的那次，可能沒有）, k, date, sure, diff（金額不一樣）}，沒有就 null。
 */
export function matchRecurring(p, t) {
  const x = p.payload ?? {};
  if (p.source !== 'card' || !x.at || !(Number(x.amount) > 0) || Number.isNaN(Date.parse(x.at))) return null;
  const day = localDate(x.at);
  const links = t.settings?.cardRules ?? {};
  const mk = merchantKey(x.merchant);
  let best = null;
  for (const rule of t.recurring_rules ?? []) {
    if (rule.type !== 'expense' || (x.account_id && rule.account_id !== x.account_id)) continue;
    const named = (mk && links[mk]?.rule === rule.id) || sameName(x.merchant, rule, (t.categories ?? []).find((c) => c.id === rule.category_id)?.name);
    const cur = (t.accounts ?? []).find((a) => a.id === rule.account_id)?.currency ?? 'TWD';
    const same = (x.currency ?? 'TWD') === cur && Number(rule.amount) === Number(x.amount);
    const near = (x.currency ?? 'TWD') !== cur || Math.abs(Number(rule.amount) - Number(x.amount)) <= Number(rule.amount) * 0.15;
    if (!same && !(named && near)) continue;
    const used = new Set(Object.values(links).filter((l) => l.rule === rule.id).map((l) => l.last));
    const occ = (t.pending_items ?? []).filter((i) => i.source === 'recurring' && i.recurring_id === rule.id && i.status !== 'skipped')
      .map((i) => ({ item: i, k: i.occurrence_index, date: i.due_date }));
    if (rule.active) {
      const k = rule.next_index ?? 0; const date = occurrenceDate(rule, k);
      if (!(rule.end_date && date > rule.end_date) && !occ.some((o) => o.k === k)) occ.push({ item: null, k, date });
    }
    for (const o of occ) {
      const d = gap(o.date, day);
      if (d > DAYS || used.has(o.date)) continue;
      const sure = !!named && same;
      if (!best || (sure && !best.sure) || (sure === best.sure && d < best.d)) best = { rule, ...o, sure, diff: !same, d };
    }
  }
  return best;
}

/** 固定收支到期了，但這幾天已經有一筆同帳戶同金額的支出（例如先手動記了） */
export function recurringMaybeDone(p, t) {
  const rule = p.source === 'recurring' && (t.recurring_rules ?? []).find((r) => r.id === p.recurring_id);
  if (!rule || rule.type !== 'expense') return false;
  const from = addDays(p.due_date, -DAYS); const to = addDays(p.due_date, DAYS);
  const cat = (t.categories ?? []).find((c) => c.id === rule.category_id)?.name;
  return (t.transactions ?? []).some((x) => x.type === 'expense' && x.source !== 'recurring' && x.account_id === rule.account_id && Number(x.amount) === Number(rule.amount)
    && (x.category_id === rule.category_id || sameName(x.note, rule, cat)) && localDate(x.occurred_at) >= from && localDate(x.occurred_at) <= to);
}
