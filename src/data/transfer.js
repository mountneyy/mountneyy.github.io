// 把整本帳搬到另一個地方：iPhone 的 Safari 和主畫面的 App 是分開存資料的，不會自己跟過去。
// 做法是複製成一段文字，在另一邊按「貼上資料」。全程不經過伺服器。
import { toBase64 } from '../../scripts/backup-crypto.mjs';
import { makeMyBackup, openBackupFile } from '../lib/backupFile.js';

const MARK = 'MOUNTNEY1.';
const fromBase64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
export const NO_DATA = '沒有可以貼上的資料。回到原本的地方按「複製我的資料」，再過來貼一次。';

export async function packText(tables, userId, now = new Date()) {
  const profiles = (tables.profiles ?? []).map((p) => { const { copiedAt, ...settings } = p.settings ?? {}; return { ...p, settings }; }); // eslint-disable-line no-unused-vars
  const { bytes } = await makeMyBackup({ ...tables, profiles }, userId, '', now);
  return `Mountney 帳本（在 App 裡按「貼上資料」）\n${MARK}${toBase64(bytes)}`;
}

export async function unpackText(text) {
  const m = String(text ?? '').match(/MOUNTNEY1\.([A-Za-z0-9+/=\s]+)/);
  if (!m) throw new Error(NO_DATA);
  try { return await openBackupFile(fromBase64(m[1].replace(/\s/g, '')), () => null); } catch { throw new Error('資料沒有複製完整，請再複製一次。'); }
}
