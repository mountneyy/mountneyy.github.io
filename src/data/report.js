// 出錯時回報給開發者：哪一頁、什麼類型、程式哪一行。不含帳務內容、不含帳號
import { cleanError, deviceOf } from '../lib/notify.js';
import { isNetworkError } from './outbox.js';

const sent = new Set();
export function reportError(err) {
  try {
    const c = window.APP_CONFIG ?? {};
    if (!c.supabaseUrl || c.demoOnly || localStorage.getItem('ledger.mode') === 'demo') return;
    if (!err || err.chunk || err.name === 'AbortError' || isNetworkError(err)) return;
    const { kind, at } = cleanError(err);
    if (!at) return; // 沒有位置就查不了（多半是瀏覽器外掛）
    const page = (/^#\/?([a-z]+)/.exec(location.hash)?.[1] ?? 'home').slice(0, 20);
    const key = `${page} ${kind} ${at}`;
    if (sent.has(key) || sent.size >= 5) return;
    sent.add(key);
    fetch(`${c.supabaseUrl.replace(/\/$/, '')}/rest/v1/rpc/report_error`, {
      method: 'POST', keepalive: true, headers: { apikey: c.supabasePublishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_page: page, p_kind: kind, p_at: at, p_device: deviceOf(navigator.userAgent) }),
    }).catch(() => {});
  } catch { /* 回報失敗就算了 */ }
}
export function watchErrors() {
  addEventListener('error', (e) => { if (e.error) reportError(e.error); });
  addEventListener('unhandledrejection', (e) => reportError(e.reason));
}
