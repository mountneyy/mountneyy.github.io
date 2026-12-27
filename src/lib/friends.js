// 應收款：把「應收款」帳戶的進出按對象（counterparty）分開算

import { localDate } from './dates.js';

export const NO_NAME = '沒寫名字';

/** 這筆對「應收款」的影響（台幣）：借出去 +、收回來 − */
export function friendDelta(t, foId) {
  if (t.type === 'transfer') {
    if (t.to_account_id === foId) return Number(t.to_amount) * Number(t.to_fx_rate || 1);
    if (t.account_id === foId) return -Number(t.amount) * Number(t.fx_rate || 1);
    return 0;
  }
  if (t.account_id !== foId) return 0;
  return (t.type === 'income' ? 1 : -1) * Number(t.amount) * Number(t.fx_rate || 1);
}

/**
 * 每個人的欠款。回傳 [{ name, balance, open（上次還清後借了幾筆）, last（最近一筆日期）, txns（新到舊）}]
 * 欠最多的排前面
 */
export function friendBalances(txns, foId) {
  const map = new Map();
  for (const t of txns) {
    const d = friendDelta(t, foId);
    if (!d) continue;
    const name = t.counterparty?.trim() || NO_NAME;
    if (!map.has(name)) map.set(name, []);
    map.get(name).push({ t, d });
  }
  const out = [];
  const unnamed = map.get(NO_NAME);
  map.delete(NO_NAME);
  if (unnamed) out.push(...unnamedItems(unnamed));
  for (const [name, list] of map) {
    list.sort((a, b) => Date.parse(a.t.occurred_at) - Date.parse(b.t.occurred_at));
    let bal = 0; let open = 0;
    for (const { d } of list) {
      bal = Math.round((bal + d) * 100) / 100;
      if (d > 0) open += 1;
      if (bal <= 0.005) open = 0;
    }
    out.push({ name, balance: bal, open, last: list[list.length - 1].t.occurred_at, txns: list.map((x) => x.t).reverse() });
  }
  return out.sort((a, b) => (a.noName ? 1 : 0) - (b.noName ? 1 : 0) || b.balance - a.balance || a.name.localeCompare(b.name));
}

const md = (iso) => localDate(iso).slice(5).replace('-', '/');

/**
 * 沒寫名字的不混在一起：每一筆代墊自己一張。
 * 沒寫名字的還款先找金額剛好一樣、還沒還的那筆，找不到就從最舊的開始扣。
 * 扣完還有多的（我欠別人、沒寫名字）另外一張。
 */
function unnamedItems(list) {
  list.sort((a, b) => Date.parse(a.t.occurred_at) - Date.parse(b.t.occurred_at));
  const loans = list.filter((x) => x.d > 0).map((x) => ({ t: x.t, rest: x.d, pays: [] }));
  let extra = 0; const extraTxns = [];
  for (const x of list) {
    if (x.d > 0) continue;
    let amt = -x.d;
    const exact = loans.find((l) => x.t.group_id && l.t.group_id === x.t.group_id && l.rest > 0.005) ?? loans.find((l) => Math.abs(l.rest - amt) < 0.005);
    for (const l of exact ? [exact] : loans) {
      if (amt < 0.005) break;
      if (l.rest < 0.005) continue;
      const use = Math.min(l.rest, amt);
      l.rest = Math.round((l.rest - use) * 100) / 100; amt = Math.round((amt - use) * 100) / 100;
      if (!l.pays.includes(x.t)) l.pays.push(x.t);
    }
    if (amt >= 0.005) { extra = Math.round((extra + amt) * 100) / 100; extraTxns.push(x.t); }
  }
  const out = loans.map((l) => {
    const label = (l.t.note ?? '').replace(/（代墊）$/, '').trim() || '代墊';
    const txns = [l.t, ...l.pays].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
    return { key: l.t.id, name: `${label} · ${md(l.t.occurred_at)}`, noName: true, balance: l.rest, open: l.rest > 0.005 ? 1 : 0, last: txns[0].occurred_at, txns };
  });
  if (extra > 0) {
    out.push({ key: 'no-name-owe', name: NO_NAME, noName: true, balance: -extra, open: 0, last: extraTxns[extraTxns.length - 1].occurred_at, txns: [...extraTxns].reverse() });
  }
  return out;
}
