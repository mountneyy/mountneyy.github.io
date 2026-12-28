// 執行時設定：從 /config.js 讀（部署時由 GitHub Actions 產生，也可以直接改那個檔案，不用重新打包）
/* global __APP_VERSION__ */
const cfg = (typeof window !== 'undefined' && window.APP_CONFIG) || {};

export const APP = {
  name: cfg.appName || 'Mountney',
  version: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev',
  demoOnly: !!cfg.demoOnly,
};

export const SUPABASE = {
  url: (cfg.supabaseUrl || '').replace(/\/$/, ''),
  key: cfg.supabasePublishableKey || '',
};

export { CLOUD } from './lib/cloudConfig.js';
export const hasSupabase = !APP.demoOnly && !!(SUPABASE.url && SUPABASE.key);

/** 隱私權政策與使用條款：改了內容就換日期，首頁會提醒舊使用者看一次 */
export const POLICY_DATE = '2026-12-28';
/** 意見回饋、邀請連結、未註冊者的匯率：伺服器端（migration 20261224100000_trial.sql）套用了才打開 */
export const TRIAL_SERVER = true;
/** 匿名使用統計：伺服器端（20261229000000_trial_stats.sql）套用了才打開。沒打開時不會傳 */
export const TRIAL_STATS = false;
/** 公開的聯絡信箱（顯示在隱私權政策）；空的就改成 GitHub 留言 */
export const CONTACT_EMAIL = '';
