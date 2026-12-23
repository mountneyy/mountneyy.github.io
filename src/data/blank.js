// 不註冊直接開始：一本空白的帳本，只有現金和常用分類
import { defaultAccountRows, defaultCategoryRows } from '../lib/defaults.js';

export function seedBlank(db) {
  const user_id = db.user.id;
  const created_at = new Date().toISOString();
  const row = (r) => ({ user_id, created_at, ...r });
  // 餘額還不知道，先不顯示淨資產（會是負的，看不懂）；填了現在有多少錢才打開
  db.tables.profiles.push(row({ settings: { useExceptions: false, onboardingDone: true, homeShowWorth: false, trialId: crypto.randomUUID() } }));
  db.tables.accounts.push(...defaultAccountRows().map((a) => row({ opening_balance: 0, hidden: false, card_keys: [], ...a })));
  db.tables.categories.push(...defaultCategoryRows().map((c) => row({ archived: false, ...c })));
}
