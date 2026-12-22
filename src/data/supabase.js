// 正式模式的後端：Supabase（Postgres＋Auth）。
// supabase-js 固定版本、打包進 app 裡（以前是打開 app 時從外部 CDN 抓最新版，CDN 被動手腳就全部中招）。
// 前端只放 publishable key；所有權限由資料庫的 Row Level Security 保證。

import { createClient as sdkClient } from '@supabase/supabase-js';
import { TABLES } from './relations.js';

const PAGE = 1000;
// 分頁要有固定順序；不是每張表都有 id 欄位
const ORDER = { profiles: ['user_id'], fx_rates: ['currency', 'rate_date'], stock_prices: ['market', 'symbol', 'price_date'] };
const CHUNK = 500;

const unwrap = ({ data, error }) => { if (error) throw error; return data; };

export async function createSupabaseBackend({ url, key, createClient: injected }) {
  const createClient = injected ?? sdkClient; // 測試時可以換成假的
  const sb = createClient(url, key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, experimental: { passkey: true } },
  });

  const toUser = (u) => (u ? { id: u.id, email: u.email, demo: false } : null);

  /** 讀整張表：第一頁順便拿總筆數，剩下的頁同時抓 */
  async function selectAll(table, build = (q) => q) {
    const page = (from, count) => {
      let q = build(sb.from(table).select('*', count ? { count: 'exact' } : undefined));
      for (const col of ORDER[table] ?? ['id']) q = q.order(col);
      return q.range(from, from + PAGE - 1);
    };
    const first = await page(0, true);
    if (first.error) throw first.error;
    const out = [...first.data];
    const total = first.count ?? out.length;
    if (out.length < PAGE || total <= PAGE) return out;
    const rest = await Promise.all(Array.from({ length: Math.ceil(total / PAGE) - 1 }, (_, i) => page((i + 1) * PAGE).then(unwrap)));
    for (const rows of rest) out.push(...rows);
    return out;
  }

  const redirect = () => `${location.origin}${location.pathname}`;

  return {
    kind: 'supabase',
    client: sb,
    async getUser() {
      const { data } = await sb.auth.getSession();
      return toUser(data.session?.user);
    },
    onAuth(cb) {
      const { data } = sb.auth.onAuthStateChange((event, session) => cb(toUser(session?.user), event));
      return () => data.subscription.unsubscribe();
    },
    async signUp(email, password) {
      return unwrap(await sb.auth.signUp({ email, password, options: { emailRedirectTo: redirect() } }));
    },
    async signIn(email, password) { return unwrap(await sb.auth.signInWithPassword({ email, password })); },
    async resetPassword(email) { return unwrap(await sb.auth.resetPasswordForEmail(email, { redirectTo: redirect() })); },
    async updatePassword(password) { return unwrap(await sb.auth.updateUser({ password })); },
    async signOut() { await sb.auth.signOut(); },
    /** 倉鼠補償／禮物（只有道具名稱，由管理者放進去；領完刪掉） */
    hamsterGifts: {
      async list() { return unwrap(await sb.from('hamster_gifts').select('id, gift')); },
      async remove(ids) { unwrap(await sb.from('hamster_gifts').delete().in('id', ids)); },
    },
    /** 自動備份的狀態（上次快照、上次異地備份的時間），只有時間沒有資料內容 */
    /** 備份密碼（只有管理者拿得到，其他人回 null）、確認抄好了 */
    backupSecret: {
      get: async () => unwrap(await sb.rpc('my_backup_secret')),
      saved: async (tail) => unwrap(await sb.rpc('my_backup_secret_saved', { p_tail: tail })),
    },
    async backupStatus() { return unwrap(await sb.rpc('backup_status')); },
    /** 用備份檔的資料覆蓋自己帳號的全部資料（覆蓋前資料庫會自動再存一份快照） */
    async restoreBackup(data, fromUser) { return unwrap(await sb.rpc('restore_my_backup', { p_data: data, p_from_user: fromUser })); },
    async deleteAccount() {
      unwrap(await sb.rpc('delete_my_account'));
      await sb.auth.signOut({ scope: 'local' });
    },
    passkey: {
      supported: typeof window !== 'undefined' && !!window.PublicKeyCredential && typeof sb.auth.signInWithPasskey === 'function',
      signIn: async () => unwrap(await sb.auth.signInWithPasskey()),
      register: async () => unwrap(await sb.auth.registerPasskey()),
      list: async () => unwrap(await sb.auth.passkey.list()) ?? [],
      remove: async (passkeyId) => unwrap(await sb.auth.passkey.delete({ passkeyId })),
    },

    async loadAll() {
      const entries = await Promise.all(TABLES.map(async (t) => [t, await selectAll(t)]));
      return Object.fromEntries(entries);
    },

    /** 公開資料：用到的幣別的匯率、持有股票最近 13 個月的收盤價 */
    async loadShared({ currencies = [], symbols = [], since }) {
      const [fx_rates, stock_prices] = await Promise.all([
        currencies.length ? selectAll('fx_rates', (q) => q.in('currency', currencies)) : [],
        symbols.length ? selectAll('stock_prices', (q) => q.in('symbol', symbols).gte('price_date', since)) : [],
      ]);
      return { fx_rates, stock_prices };
    },

    async insert(table, rows, { ignoreDuplicates = false, onConflict } = {}) {
      const out = [];
      for (let i = 0; i < rows.length; i += CHUNK) {
        const chunk = rows.slice(i, i + CHUNK);
        const q = sb.from(table);
        const res = ignoreDuplicates || onConflict
          ? await q.upsert(chunk, { onConflict, ignoreDuplicates, defaultToNull: false }).select()
          : await q.insert(chunk, { defaultToNull: false }).select();
        out.push(...unwrap(res));
      }
      return out;
    },

    async update(table, id, patch) {
      const keyCol = table === 'profiles' ? 'user_id' : 'id';
      return unwrap(await sb.from(table).update(patch).eq(keyCol, id).select().single());
    },

    /** 單列（加密帳號部分更新時，快取裡找不到完整內容才用） */
    async getRow(table, id) {
      const keyCol = table === 'profiles' ? 'user_id' : 'id';
      return unwrap(await sb.from(table).select('*').eq(keyCol, id).maybeSingle());
    },

    /** 資料加密：拿自己的鑰匙（不加密名單回 exempt）、回報要抓股價的代號 */
    e2ee: {
      async key() { return unwrap(await sb.rpc('e2ee_key')); },
      async setOwn(wrap) { unwrap(await sb.rpc('e2ee_set_own', { p_wrap: wrap })); },
      async rekey(table, rows) { if (rows.length) unwrap(await sb.rpc('e2ee_rekey', { p_table: table, p_rows: rows })); },
      async ownDone() { unwrap(await sb.rpc('e2ee_own_done')); },
      async trackSymbols(items) { if (items.length) unwrap(await sb.rpc('track_symbols', { items })); },
    },

    /** 共用分帳本（訪客也能用，靠 lookup） */
    split: {
      get: async (lookup, since) => unwrap(await sb.rpc('split_get', { p_lookup: lookup, p_since: since ?? null })),
      create: async (lookup, enc) => unwrap(await sb.rpc('split_create', { p_lookup: lookup, p_enc: enc })),
      rename: async (lookup, enc) => unwrap(await sb.rpc('split_rename', { p_lookup: lookup, p_enc: enc })),
      put: async (lookup, id, kind, enc, deleted = false) => unwrap(await sb.rpc('split_put', { p_lookup: lookup, p_id: id, p_kind: kind, p_enc: enc, p_deleted: deleted })),
      rate: async (currency, date) => unwrap(await sb.rpc('split_rate', { p_currency: currency, p_date: date })),
    },

    /** 捷徑／信箱用的記帳碼（只存雜湊，原本的碼只在產生時顯示一次） */
    inboxTokens: {
      list: async () => unwrap(await sb.from('inbox_tokens').select('id,label,created_at,last_used_at').order('created_at')) ?? [],
      add: async (row) => unwrap(await sb.from('inbox_tokens').insert([row]).select('id,label,created_at,last_used_at').single()),
      remove: async (id) => { unwrap(await sb.from('inbox_tokens').delete().eq('id', id)); },
    },
    inboxUrl: `${url.replace(/\/$/, '')}/rest/v1/rpc/inbox_add`,
    cardUrl: `${url.replace(/\/$/, '')}/rest/v1/rpc/inbox_add_card`,
    cardTextUrl: `${url.replace(/\/$/, '')}/rest/v1/rpc/inbox_add_text`,
    /** 試解析一則通知（Android 教學頁用，不會存） */
    parseCardText: async (text) => unwrap(await sb.rpc('card_parse_any', { p_text: text })),
    inboxKey: key,

    /** 多筆改成同樣的內容（一次 100 筆） */
    async updateMany(table, ids, patch) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) {
        out.push(...unwrap(await sb.from(table).update(patch).in('id', ids.slice(i, i + 100)).select()));
      }
      return out;
    },

    async remove(table, ids) {
      // id 放在網址裡，一次 100 個以免網址太長
      for (let i = 0; i < ids.length; i += 100) {
        unwrap(await sb.from(table).delete().in('id', ids.slice(i, i + 100)));
      }
    },

    /** 刪掉之前從某個 App 匯入的交易（重新匯入用）；source：'cw_import'｜'moneyplus_import' */
    async removeImported(source = 'cw_import') {
      unwrap(await sb.from('transactions').delete().eq('source', source));
    },
  };
}
