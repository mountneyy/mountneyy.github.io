// 共用分帳本（像 Lightsplit）：拿到連結的人都能記，最後算誰該給誰多少。
// 連結長這樣：https://…/#split/<邀請碼>。邀請碼只在手機上，資料庫只存它的雜湊（lookup），
// 內容用邀請碼導出的鑰匙加密，所以沒有連結的人（包括開資料庫的人）看不到。
//
// 資料：
//   book   { name, currency, by?, type?, from?, to? }  群組，currency＝結算用的幣別；by＝建立的人；type、from、to 見 lib/grouplist.js
//   person { name, on?, c? }                         成員，on＝本人加入過了（別人先幫他加的名字沒有）；c＝頭像顏色
//   item   { kind: 'expense' | 'pay', title, cat, date, currency, amount, rate,
//            payer: 成員id, shares: { 成員id: 金額 }, note, payers?: { 成員id: 金額 } }
//          payers＝好幾個人一起付的時候，每個人各付多少（payer 是其中付最多的）
//          rate＝1 單位 item.currency 等於多少 book.currency；pay＝還款（payer 給 shares 裡那個人）

import { b64u, decryptJSON, encryptJSON, randomBytes } from './e2ee.js';
import { round2 } from './money.js';
import { settleSuggestions } from './groups.js';

const te = new TextEncoder();
const sha = async (s) => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export const newToken = () => b64u(randomBytes(18));
export const isToken = (t) => typeof t === 'string' && /^[A-Za-z0-9_-]{20,40}$/.test(t);

/** 邀請碼 → { lookup（給資料庫找帳本）, key（加解密） } */
export async function bookKeys(token) {
  const lookup = hex(await sha(`mountney-split-id:${token}`));
  const key = await crypto.subtle.importKey('raw', await sha(`mountney-split-key:${token}`), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return { lookup, key };
}
export const sealBook = (key, lookup, book) => encryptJSON(key, book, `book:${lookup}`);
export const openBook = (key, lookup, enc) => decryptJSON(key, enc, `book:${lookup}`);
export const sealRow = (key, lookup, id, kind, obj) => encryptJSON(key, obj, `${kind}:${lookup}:${id}`);
export const openRow = (key, lookup, id, kind, enc) => decryptJSON(key, enc, `${kind}:${lookup}:${id}`);

export const linkOf = (token, base = `${location.origin}${location.pathname}`) => `${base}#split/${token}`;

/** 新成員：挑一個還沒用過的頭像顏色（之後改名、有人加入都不會變） */
export function newPerson(people, name, more = {}) {
  const used = new Set(people.map((p) => p.c)); let c = 0; while (used.has(c) && c < 7) c++;
  return { name: name.trim().slice(0, 20), c: used.has(c) ? people.length % 8 : c, ...more };
}
export const editPerson = (p, patch) => ({ name: p.name, ...(p.c != null ? { c: p.c } : {}), ...(p.on ? { on: true } : {}), ...patch });

/** 誰付了多少：{ 成員id: 金額 } */
export const paysOf = (it) => (it.payers && it.kind !== 'pay' ? it.payers : { [it.payer]: Number(it.amount) });
/** 「我、小明」：誰付的 */
export const payerText = (it, nameOf, meId = null) => Object.entries(paysOf(it)).filter(([, v]) => v > 0).map(([id]) => (id === meId ? '我' : nameOf(id))).join('、');
/** 一筆換成帳本幣別的金額 */
export const inBook = (item, v) => round2(Number(v) * (Number(item.rate) || 1));

/** 每個成員的淨額（帳本幣別）：正＝別人欠他，負＝他欠別人 */
export function bookNets(people, items) {
  const net = Object.fromEntries(people.map((p) => [p.id, 0]));
  const add = (k, v) => { net[k] = round2((net[k] ?? 0) + v); };
  for (const it of items) {
    if (it.deleted) continue;
    for (const [pid, v] of Object.entries(paysOf(it))) add(pid, inBook(it, v));
    for (const [pid, v] of Object.entries(it.shares ?? {})) add(pid, -inBook(it, v));
  }
  return net;
}

export const bookSettles = (people, items) => settleSuggestions(bookNets(people, items));

/** 檢查一筆：金額、付的人、每人加總要等於總額 */
export function checkItem(it) {
  if (!(Number(it.amount) > 0)) return '請輸入金額';
  if (!it.payer) return '請選擇付款人';
  const keys = Object.keys(it.shares ?? {});
  if (!keys.length) return it.kind === 'pay' ? '請選擇收款人' : '請選擇分攤成員';
  const sum = round2(Object.values(it.shares).reduce((a, v) => a + Number(v), 0));
  if (Math.abs(sum - round2(Number(it.amount))) > 0.005) return `分攤合計 ${sum} 與總額 ${it.amount} 不符`;
  if (it.payers) {
    const v = Object.values(it.payers).map(Number);
    if (v.some((x) => !(x >= 0))) return '付款金額不可為負數';
    const paid = round2(v.reduce((a, x) => a + x, 0));
    if (Math.abs(paid - round2(Number(it.amount))) > 0.005) return `付款合計 ${paid} 與總額 ${it.amount} 不符`;
  }
  if (!(Number(it.rate) > 0)) return '匯率需大於 0';
  return null;
}

/** 我（meId）在這一筆的狀況：付了多少、我的那份（都是這筆的幣別） */
export function myPart(it, meId) {
  return { paid: Number(paysOf(it)[meId] ?? 0), share: Number(it.shares?.[meId] ?? 0) };
}

/** 自己的分類（從細到粗的名稱）→ 分帳本的圖示分類 */
const CAT_WORDS = [['coffee', /飲料|咖啡|紅茶|手搖/], ['plane', /機票|航空/], ['home', /住宿|旅館|飯店|民宿/], ['bus', /交通|捷運|車票|加油|停車|計程/], ['film', /娛樂|門票|電影|玩/], ['shirt', /衣|服飾|鞋/], ['food', /餐|飲食|吃|宵夜|零食|點心/], ['bag', /購物|日常|用品|伴手禮|紀念品|雜貨/]];
export function catOfNames(names) {
  for (const n of names) { const hit = CAT_WORDS.find(([, re]) => re.test(n)); if (hit) return hit[0]; }
  return 'receipt';
}
/** 項目名稱 → 圖示分類；看不出來回傳 null（不要亂換） */
const TITLE_WORDS = [
  ['coffee', /飲料|咖啡|紅茶|綠茶|奶茶|手搖|拿鐵|果汁|啤酒|酒吧|星巴克|珍奶/], ['plane', /機票|航空|飛機|班機/], ['home', /住宿|旅館|飯店|民宿|青旅|房租|房費|水電|瓦斯|網路費|hotel|airbnb/i],
  ['bus', /地鐵|捷運|公車|巴士|火車|高鐵|台鐵|新幹線|計程車|車票|車資|加油|停車|租車|機場快線|西瓜卡|uber|taxi|grab/i], ['film', /門票|電影|樂園|環球|迪士尼|ktv|唱歌|展覽|演唱會|密室|遊樂|票券|水族館/i],
  ['shirt', /衣|褲|鞋|襪|帽|uniqlo|gu\b/i], ['food', /餐|宵夜|便當|[飯麵粥餃鍋燒烤]|壽司|拉麵|牛排|火鍋|居酒屋|小吃|甜點|蛋糕|麵包|冰淇淋|漢堡|披薩|生魚片|吃/],
  ['bag', /超市|超商|藥妝|便利商店|全家|7-?11|全聯|家樂福|唐吉|伴手禮|紀念品|日用品|衛生紙|購物|買/],
];
export const catOfTitle = (title) => TITLE_WORDS.find(([, re]) => re.test(title))?.[0] ?? null;

/** 這一筆跟我有沒有關係（要不要進我的帳本） */
export const involves = (it, meId) => (it.kind === 'pay' ? it.payer === meId || it.shares?.[meId] != null : Number(paysOf(it)[meId] ?? 0) > 0 || Number(it.shares?.[meId] ?? 0) > 0);

/** 一筆的指紋：會影響我帳本的內容變了，指紋就不一樣（用來發現「別人改過這筆」） */
export function itemSig(it, meId) {
  const { paid, share } = myPart(it, meId);
  const s = [it.kind, it.date, it.currency, Number(it.rate), paid > 0 ? 1 : 0, paid, share, it.kind === 'pay' ? Object.keys(it.shares ?? {})[0] : '', it.title ?? ''].join('|');
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** 固定的 id：同一筆、同樣內容算出來都一樣，兩支手機同時記也不會變兩筆 */
export function fixedId(text) {
  const h = [0x811c9dc5, 0x01000193, 0x9e3779b9, 0x85ebca6b];
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); for (let k = 0; k < 4; k++) { h[k] = Math.imul(h[k] ^ (c + k * 97), 0x01000193 + k * 2); h[k] ^= h[k] >>> 13; } }
  for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k] ^ h[(k + 1) % 4], 0x85ebca6b) >>> 0;
  const x = h.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-8${x.slice(17, 20)}-${x.slice(20, 32)}`;
}

/**
 * 一筆分帳要記進我帳本的交易（跟我無關就是空陣列）。group_id＝這筆的 id，改、刪時整組換掉。
 * 我付的比我的部分少（好幾個人一起付）：付的那些記支出，差的記成從應收款付。
 * 我付的：我的部分記支出、幫別人付的轉進「應收款」；別人付的：我的部分記成從應收款付（＝我欠大家）；還款：轉帳。
 * 應收款的對象是帳本名稱，金額照帳本的匯率算，所以跟分帳本的結算對得起來。
 * acc＝我付錢或收錢的帳戶；accRate＝那個帳戶幣別 → 台幣；feePct＝信用卡海外手續費（%，沒有人幫忙分，算我的）
 */
export function ledgerRows({ name, currency = 'TWD', item, meId, people, toTwd = 1, foId, acc, accRate = 1, feePct = 0, categoryId, at, uid }) {
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? '';
  const plain = item.currency === 'TWD' && currency === 'TWD';
  const twd = (v) => { const x = inBook(item, v) * toTwd; return plain ? round2(x) : Math.round(x); };
  const { paid, share } = myPart(item, meId);
  const base = { occurred_at: at, group_id: item.id, source: 'split', is_exception: false };
  /** v（這筆的幣別）、t（台幣）→ 帳戶幣別的金額 */
  const inAcc = (v, t) => (acc.currency === 'TWD' ? { amount: t, fx_rate: 1 } : { amount: acc.currency === item.currency ? round2(v) : round2(t / accRate), fx_rate: accRate });
  if (item.kind === 'pay') {
    const to = Object.keys(item.shares)[0]; const t = twd(item.amount);
    if (!(t > 0) || (item.payer !== meId && to !== meId) || item.payer === to) return [];
    const mine = inAcc(item.amount, t);
    return [item.payer === meId
      ? { ...base, id: uid(), type: 'transfer', account_id: acc.id, ...mine, to_account_id: foId, to_amount: t, to_fx_rate: 1, note: `還 ${nameOf(to)}（${name}）`, counterparty: name }
      : { ...base, id: uid(), type: 'transfer', account_id: foId, amount: t, fx_rate: 1, to_account_id: acc.id, to_amount: mine.amount, to_fx_rate: mine.fx_rate, note: `${nameOf(item.payer)} 還款（${name}）`, counterparty: name }];
  }
  const orig = (v) => (item.currency !== 'TWD' && v > 0 ? { orig_currency: item.currency, orig_amount: round2(v) } : {});
  const by = Object.entries(paysOf(item)).filter(([id, v]) => v > 0 && id !== meId).map(([id]) => nameOf(id)).join('、');
  const owe = (v) => { const t = twd(share) - twd(share - v); return t > 0 ? [{ ...base, id: uid(), type: 'expense', account_id: foId, amount: round2(t), fx_rate: 1, category_id: categoryId, note: `${item.title}（${by}付）`, counterparty: name, ...orig(v) }] : []; };
  if (!(paid > 0)) return owe(share);
  if (share - paid > 0.005) return [...ledgerRows({ name, currency, item: { ...item, payers: undefined, payer: meId, amount: paid, shares: { [meId]: paid } }, meId, people, toTwd, foId, acc, accRate, feePct, categoryId, at, uid }), ...owe(round2(share - paid))];
  const rows = [];
  const others = round2(twd(paid) - twd(share)); const rest = round2(paid - share);
  const push = (m, o) => { if (m.amount > 0) rows.push({ ...base, id: uid(), account_id: acc.id, ...m, ...o }); };
  if (acc.currency === 'TWD') {
    const all = item.currency === 'TWD' ? twd(paid) : Math.round(inBook(item, paid) * toTwd * (1 + feePct / 100));
    push({ amount: round2(all - others), fx_rate: 1 }, { type: 'expense', category_id: categoryId, note: share > 0 ? item.title : `${item.title}（手續費）`, counterparty: null, ...orig(share) });
  } else push(inAcc(share, twd(share)), { type: 'expense', category_id: categoryId, note: item.title, counterparty: null });
  if (others > 0) push(inAcc(rest, others), { type: 'transfer', to_account_id: foId, to_amount: others, to_fx_rate: 1, note: `${item.title}（代墊）`, counterparty: name });
  return rows;
}

/**
 * 分帳本和我的帳本對一對。rowsOf(id)＝帳本裡屬於這筆的交易。entry＝settings.splitBooks 裡這本：
 *   rec: 記過的 id、sig: { id: 指紋 | '-'（說過不用記）}
 * 回傳 [{ item, id, state: 'new'｜'changed'｜'gone' }]，都對得上就是空陣列
 */
export function outOfSync({ items, meId, entry, rowsOf }) {
  const rec = new Set(entry?.rec ?? []); const sig = entry?.sig ?? {};
  const out = [];
  for (const it of items) {
    const rel = involves(it, meId); const has = rowsOf(it.id).length > 0;
    if (!has && !rec.has(it.id)) { if (rel) out.push({ id: it.id, item: it, state: 'new' }); continue; }
    if (has && sig[it.id] && sig[it.id] !== '-' && sig[it.id] !== itemSig(it, meId)) out.push({ id: it.id, item: it, state: 'changed' });
  }
  const live = new Set(items.map((i) => i.id));
  for (const id of Object.keys(sig)) if (!live.has(id) && rowsOf(id).length) out.push({ id, item: null, state: 'gone' });
  return out;
}
