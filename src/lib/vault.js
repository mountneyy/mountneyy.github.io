// 雲端同步的核心（不碰網路、不碰畫面）：從鑰匙算出帳本編號、加解密、兩台裝置都改過時的合併
import { TABLES } from '../data/relations.js';
import { toBase64 } from '../../scripts/backup-crypto.mjs';

const te = new TextEncoder();
export const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (s) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
export const b64 = toBase64;
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const newSecret = () => crypto.getRandomValues(new Uint8Array(32));

/** S → { id：雲端找哪一份, auth：證明是本人, key：加密用，不會離開手機 } */
export async function deriveVault(secret) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const p = (info) => ({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('mountney-cloud-v1'), info: te.encode(info) });
  return {
    id: hex(await crypto.subtle.deriveBits(p('id'), base, 128)),
    auth: hex(await crypto.subtle.deriveBits(p('auth'), base, 256)),
    key: await crypto.subtle.deriveKey(p('data'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
  };
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
const aad = (v) => te.encode(`mountney:${v.id}`);
/** 整本帳 → 壓縮、加密。格式：版本 1 byte（1＝有壓縮、2＝沒壓縮）＋ iv 12 bytes ＋ 密文 */
export async function seal(v, json) {
  const zip = typeof CompressionStream !== 'undefined';
  const body = zip ? await pipe(te.encode(json), new CompressionStream('gzip')) : te.encode(json);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(v) }, v.key, body));
  const out = new Uint8Array(13 + ct.length); out[0] = zip ? 1 : 2; out.set(iv, 1); out.set(ct, 13);
  return out;
}
export async function unseal(v, bytes) {
  let body;
  try { body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(1, 13), additionalData: aad(v) }, v.key, bytes.slice(13))); } catch { throw new Error('雲端資料無法解密'); }
  if (bytes[0] === 1) body = await pipe(body, new DecompressionStream('gzip'));
  const x = JSON.parse(new TextDecoder().decode(body));
  if (!x?.uid || !x.tables?.accounts) throw new Error('雲端資料格式不正確');
  return x;
}
export const digest = async (json) => hex(await crypto.subtle.digest('SHA-256', te.encode(json)));

// ---------------------------------------------------------------- 合併
export function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined); const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
}
const keyOf = { profiles: () => 'me', manual_prices: (r) => `${r.market}|${r.symbol}|${r.price_date}` };
const index = (t, rows) => new Map((rows ?? []).map((r) => [(keyOf[t] ?? ((x) => x.id))(r), r]));
/** 三方比較：沒改過的那邊聽有改的；兩邊都改了用 both 決定 */
const pick = (b, m, t, both) => (same(m, b) ? t : same(t, b) || same(m, t) ? m : both(m, t));

function mergeSettings(b = {}, m = {}, t = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) { const v = pick(b[k], m[k], t[k], (x) => x); if (v !== undefined) out[k] = v; }
  return out;
}

/** 指到帳戶、分類的欄位：另一台剛好把它刪掉時，要把它救回來，不然那筆帳會壞掉 */
const NEEDS = {
  accounts: { transactions: ['account_id', 'to_account_id'], templates: ['account_id', 'to_account_id'], recurring_rules: ['account_id', 'to_account_id'], subscriptions: ['account_id'], stock_trades: ['brokerage_account_id', 'settlement_account_id'], dividends: ['brokerage_account_id', 'deposit_account_id'] },
  categories: { transactions: ['category_id'], templates: ['category_id'], recurring_rules: ['category_id'], subscriptions: ['category_id'], categories: ['parent_id'] },
};

/**
 * base：上次同步時的樣子、mine：這台現在的、theirs：雲端上別台存的 → 合在一起的 tables。
 * 只改過一邊的照那邊；同一筆兩邊都改，交易看誰比較晚改，其他用這台的；一邊刪、一邊改的保留。
 */
export function merge(base, mine, theirs) {
  const out = {};
  for (const t of TABLES) {
    const [b, m, r] = [base, mine, theirs].map((x) => index(t, x?.[t]));
    const both = (x, y) => {
      if (!x || !y) return x ?? y;
      if (t === 'profiles') return { ...y, ...x, settings: mergeSettings(b.get('me')?.settings, x.settings, y.settings) };
      return x.updated_at && y.updated_at && y.updated_at > x.updated_at ? y : x;
    };
    out[t] = [...new Set([...r.keys(), ...m.keys()])].map((k) => pick(b.get(k), m.get(k), r.get(k), both)).filter(Boolean);
  }
  // 救回還有人在用的帳戶、分類
  for (const [parent, users] of Object.entries(NEEDS)) {
    const pool = new Map([...index(parent, base?.[parent]), ...index(parent, theirs[parent]), ...index(parent, mine[parent])]);
    for (let again = true; again;) {
      again = false; const have = new Set(out[parent].map((r) => r.id));
      for (const [t, fields] of Object.entries(users)) for (const row of out[t]) for (const f of fields) if (row[f] && !have.has(row[f]) && pool.has(row[f])) { have.add(row[f]); out[parent].push(pool.get(row[f])); again = true; }
    }
  }
  // 固定收支同一期：兩台各產生一筆待確認。留處理過的（都處理過就留雲端那筆，這台多記的那筆拿掉）
  const theirIds = new Set((theirs.pending_items ?? []).map((p) => p.id));
  const best = new Map(); const drop = new Map();
  const score = (p) => (p.status !== 'pending' ? 2 : 0) + (theirIds.has(p.id) ? 1 : 0);
  for (const p of out.pending_items) {
    const k = p.recurring_id ? `r|${p.recurring_id}|${p.due_date}` : p.dedupe_key ? `d|${p.dedupe_key}` : null; if (!k) continue;
    const q = best.get(k); if (!q) { best.set(k, p); continue; }
    const [keep, lose] = score(p) > score(q) || (score(p) === score(q) && p.id < q.id) ? [p, q] : [q, p];
    best.set(k, keep); drop.set(lose.id, keep);
  }
  if (drop.size) {
    out.pending_items = out.pending_items.filter((p) => !drop.has(p.id));
    out.transactions = out.transactions.filter((x) => !drop.has(x.pending_item_id));
  }
  // 主人已經不在的子項目
  const ids = (t) => new Set(out[t].map((r) => r.id));
  for (let n = -1; n !== out.transactions.length;) { n = out.transactions.length; const tx = ids('transactions'); out.transactions = out.transactions.filter((x) => (!x.parent_id || tx.has(x.parent_id)) && (!x.refund_of || tx.has(x.refund_of))); }
  const tx = ids('transactions'); const rec = ids('recurring_rules'); const nul = (t, f, set) => { out[t] = out[t].map((r) => (r[f] && !set.has(r[f]) ? { ...r, [f]: null } : r)); };
  out.pending_items = out.pending_items.filter((p) => !p.recurring_id || rec.has(p.recurring_id));
  out.dividends = out.dividends.filter((d) => !d.transaction_id || tx.has(d.transaction_id));
  const pend = ids('pending_items');
  nul('transactions', 'pending_item_id', pend); nul('stock_trades', 'pending_item_id', pend); nul('stock_trades', 'settlement_txn_id', tx); nul('stock_trades', 'pnl_txn_id', tx); nul('subscriptions', 'recurring_id', rec);
  // 兩台各開了同名的帳戶：後面那個加編號
  const names = new Set();
  out.accounts = out.accounts.map((a) => { let n = a.name; for (let i = 2; names.has(n); i++) n = `${a.name}（${i}）`; names.add(n); return n === a.name ? a : { ...a, name: n }; });
  return out;
}
