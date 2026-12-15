// 分帳群組（旅行、室友）：誰付了什麼、每個人該分多少、最後誰該給誰多少。
// 群組存在設定 splitGroups；跟「我」有關的部分另外記成真的交易，對象（counterparty）是群組名稱，
// 所以「應收款」裡每個群組一行：正的＝大家欠我，負的＝我欠大家。

import { round2 } from './money.js';

export const ME = '我';

/**
 * group：{ id, name, members: ['我', '小明', …], expenses: [{ id, date, desc, payer, amount, shares: { 名字: 金額 } }],
 *          settles: [{ id, date, from, to, amount }] }
 * 回傳每個人的淨額：正＝別人欠他，負＝他欠別人
 */
export function groupNets(group) {
  const net = Object.fromEntries((group.members ?? []).map((m) => [m, 0]));
  const add = (k, v) => { net[k] = round2((net[k] ?? 0) + v); };
  for (const e of group.expenses ?? []) {
    add(e.payer, Number(e.amount));
    for (const [m, v] of Object.entries(e.shares ?? {})) add(m, -Number(v));
  }
  for (const s of group.settles ?? []) { add(s.from, Number(s.amount)); add(s.to, -Number(s.amount)); }
  return net;
}

/** 最少轉帳次數的結算建議：欠最多的先還給被欠最多的 */
export function settleSuggestions(nets) {
  const debt = Object.entries(nets).filter(([, v]) => v < -0.005).map(([n, v]) => ({ n, v: -v })).sort((a, b) => b.v - a.v);
  const cred = Object.entries(nets).filter(([, v]) => v > 0.005).map(([n, v]) => ({ n, v })).sort((a, b) => b.v - a.v);
  const out = [];
  let i = 0; let j = 0;
  while (i < debt.length && j < cred.length) {
    const amt = round2(Math.min(debt[i].v, cred[j].v));
    if (amt > 0.005) out.push({ from: debt[i].n, to: cred[j].n, amount: amt });
    debt[i].v = round2(debt[i].v - amt); cred[j].v = round2(cred[j].v - amt);
    if (debt[i].v <= 0.005) i++;
    if (cred[j].v <= 0.005) j++;
  }
  return out;
}

/** 檢查一筆花費：每人金額加起來要等於總額 */
export function checkExpense(e) {
  if (!(Number(e.amount) > 0)) return '請填金額';
  if (!e.payer) return '請選誰付的';
  const sum = round2(Object.values(e.shares ?? {}).reduce((a, v) => a + Number(v), 0));
  if (!Object.keys(e.shares ?? {}).length) return '請選要分的人';
  if (Math.abs(sum - round2(Number(e.amount))) > 0.005) return `每個人的金額加起來是 ${sum}，跟總額 ${e.amount} 不一樣`;
  return null;
}

/**
 * 一筆群組花費要記進我帳本的交易（跟我無關就回傳空陣列）。group_id＝花費 id，改、刪時整組換掉。
 * 我付的：我的部分記支出、其他人的部分轉進應收款；別人付的：我的部分記成從應收款付出的支出（＝我欠群組）
 */
export function expenseRows({ group, exp, accountId, categoryId, foId, uid, at }) {
  const mine = round2(Number(exp.shares?.[ME] ?? 0));
  const cp = group.name;
  const base = { occurred_at: at, group_id: exp.id, source: 'split', is_exception: false, counterparty: cp };
  const rows = [];
  if (exp.payer === ME) {
    const others = round2(Number(exp.amount) - mine);
    if (mine > 0) rows.push({ ...base, id: uid(), type: 'expense', account_id: accountId, amount: mine, fx_rate: 1, category_id: categoryId, note: exp.desc, counterparty: null });
    if (others > 0) {
      rows.push({ ...base, id: uid(), type: 'transfer', account_id: accountId, amount: others, fx_rate: 1, to_account_id: foId, to_amount: others, to_fx_rate: 1, note: `${exp.desc}（代墊）` });
    }
  } else if (mine > 0) {
    rows.push({ ...base, id: uid(), type: 'expense', account_id: foId, amount: mine, fx_rate: 1, category_id: categoryId, note: `${exp.desc}（${exp.payer}付）` });
  }
  return rows;
}

/** 結清一筆（跟我有關才記帳）：我付出去＝我的帳戶轉進應收款；我收到＝應收款轉到我的帳戶 */
export function settleRow({ group, settle, accountId, foId, uid, at }) {
  if (settle.from !== ME && settle.to !== ME) return null;
  const amt = round2(Number(settle.amount));
  const out = settle.from === ME;
  return {
    id: uid(), type: 'transfer', occurred_at: at, amount: amt, fx_rate: 1, to_amount: amt, to_fx_rate: 1,
    account_id: out ? accountId : foId, to_account_id: out ? foId : accountId,
    note: out ? `還 ${settle.to}（${group.name}）` : `${settle.from} 還款（${group.name}）`,
    counterparty: group.name, group_id: settle.id, source: 'split', is_exception: false,
  };
}
