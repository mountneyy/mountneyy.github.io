// 不註冊、資料只在手機的人：首頁一次只提醒一件最重要的事
import { addDays, localDate } from './dates.js';
import { recordDays } from './hamster.js';

export const BACKUP_DAYS = 7;   // 幾天沒備份就提醒
export const BACKUP_NEW = 10;   // 而且這段時間至少多記了幾筆
export const WANT_DAYS = 10;    // 記了幾天之後才問要不要 App 版
export const SNOOZE_DAYS = 3;

export const snoozed = (s, key, today) => (s.snooze?.[key] ?? '') > today;
export const snoozePatch = (s, key, today, days = SNOOZE_DAYS) => ({ snooze: { ...s.snooze, [key]: addDays(today, days) } });

/** 回傳 'install' | 'moved' | 'money' | 'backup' | 'want' | null */
export function nextCard({ settings: s, transactions, since }, env, today) {
  const n = transactions.length;
  if (!n) return null;
  const phone = env.os !== 'other';
  if (phone && !env.standalone && s.copiedAt) return 'moved';
  if (phone && !env.standalone && !snoozed(s, 'install', today)) return 'install';
  const days = recordDays(transactions).size;
  if (!s.moneyAsked && (n >= 3 || days >= 2)) return 'money';
  const last = s.lastBackup ?? { at: localDate(since), n: 0 };
  if (n - last.n >= BACKUP_NEW && addDays(last.at, BACKUP_DAYS) <= today && !snoozed(s, 'backup', today)) return 'backup';
  if (!s.want && days >= WANT_DAYS) return 'want';
  return null;
}

/** 每天最多傳兩次的匿名統計：今天有沒有打開、有沒有記帳、總共幾筆。沒有任何帳目內容 */
export function pingOf({ settings: s, transactions }, env, today) {
  if (!s.trialId || s.statsOff) return null;
  const rec = recordDays(transactions).has(today);
  return { key: `${today}:${rec ? 1 : 0}`, body: { p_id: s.trialId, p_rec: rec, p_n: transactions.length, p_app: env.standalone, p_os: env.os, p_want: s.want === 'yes' ? true : s.want === 'no' ? false : null } };
}
