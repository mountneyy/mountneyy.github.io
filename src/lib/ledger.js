// 帳本計算：餘額、月收支、分類占比、趨勢、淨資產。
// 原則：餘額不存，每次都從「期初餘額＋所有交易」重算 → 改舊帳會自動修正。

import { round2 } from './money.js';
import { localDate, monthKey, monthRange, sortByTime, tms, ymd } from './dates.js';

export const ACCOUNT_TYPES = [
  { value: 'cash', label: '現金' },
  { value: 'bank', label: '銀行' },
  { value: 'credit_card', label: '信用卡' },
  { value: 'e_payment', label: '電子支付/儲值' },
  { value: 'brokerage', label: '證券戶' },
  { value: 'friends_owe', label: '應收款' },
  { value: 'asset', label: '固定資產' }, // 房子、車子：買進是轉帳，不拿來付錢
  { value: 'loan', label: '借貸' },
  { value: 'other', label: '其他' },
];
/** 照使用者排的順序排帳戶類別（沒排到的照預設順序接在後面） */
export function orderedTypes(order) {
  const pos = new Map((Array.isArray(order) ? order : []).map((v, i) => [v, i]));
  return ACCOUNT_TYPES.map((t, i) => ({ t, k: pos.has(t.value) ? pos.get(t.value) : 100 + i })).sort((a, b) => a.k - b.k).map((x) => x.t);
}
/** 可以拿來付錢、收錢的帳戶（房子、車子不行） */
export const canPay = (a) => a.type !== 'asset';
export const accountTypeLabel = (v) => ACCOUNT_TYPES.find((t) => t.value === v)?.label ?? v;
export const TXN_LABEL = { expense: '支出', income: '收入', transfer: '轉帳' };

export const uid = () => (globalThis.crypto?.randomUUID ? crypto.randomUUID()
  : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0; return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

/** 一筆交易對各帳戶的影響（帳戶幣別） */
export function effects(t) {
  if (t.type === 'transfer') return [[t.account_id, -Number(t.amount)], [t.to_account_id, Number(t.to_amount)]];
  if (t.type === 'expense') return [[t.account_id, -Number(t.amount)]];
  return [[t.account_id, Number(t.amount)]];
}

/** 每個帳戶的目前餘額（不含未來日期的交易，例如還沒到交割日的股票款） */
export function computeBalances(accounts, txns, asOf = Date.now()) {
  const bal = new Map(accounts.map((a) => [a.id, Number(a.opening_balance) || 0]));
  for (const t of txns) {
    if (asOf != null && tms(t.occurred_at) > asOf) continue;
    for (const [id, d] of effects(t)) if (bal.has(id)) bal.set(id, bal.get(id) + d);
  }
  for (const [k, v] of bal) bal.set(k, round2(v));
  return bal;
}

/** 換成台幣 */
export const twdOf = (t) => Number(t.amount) * Number(t.fx_rate || 1);

/** 這筆要不要算進收支報表：轉帳不算、可選擇排除「例外」。隱藏帳戶的收支照算（隱藏只是不顯示在列表） */
/** includeExceptions：true 含例外、false 不含、'only' 只看例外 */
export function counts(t, accById, includeExceptions = true) {
  if (t.type === 'transfer') return false;
  const a = accById.get(t.account_id);
  if (!a) return false;
  if (!includeExceptions && t.is_exception) return false;
  if (includeExceptions === 'only' && !t.is_exception) return false;
  return true;
}

const inRange = (t, from, to) => {
  const ms = tms(t.occurred_at);
  return ms >= from.getTime() && ms < to.getTime();
};

export function summarize(txns, accById, { from, to, includeExceptions = true }) {
  let income = 0; let expense = 0;
  for (const t of txns) {
    if (!inRange(t, from, to) || !counts(t, accById, includeExceptions)) continue;
    if (t.type === 'income') income += twdOf(t); else expense += twdOf(t);
  }
  return { income: round2(income), expense: round2(expense), net: round2(income - expense) };
}

/**
 * 分類占比。parentId = null 看第一層；傳某個分類 id 就看它的下一層（點圓餅圖往下鑽）。
 * 直接記在上層（沒選到子分類）的金額，會顯示成「○○（未細分）」。
 */
export function categoryBreakdown({ txns, tree, accById, kind, from, to, includeExceptions = true, parentId = null }) {
  const totals = new Map();
  for (const t of txns) {
    if (t.type !== kind || !inRange(t, from, to) || !counts(t, accById, includeExceptions)) continue;
    const chain = tree.chain(t.category_id);
    let bucket;
    if (!parentId) bucket = chain[0]?.id ?? '__unknown';
    else {
      const i = chain.findIndex((n) => n.id === parentId);
      if (i < 0) continue;
      bucket = chain[i + 1]?.id ?? '__self';
    }
    totals.set(bucket, (totals.get(bucket) || 0) + twdOf(t));
  }
  const rows = [...totals].map(([id, total]) => {
    const node = tree.byId.get(id);
    let name = node?.name ?? '未分類';
    if (id === '__self') name = `${tree.byId.get(parentId)?.name ?? ''}（未細分）`;
    return { id, name, total: round2(total), drillable: !!node && node.children.length > 0 };
  });
  rows.sort((a, b) => b.total - a.total);
  return rows;
}

/** 每月收支（台幣） */
export function monthlyTrend(txns, accById, monthKeys, includeExceptions = true) {
  const map = new Map(monthKeys.map((k) => [k, { month: k, income: 0, expense: 0 }]));
  for (const t of txns) {
    if (!counts(t, accById, includeExceptions)) continue;
    const m = map.get(monthKey(t.occurred_at));
    if (m) m[t.type] += twdOf(t);
  }
  return [...map.values()].map((m) => ({
    month: m.month, income: round2(m.income), expense: round2(m.expense), net: round2(m.income - m.expense),
  }));
}

const TYPE_WORDS = [
  ['e_payment', /悠遊|一卡通|i ?cash|愛金卡|街口|line ?pay|全支付|全盈|歐付寶|pi ?錢包|橘子支付|apple ?pay|支付/i], ['brokerage', /證券|複委託/], ['credit_card', /信用卡|cube ?卡|visa|master|jcb/i],
  ['loan', /學貸|房貸|車貸|信貸|貸款/], ['cash', /現金|錢包|皮夾|零錢|撲滿/],
];
/** 帳戶名稱 → 類型（新增帳戶時先幫忙選好）；看不出來回傳 null */
export const typeOfName = (name) => TYPE_WORDS.find(([, re]) => re.test(name))?.[0] ?? null;

/** 應收款是別人還沒給的錢，不在自己手上：看得到，但不算進淨資產（欠別人的也一樣） */
export const inWorth = (a) => !a.hidden && a.type !== 'friends_owe';

/**
 * 淨資產：未隱藏帳戶的餘額換成台幣；證券戶用股票市值取代帳上餘額。應收款列出來但不加總（off）。
 * stockValue: Map(證券戶 id → { twd, native })
 */
export function netWorth({ accounts, balances, fx, stockValue }) {
  let total = 0;
  const missingRate = [];
  const rows = [];
  for (const a of accounts) {
    if (a.hidden) continue;
    let native; let twd;
    if (a.type === 'brokerage') {
      const sv = stockValue?.get(a.id);
      native = sv?.native ?? 0;
      twd = sv?.twd ?? 0;
    } else {
      native = balances.get(a.id) ?? 0;
      const rate = fx.latest(a.currency);
      if (rate == null) { missingRate.push(a); twd = 0; } else twd = native * rate;
    }
    const off = !inWorth(a); if (!off) total += twd;
    rows.push({ account: a, native: round2(native), twd: round2(twd), ...(off ? { off } : {}) });
  }
  return { total: round2(total), rows, missingRate };
}

/**
 * 每月月底淨資產。證券戶：有股票紀錄之後用市值；第一筆股票紀錄之前（例如只記了今天的期初持股），
 * 用帳上金額（轉進去的錢＝成本）代替，不然以前的月份會像是錢憑空不見。
 * stockStart: Map(證券戶 id → 第一筆股票紀錄日期)
 */
export function netWorthSeries({ accounts, txns, monthKeys, fx, stockValueAt, now = new Date(), includeStocks = true, stockStart = null }) {
  const visible = accounts.filter(inWorth);
  const bal = new Map(accounts.map((a) => [a.id, Number(a.opening_balance) || 0]));
  const sorted = sortByTime(txns);
  let p = 0;
  const out = [];
  for (const key of monthKeys) {
    const end = Math.min(monthRange(key).to.getTime() - 1, now.getTime());
    while (p < sorted.length && tms(sorted[p].occurred_at) <= end) {
      for (const [id, d] of effects(sorted[p])) if (bal.has(id)) bal.set(id, bal.get(id) + d);
      p++;
    }
    const endDay = ymd(new Date(end));
    const stock = stockValueAt && includeStocks ? stockValueAt(endDay) : new Map();
    let total = 0;
    for (const a of visible) {
      if (a.type === 'brokerage') {
        if (!includeStocks) continue;
        const start = stockStart ? stockStart.get(a.id) : '';  // 沒給 stockStart：一律用市值
        if (start != null && endDay >= start) { total += stock.get(a.id)?.twd ?? 0; continue; }
      }
      const rate = fx.rateOn(a.currency, endDay) ?? fx.latest(a.currency) ?? 0;
      total += bal.get(a.id) * rate;
    }
    out.push({ month: key, total: round2(total) });
  }
  return out;
}

// ---------------------------------------------------------------------
// 產生交易的小工具（記帳表單、範本、待確認清單、匯入都會用到）
// ---------------------------------------------------------------------

/**
 * 分帳：總額裡「自己的部分」記支出，其餘轉進「應收款」。
 * 帳戶是外幣時，應收款（台幣）收到的金額用匯率換算。
 */
/**
 * 多人代墊：rest＝總額−自己的部分；fixed＝每個人自己填的金額（沒填是 null）。
 * 沒填的人平分剩下的錢（最後一個人吸收零頭）。step＝1 是只分到整數元。回傳每個人的金額。
 */
export function splitShares(rest, fixed, step = 0.01) {
  const autos = fixed.map((v, i) => (v == null ? i : -1)).filter((i) => i >= 0);
  const left = round2(Number(rest) - fixed.reduce((a, v) => a + (v ?? 0), 0));
  const share = !autos.length ? 0 : step === 1 ? Math.floor(left / autos.length) : round2(left / autos.length);
  return fixed.map((v, i) => {
    if (v != null) return round2(v);
    return i === autos[autos.length - 1] ? round2(left - share * (autos.length - 1)) : share;
  });
}

/** 一筆錢大家怎麼分：mine、每個朋友填了就照填的，沒填（null）就平分；台幣這種沒有小數的分到整數，零頭算我的 */
export function shareOut(total, mine, mates, currency = 'TWD') {
  const step = ['TWD', 'JPY', 'KRW'].includes(currency) && Number.isInteger(Number(total)) ? 1 : 0.01;
  const all = splitShares(total, [...mates, mine], step);
  const sum = round2(all.reduce((a, v) => a + v, 0));
  return { mine: all[all.length - 1], mates: all.slice(0, -1), diff: round2(Number(total) - sum) };
}

export function buildSplit({ accountId, total, mine, categoryId, occurredAt, note = '', friendsOweId, fxRate = 1, isException = false, counterparty = null, people = null, paid = false, paidTo = null }) {
  const others = round2(Number(total) - Number(mine));
  if (!(Number(total) > 0)) throw new Error('請輸入總額');
  if (Number(mine) < 0 || others < 0) throw new Error('我的分攤金額不可超過總額');
  const group = uid();
  const rows = [];
  if (Number(mine) > 0) {
    rows.push({
      id: uid(), type: 'expense', occurred_at: occurredAt, account_id: accountId, amount: round2(Number(mine)),
      fx_rate: fxRate, category_id: categoryId, note, is_exception: isException, group_id: group, source: 'split',
    });
  }
  // 幫好幾個人代墊：每個人一筆轉進應收款（應收款頁面按人分）
  const list = people?.length ? people : [{ name: counterparty, amount: others, paid }];
  if (people?.length && Math.abs(round2(people.reduce((a, p) => a + Number(p.amount), 0)) - others) > 0.005) {
    throw new Error('分攤金額合計需等於總額');
  }
  const backs = []; // 當場就給錢的：同時記一筆從應收款收回來
  for (const p of list) {
    const amt = round2(Number(p.amount));
    if (!(amt > 0)) continue;
    rows.push({
      id: uid(), type: 'transfer', occurred_at: occurredAt, account_id: accountId, amount: amt, fx_rate: fxRate,
      to_account_id: friendsOweId, to_amount: round2(amt * fxRate), to_fx_rate: 1,
      note: note ? `${note}（代墊）` : '代墊', is_exception: false, group_id: group, source: 'split', counterparty: (p.name || '').trim() || null,
    });
    if (p.paid && paidTo) {
      const twd = round2(amt * fxRate);
      backs.push({
        id: uid(), type: 'transfer', occurred_at: occurredAt, account_id: friendsOweId, amount: twd, fx_rate: 1, to_account_id: paidTo, to_amount: twd, to_fx_rate: 1,
        note: note ? `${note}（還款）` : '還款', is_exception: false, group_id: group, source: 'split', counterparty: (p.name || '').trim() || null,
      });
    }
  }
  return [...rows, ...backs];
}

/** 轉帳手續費：拆出一筆「其他支出-手續費」，parent_id 指向轉帳 */
export function buildFee({ transfer, fee, feeCategoryId }) {
  if (!(Number(fee) > 0)) return null;
  return {
    id: uid(), type: 'expense', occurred_at: transfer.occurred_at, account_id: transfer.account_id,
    amount: round2(Number(fee)), fx_rate: transfer.fx_rate ?? 1, category_id: feeCategoryId,
    note: '轉帳手續費', is_exception: false, parent_id: transfer.id, source: transfer.source ?? 'manual',
  };
}

// ---------------------------------------------------------------------
// 外幣

/** 信用卡刷外幣預設的海外交易手續費（%）；其他帳戶 0 */
export const foreignFeeOf = (account) => (account?.foreign_fee_pct != null ? Number(account.foreign_fee_pct)
  : account?.type === 'credit_card' ? 1.5 : 0);

/** 外幣 → 台幣：匯率 × (1 + 手續費%)，四捨五入到元 */
export const foreignToTwd = (amount, rate, feePct = 0) => (amount > 0 && rate > 0 ? Math.round(amount * rate * (1 + feePct / 100)) : null);

/**
 * 外幣帳戶的「換匯成本」匯率（移動平均）：換進來花了多少台幣 ÷ 拿到多少外幣。
 * 用在外幣現金花掉時 → 花掉的台幣＝當初換的台幣，不會因為匯率變動多算少算。
 * 只算 until（YYYY-MM-DD，含）以前的紀錄，excludeId 是正在修改的那筆。沒有換匯紀錄回傳 null。
 */
export function costRate(txns, account, until, excludeId = null) {
  if (!account || account.currency === 'TWD') return 1;
  const list = sortByTime(txns
    .filter((t) => t.id !== excludeId && (t.account_id === account.id || t.to_account_id === account.id) && localDate(t.occurred_at) <= until));
  let qty = 0; let cost = 0; let seen = false;
  for (const t of list) {
    const inflow = t.type === 'transfer' ? t.to_account_id === account.id : t.type === 'income';
    if (inflow) {
      const q = Number(t.type === 'transfer' ? t.to_amount : t.amount);
      const twd = Number(t.amount) * Number(t.fx_rate || 1); // 轉帳：轉出那邊付的台幣；收入：當天匯率
      if (q > 0) { qty += q; cost += twd; seen = true; }
    } else {
      const q = Number(t.amount);
      if (qty > 0) { const avg = cost / qty; qty -= q; cost -= q * avg; if (qty <= 1e-9) { qty = 0; cost = 0; } }
    }
  }
  return seen && qty > 0 ? cost / qty : null;
}

/**
 * 平攤：spread_months = N 的支出／收入，在統計裡拆成 N 筆、每月一筆（日期同一天，月底自動調整）。
 * 從付款當月起算；有 spread_from（那個月 1 號）就從那個月起算，這時 N 可以是 1（整筆改算在那個月）。
 * 帳戶餘額照原本那一筆算；這裡只給報表、預算、首頁本月收支、年度回顧用。
 * 拆出來的每筆帶 spread_of（原本那筆）和 spread_part（第幾期，從 1 算），金額最後一期補尾差。
 */
/**
 * 統計用的交易：平攤拆到各月、退款變成原支出分類的負支出（報表、預算、首頁收支、年度回顧都用這份）。
 * useExceptions=false（設定關掉例外）：全部當一般收支。
 */
export function statView(txns, { useExceptions = true } = {}) {
  const byId = new Map(txns.map((t) => [t.id, t]));
  const out = [];
  for (const t of expandSpread(txns)) {
    let x = t;
    if (t.refund_of) {
      const o = byId.get(t.refund_of);
      x = { ...t, type: 'expense', amount: -Number(t.amount), refund: true, is_exception: o ? !!o.is_exception : !!t.is_exception };
    }
    if (!useExceptions && x.is_exception) x = { ...x, is_exception: false };
    out.push(x);
  }
  return out;
}

/** 這筆支出已經退了多少（原支出帳戶幣別；退到別的帳戶用台幣換回來） */
export function refundedOf(original, txns) {
  let twd = 0;
  for (const t of txns) if (t.refund_of === original.id) twd += twdOf(t);
  const rate = Number(original.fx_rate || 1);
  return round2(twd / rate);
}

/** 存檔用：跟付款同一個月就不用記起始月；同一個月又只有 1 個月，等於沒有平攤 */
export function spreadFields(type, n, from, occurredAt) {
  const m = /^\d{4}-\d{2}/.exec(from ?? '')?.[0]; const own = localDate(occurredAt).slice(0, 7);
  const late = m && m !== own ? `${m}-01` : null; const k = Math.min(Math.round(Number(n) || 0), 60);
  if (type === 'transfer' || k < (late ? 1 : 2)) return { spread_months: null, spread_from: null };
  return { spread_months: k, spread_from: late };
}
/** '2027-02' → 「2 月」；跟 ref 不同年就加年份 */
export const spreadMonthLabel = (ym, ref) => `${ym.slice(0, 4) === String(ref).slice(0, 4) ? '' : `${ym.slice(0, 4)} 年 `}${Number(ym.slice(5, 7))} 月`;

export function expandSpread(txns) {
  const out = [];
  for (const t of txns) {
    const n = Number(t.spread_months) || 0;
    if (n < (t.spread_from ? 1 : 2) || t.type === 'transfer') { out.push(t); continue; }
    const total = Number(t.amount);
    const each = Math.floor((total / n) * 100) / 100;
    const base = new Date(t.occurred_at);
    const y0 = t.spread_from ? Number(t.spread_from.slice(0, 4)) : base.getFullYear(); const m0 = t.spread_from ? Number(t.spread_from.slice(5, 7)) - 1 : base.getMonth();
    for (let i = 0; i < n; i++) {
      const y = y0; const m = m0 + i;
      const last = new Date(y, m + 1, 0).getDate();
      const d = new Date(y, m, Math.min(base.getDate(), last), base.getHours(), base.getMinutes(), base.getSeconds());
      out.push({
        ...t, id: `${t.id}#${i + 1}`, occurred_at: d.toISOString(),
        amount: i === n - 1 ? round2(total - each * (n - 1)) : each,
        spread_of: t, spread_part: i + 1,
      });
    }
  }
  return out;
}

/**
 * 點到分帳的其中一筆 → 還原成整筆（總額、自己的部分、每個人多少），才能整筆一起改。
 * 只認「記一筆 › 分帳」產生的：最多一筆支出、從同一個帳戶轉進應收款的代墊，加上當場就還的錢。不是就回傳 null
 */
export function splitGroupOf(t, txns, foId, owned = new Set()) {
  if (!t?.group_id || !foId || owned.has(t.group_id)) return null;
  const rows = txns.filter((x) => x.group_id === t.group_id);
  const lends = rows.filter((x) => x.type === 'transfer' && x.to_account_id === foId && x.account_id !== foId);
  const exps = rows.filter((x) => x.type === 'expense' && x.account_id !== foId);
  const backs = rows.filter((x) => x.type === 'transfer' && x.account_id === foId && x.to_account_id !== foId);
  const front = [...exps, ...lends];
  if (!lends.length || exps.length > 1 || front.length + backs.length !== rows.length || new Set(front.map((x) => x.account_id)).size > 1 || new Set(backs.map((x) => x.to_account_id)).size > 1) return null;
  const rest = [...backs]; // 每筆還款都要對得到一筆代墊
  const paid = lends.map((l) => { const i = rest.findIndex((b) => (b.counterparty ?? '') === (l.counterparty ?? '') && Math.abs(Number(b.amount) - Number(l.to_amount)) < 0.005); return i >= 0 && !!rest.splice(i, 1); });
  if (rest.length) return null;
  const expense = exps[0] ?? null; const main = expense ?? lends[0];
  const total = round2(front.reduce((a, x) => a + Number(x.amount), 0));
  const note = expense ? expense.note ?? '' : (lends[0].note ?? '').replace(/（代墊）$/, '').replace(/^代墊$/, '');
  const mates = lends.map((x, i) => ({ name: x.counterparty ?? '', amount: Number(x.amount), paid: paid[i] }));
  return {
    rows: [...front, ...backs], expense, mates, paidTo: backs[0]?.to_account_id ?? null,
    original: { ...main, type: 'expense', amount: total, split_mine: Number(expense?.amount ?? 0), category_id: expense?.category_id ?? null, note, to_account_id: null, to_amount: null, to_fx_rate: null, counterparty: mates.length === 1 ? mates[0].name || null : null },
  };
}

/** 改分帳：新算好的幾筆對回原本的幾筆（同名優先），回傳要改的、要加的、要刪的。refund 之類的連結才不會斷 */
export function regroup(old, made, groupId) {
  const foId = made.find((m) => m.type === 'transfer')?.to_account_id; // 代墊排在還款前面
  const kind = (x) => (x.type !== 'transfer' ? x.type : x.to_account_id === foId ? 'lend' : 'back');
  const left = [...old]; const update = []; const insert = []; const wait = [];
  const take = (i) => left.splice(i, 1)[0];
  for (const m of made) {
    const i = left.findIndex((o) => kind(o) === kind(m) && (m.type === 'expense' || (o.counterparty ?? '') === (m.counterparty ?? '')));
    if (i >= 0) update.push([take(i).id, m]); else wait.push(m);
  }
  for (const m of wait) { const i = left.findIndex((o) => kind(o) === kind(m)); if (i >= 0) update.push([take(i).id, m]); else insert.push({ ...m, group_id: groupId }); }
  return { update: update.map(([id, { id: _i, source: _s, group_id: _g, ...f }]) => [id, f]), insert, remove: left.map((o) => o.id) };
}
