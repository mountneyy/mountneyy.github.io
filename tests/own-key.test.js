// 「只有我能解開」、自己的備份檔。資料都是假的。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { decryptJSON, importDataKey, newDataKeyRaw, newRecoveryCode, unwrapOwnKey, wrapOwnKey } from '../src/lib/e2ee.js';
import { createEncryptedBackend } from '../src/data/encrypted.js';
import { makeMyBackup, openBackupFile } from '../src/lib/backupFile.js';

const key = () => importDataKey(newDataKeyRaw());
function server() {
  const db = {}; const T = (t) => (db[t] ??= new Map()); const id = (t, r) => (t === 'profiles' ? r.user_id : r.id);
  return {
    db,
    async loadAll() { return Object.fromEntries(Object.keys(db).map((t) => [t, [...T(t).values()].map((r) => ({ ...r }))])); },
    async insert(t, rows) { return rows.map((r) => { T(t).set(id(t, r), { ...(T(t).get(id(t, r)) ?? {}), ...r }); return { ...T(t).get(id(t, r)) }; }); },
    async update(t, k, p) { T(t).set(k, { ...T(t).get(k), ...p }); return { ...T(t).get(k) }; },
    async restoreBackup(d) { for (const t of Object.keys(db)) T(t).clear(); for (const [t, rows] of Object.entries(d.tables)) for (const r of rows) T(t).set(id(t, r), r); },
    e2ee: { async rekey(t, rows) { for (const r of rows) { const x = T(t).get(r.id); if (x.enc.startsWith('v1.')) x.enc = r.enc; } } },
  };
}
const ROWS = (be) => Promise.all([
  be.insert('accounts', [{ id: 'a1', user_id: 'u1', name: '小豬', opening_balance: 500, type: 'cash' }]),
  be.insert('transactions', [{ id: 't1', user_id: 'u1', amount: 77, fx_rate: 1, note: '蛋餅', type: 'expense' }]),
  be.insert('profiles', [{ user_id: 'u1', settings: { theme: 'pink' } }]),
]);

test('復原碼：24 個字，小寫、空格都認；打錯會說', async () => {
  const code = newRecoveryCode(); expect(code).toMatch(/^([A-HJ-NP-Z2-9]{4}-){5}[A-HJ-NP-Z2-9]{4}$/);
  const raw = newDataKeyRaw(); const wrap = await wrapOwnKey(raw, code);
  expect(wrap).toMatch(/^v1\.[A-Za-z0-9+/=]{40,1900}$/); // 跟資料庫 e2ee_set_own 的格式一致
  expect(await unwrapOwnKey(wrap, code.toLowerCase().replaceAll('-', ' '))).toBeTruthy();
  await expect(unwrapOwnKey(wrap, newRecoveryCode())).rejects.toThrow('復原碼不對');
  await expect(unwrapOwnKey(wrap, 'ABCD')).rejects.toThrow('24');
});
test('換鑰匙：中途斷掉也讀得到，換完之後伺服器的鑰匙解不開', async () => {
  const s = server(); const old = await key(); const own = await key();
  await ROWS(createEncryptedBackend(s, { key: old, userId: 'u1' }));
  const be = createEncryptedBackend(s, { key: old, ownKey: own, userId: 'u1' });
  // 只換了一張表就斷線
  const raw = await s.loadAll(); await be.rekey({ accounts: raw.accounts });
  let all = await be.loadAll(); expect(all.accounts[0].name).toBe('小豬'); expect(all.transactions[0].note).toBe('蛋餅');
  expect(await be.rekey(await s.loadAll())).toBe(2);
  all = await be.loadAll(); expect(all.transactions[0].amount).toBe(77); expect(all.profiles[0].settings.theme).toBe('pink');
  for (const t of ['accounts', 'transactions', 'profiles']) for (const r of s.db[t].values()) { expect(r.enc.startsWith('v2.')).toBe(true); await expect(decryptJSON(old, r.enc, `${t}:${r.id ?? r.user_id}`)).rejects.toThrow(); }
  await be.update('transactions', 't1', { note: '改' }); expect(s.db.transactions.get('t1').enc.startsWith('v2.')).toBe(true);
  // 沒有鑰匙的裝置讀不到
  await expect(createEncryptedBackend(s, { key: old, userId: 'u1' }).loadAll()).rejects.toThrow();
});
test('自己的備份：下載 → 清空 → 還原，內容一樣，送到伺服器的沒有原文', async () => {
  const s = server(); const be = createEncryptedBackend(s, { key: await key(), userId: 'u1' });
  await ROWS(be); const before = await be.loadAll();
  const { bytes, name } = await makeMyBackup(before, 'u1', 'my-long-password'); expect(name).toMatch(/^Mountney-\d{4}-\d\d-\d\d\.glbk$/);
  expect(new TextDecoder().decode(bytes)).not.toContain('蛋餅');
  const { payload, summary } = await openBackupFile(bytes, async () => 'my-long-password'); expect(summary.user).toBe('u1');
  await be.update('transactions', 't1', { amount: 1 });
  await be.restoreBackup(payload.data, summary.user);
  expect(JSON.stringify([...s.db.transactions.values(), ...s.db.accounts.values()])).not.toMatch(/蛋餅|小豬/);
  const after = await be.loadAll(); expect(after.transactions[0]).toMatchObject({ amount: 77, note: '蛋餅' }); expect(after.accounts[0].name).toBe('小豬');
});
test('app 裡沒有執行時才從外面抓的程式', () => {
  expect(readFileSync(new URL('../src/data/supabase.js', import.meta.url), 'utf8')).not.toMatch(/https:\/\/cdn|import\(/);
  for (const f of ['deploy.yml', 'market-data.yml']) for (const m of readFileSync(new URL(`../.github/workflows/${f}`, import.meta.url), 'utf8').matchAll(/uses: (\S+)/g)) expect(m[1]).toMatch(/@[0-9a-f]{40}$/);
});
test('Edge Function 用的備份程式跟 scripts 一樣', () => {
  for (const f of ['backup-crypto.mjs', 'backup-github.mjs']) expect(readFileSync(new URL(`../supabase/functions/backup/${f}`, import.meta.url), 'utf8')).toBe(readFileSync(new URL(`../scripts/${f}`, import.meta.url), 'utf8'));
});
