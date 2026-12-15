// 共用分帳本（像 Lightsplit）：拿到連結的人都能記，最後算誰該給誰多少。
// 連結長這樣：https://…/#split/<邀請碼>。邀請碼只在手機上，資料庫只存它的雜湊（lookup），
// 內容用邀請碼導出的鑰匙加密，所以沒有連結的人（包括開資料庫的人）看不到。
//
// 資料：
//   book   { name, currency }                       帳本，currency＝結算用的幣別
//   person { name }                                  成員
//   item   { kind: 'expense' | 'pay', title, cat, date, currency, amount, rate,
//            payer: 成員id, shares: { 成員id: 金額 }, note }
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

/** 一筆換成帳本幣別的金額 */
export const inBook = (item, v) => round2(Number(v) * (Number(item.rate) || 1));

/** 每個成員的淨額（帳本幣別）：正＝別人欠他，負＝他欠別人 */
export function bookNets(people, items) {
  const net = Object.fromEntries(people.map((p) => [p.id, 0]));
  const add = (k, v) => { net[k] = round2((net[k] ?? 0) + v); };
  for (const it of items) {
    if (it.deleted) continue;
    add(it.payer, inBook(it, it.amount));
    for (const [pid, v] of Object.entries(it.shares ?? {})) add(pid, -inBook(it, v));
  }
  return net;
}

export const bookSettles = (people, items) => settleSuggestions(bookNets(people, items));

/** 檢查一筆：金額、付的人、每人加總要等於總額 */
export function checkItem(it) {
  if (!(Number(it.amount) > 0)) return '請填金額';
  if (!it.payer) return '請選誰付的';
  const keys = Object.keys(it.shares ?? {});
  if (!keys.length) return it.kind === 'pay' ? '請選付給誰' : '請選要分的人';
  const sum = round2(Object.values(it.shares).reduce((a, v) => a + Number(v), 0));
  if (Math.abs(sum - round2(Number(it.amount))) > 0.005) return `每個人加起來是 ${sum}，跟總額 ${it.amount} 不一樣`;
  if (!(Number(it.rate) > 0)) return '匯率要大於 0';
  return null;
}

/** 我（meId）在這一筆的狀況：付了多少、我的那份（都是這筆的幣別） */
export function myPart(it, meId) {
  return { paid: it.payer === meId ? Number(it.amount) : 0, share: Number(it.shares?.[meId] ?? 0) };
}

/**
 * 記到自己帳本要帶入的表單（台幣）。toTwd：book 幣別 → 台幣的倍數。
 * 我付的：總額記支出、勾分帳、自己的部分＝我的那份；別人付的：我的那份記成從應收款付的支出；還款：轉帳。
 */
export function ledgerDraft({ book, item, meId, people, toTwd = 1, foId }) {
  const nameOf = (id) => people.find((p) => p.id === id)?.name ?? '';
  const twd = (v) => round2(inBook(item, v) * toTwd);
  const cp = book.name;
  const tag = item.currency !== 'TWD' ? `（${item.currency} ${Number(item.amount)}）` : '';
  const date = `${item.date}T12:00:00`;
  const { paid, share } = myPart(item, meId);
  if (item.kind === 'pay') {
    const to = Object.keys(item.shares)[0];
    if (item.payer === meId) return { type: 'transfer', to_account_id: foId, amount: twd(item.amount), counterparty: cp, note: `還 ${nameOf(to)}（${cp}）`, occurred_at: date };
    if (to === meId) return { type: 'transfer', account_id: foId, amount: twd(item.amount), counterparty: cp, note: `${nameOf(item.payer)} 還款（${cp}）`, occurred_at: date };
    return null;
  }
  if (paid > 0) {
    if (Math.abs(share - paid) < 0.005) return { type: 'expense', amount: twd(paid), note: `${item.title}${tag}`, occurred_at: date };
    return { type: 'expense', amount: twd(paid), split_mine: twd(share), counterparty: cp, note: `${item.title}${tag}`, occurred_at: date };
  }
  if (share > 0) return { type: 'expense', account_id: foId, amount: twd(share), counterparty: cp, note: `${item.title}（${nameOf(item.payer)}付）${tag}`, occurred_at: date };
  return null;
}
