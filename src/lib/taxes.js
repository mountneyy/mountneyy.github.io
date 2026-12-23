// 報稅整理：把一年裡跟綜合所得稅有關的收支加起來，看用標準還是列舉扣除、大概要不要繳。
// 只算「單身、沒有扶養別人」的情況；正式的數字以國稅局和扣繳憑單為準。
import { cmp, localDate } from './dates.js';
import { PERSONAL_POLICY } from './bills.js';

// 財政部公告的金額（所得年度，隔年 5 月申報）。每年年底公告新的，在這裡加一行
export const TAX_RULES = {
  2025: { exempt: 97000, standard: 131000, salary: 218000 },
  2026: { exempt: 101000, standard: 136000, salary: 227000 },
};
export const RENT_MAX = 180000;      // 房屋租金支出特別扣除額（扣掉租金補助後）
export const INSURANCE_MAX = 24000;  // 人身保險費：每個被保險人
export const INTEREST_FREE = 270000; // 儲蓄投資特別扣除額
const DIV_RATE = 0.085; const DIV_MAX = 80000; // 股利合併計稅：8.5% 可以抵稅，上限 8 萬
const FIRST_BRACKET = 590000;        // 5% 級距（取較早年度的上限，超過就不估）

export function rulesFor(year) {
  if (TAX_RULES[year]) return { ...TAX_RULES[year], year, guessed: false };
  const last = Math.max(...Object.keys(TAX_RULES).map(Number));
  const y = year < 2025 ? 2025 : last;
  return { ...TAX_RULES[y], year: y, guessed: true };
}

/** 每一項：in＝收入分類、否則支出分類；re＝照名字先猜；no＝排除 */
export const TAX_ITEMS = {
  salary: { name: '薪水、獎金', in: true, re: /薪水|薪資|獎金|工讀|家教/ },
  dividend: { name: '股利', in: true, re: /^股利|股息/ },
  interest: { name: '利息', in: true, re: /利息/ },
  insurance: { name: '保險費', re: /保險|保費/, no: /車險|健保|旅平|機車|汽車/ },
  nhi: { name: '健保費', re: /健保/ },
  medical: { name: '醫藥費', re: /醫療|醫藥|看醫生|看病|掛號|牙醫/ },
  donation: { name: '捐款', re: /捐款|捐贈|捐獻/ },
  rent: { name: '房租', re: /房租|租費|租金/ },
  subsidy: { name: '租金補助', in: true, re: /租補|租金補/ },
};

/** 照分類名稱先選好（選了上層就不用再選下層） */
export function guessTaxCats(tree) {
  const out = {};
  for (const [k, it] of Object.entries(TAX_ITEMS)) {
    const hit = [...tree.byId.values()].filter((n) => n.kind === (it.in ? 'income' : 'expense') && it.re.test(n.name) && !it.no?.test(n.name));
    const ids = new Set(hit.map((n) => n.id));
    out[k] = hit.filter((n) => !tree.chain(n.id).slice(0, -1).some((p) => ids.has(p.id))).map((n) => n.id);
  }
  return out;
}

/**
 * settings.tax = { cats: { key: [ids] }, manual: { 年: { key: 金額 } } }
 * 回傳 { rows: { key: { sum, count, manual } }, rules, itemized, useItemized, … }
 */
export function taxYear({ year, txns, tree, bills = [], tax = {} }) {
  const cats = { ...guessTaxCats(tree), ...(tax.cats ?? {}) };
  const manual = tax.manual?.[year] ?? {};
  const pick = Object.fromEntries(Object.entries(cats).map(([k, ids]) => [k, new Set(ids)]));
  const rows = Object.fromEntries(Object.keys(TAX_ITEMS).map((k) => [k, { sum: 0, count: 0, manual: false }]));
  // 從保單繳的保費：知道是誰的保單，也知道是不是人身保險
  const policyOf = new Map();
  for (const b of bills) if (b.kind === 'insurance') for (const p of b.paid ?? []) if (p.tx) policyOf.set(p.tx, b);
  const byWho = new Map(); let foreign = 0;
  for (const t of txns) {
    if (t.type === 'transfer' || !t.category_id || localDate(t.occurred_at).slice(0, 4) !== String(year)) continue;
    const chain = tree.chain(t.category_id).map((n) => n.id);
    const isIncome = t.type === 'income' && !t.refund_of;
    const v = Number(t.amount) * Number(t.fx_rate || 1) * (t.refund_of ? -1 : 1);
    const pol = policyOf.get(t.id);
    for (const [k, it] of Object.entries(TAX_ITEMS)) {
      if (!!it.in !== isIncome) continue;
      const hit = pol ? (k === 'insurance' ? PERSONAL_POLICY.has(pol.ptype) : k === 'nhi' ? pol.ptype === 'nhi' : false) : chain.some((id) => pick[k]?.has(id));
      if (!hit) continue;
      if (isIncome && Number(t.fx_rate || 1) !== 1) { foreign += v; break; } // 外幣進來的（美股股利）是海外所得，另外算
      rows[k].sum += v; rows[k].count++;
      if (k === 'insurance') { const w = pol?.who?.trim() || '本人'; byWho.set(w, (byWho.get(w) ?? 0) + v); }
      break;
    }
  }
  for (const [k, r] of Object.entries(rows)) {
    r.sum = Math.max(0, Math.round(r.sum));
    if (manual[k] != null) { r.sum = Number(manual[k]) || 0; r.manual = true; }
  }
  const rules = rulesFor(year);
  const S = (k) => rows[k].sum;
  const insurance = rows.insurance.manual ? Math.min(S('insurance'), INSURANCE_MAX * Math.max(1, byWho.size))
    : Math.round([...byWho.values()].reduce((x, v) => x + Math.min(INSURANCE_MAX, Math.max(0, v)), 0));
  const gross = S('salary') + S('dividend') + S('interest');
  const donation = Math.min(S('donation'), Math.round(gross * 0.2));
  const itemized = insurance + S('nhi') + S('medical') + donation;
  const useItemized = itemized > rules.standard;
  const rent = Math.min(RENT_MAX, Math.max(0, S('rent') - S('subsidy')));
  const income = Math.max(0, S('salary') - rules.salary) + S('dividend') + Math.max(0, S('interest') - INTEREST_FREE);
  const taxable = Math.max(0, income - rules.exempt - Math.max(rules.standard, itemized) - rent);
  const credit = Math.round(Math.min(DIV_MAX, S('dividend') * DIV_RATE));
  const over = taxable > FIRST_BRACKET;
  return { year, rows, cats, rules, insurance, donation, itemized, useItemized, rent, gross, taxable, credit, over, foreign: Math.round(foreign), due: over ? null : Math.round(taxable * 0.05) - credit, who: [...byWho].sort((a, b) => cmp(a[0], b[0])) };
}
