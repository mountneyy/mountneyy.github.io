// 把資料庫／網路錯誤翻成看得懂的中文

export function friendlyError(e) {
  const msg = String(e?.message ?? e ?? '');
  const code = e?.code;
  if (/[一-鿿]/.test(msg) && !/violates/.test(msg)) return msg; // 本來就是中文（資料庫觸發器或前端檢查）
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) return '無法連線，請稍後再試';
  if (code === '23503' || /foreign key/i.test(msg)) {
    if (/accounts/.test(msg)) return '此帳戶已有交易，無法刪除，請改為隱藏';
    if (/categories/.test(msg)) return '此分類已有交易或子分類，無法刪除，請改為隱藏';
    return '有其他資料使用此項目，無法刪除';
  }
  if (code === '23505' || /duplicate key/i.test(msg)) {
    if (/accounts_user_id_name/.test(msg)) return '已有同名帳戶';
    if (/categories_user_id_parent_id_kind_name/.test(msg)) return '同一層級已有相同名稱';
    if (/pending_item_id/.test(msg)) return '此待確認項目已處理';
    if (/order_no/.test(msg)) return '此委託書號已有紀錄';
    return '資料重複';
  }
  if (/Invalid login credentials/i.test(msg)) return 'Email 或密碼錯誤';
  if (/Email not confirmed|email_not_confirmed/i.test(msg)) return '尚未完成 Email 驗證，請點選信中的連結';
  if (/signup_closed|Database error saving new user|Signups not allowed/i.test(msg)) return '邀請連結已失效，請向邀請者索取新連結';
  if (/User already registered/i.test(msg)) return '此 Email 已註冊，請直接登入';
  if (/Password should be at least/i.test(msg)) return '密碼至少要 6 個字元';
  if (/rate limit/i.test(msg)) return '操作過於頻繁，請稍後再試';
  if (/JWT expired|refresh_token/i.test(msg)) return '登入已過期，請重新登入';
  if (/NotAllowedError|The operation either timed out or was not allowed/i.test(msg)) return '已取消';
  return msg || '發生錯誤';
}
