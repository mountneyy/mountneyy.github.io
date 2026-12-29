// 猜分類：看自己以前在這個時間、記這個金額時，都選了什麼。只用自己的帳，在手機上算。
import { tms } from './dates.js';

const DAY = 864e5;
const hourOf = (d) => d.getHours() + d.getMinutes() / 60;
const gap = (a, b) => { const x = Math.abs(a - b); return Math.min(x, 24 - x); };
/** 紀錄還很少時：照時間猜三餐（對分類名稱） */
export const MEALS = [[5, 10.5, /早餐/], [10.5, 14, /午餐/], [14, 17, /下午茶|點心|飲料/], [17, 21, /晚餐/], [21, 29, /宵夜/]];

/**
 * 回傳 [{ id, p }]，最可能的在前面（p 是佔全部的比例）。
 * timeKnown=false：補記別天的帳，不知道幾點，只看金額和最近常用的
 * amount 還沒打就只看時間；從別的 App 匯入、沒有時間的舊帳（剛好 00:00）只看金額，而且分量很輕
 */
export function guessCategories({ txns, tree, type = 'expense', at = new Date(), amount = null, limit = 4, timeKnown = true }) {
  const now = at.getTime(); const h = hourOf(at);
  const score = new Map(); let total = 0; let timed = 0;
  for (const t of txns) {
    if (t.type !== type || !t.category_id || t.refund_of || t.parent_id) continue;
    const ms = tms(t.occurred_at); const age = (now - ms) / DAY;
    if (age < -1 || age > 400) continue;
    const n = tree.byId.get(t.category_id);
    if (!n || n.archived || n.system_key) continue;
    const d = new Date(ms); const bare = d.getHours() === 0 && d.getMinutes() === 0;
    let w = Math.exp(-Math.max(0, age) / 60); // 最近的比較準：兩個月前的剩三分之一
    if (!timeKnown) { w *= bare ? 0.3 : 0.6; timed += w; } else if (bare) w *= 0.12; else { const g = gap(hourOf(d), h); w *= Math.exp(-(g * g) / 2.4); timed += w; }
    if (amount > 0) w *= 0.08 + Math.exp(-Math.abs(Math.log(Number(t.amount) * Number(t.fx_rate || 1) / amount)) * 3.2);
    if (w < 1e-5) continue;
    score.set(t.category_id, (score.get(t.category_id) ?? 0) + w); total += w;
  }
  if (type === 'expense' && timed < 1.5) {
    const hh = h < 5 ? h + 24 : h; const re = MEALS.find(([a, b]) => hh >= a && hh < b)?.[2];
    const n = re && [...tree.byId.values()].find((x) => x.kind === type && !x.archived && !x.children.length && re.test(x.name));
    if (n) { score.set(n.id, (score.get(n.id) ?? 0) + 0.6); total += 0.6; }
  }
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id, v]) => ({ id, p: total ? v / total : 0 }));
}

/** 夠有把握才自動帶入（不然只列出來給人點） */
export const confident = (list) => !!list[0] && list[0].p >= 0.3 && list[0].p >= (list[1]?.p ?? 0) * 1.25;
