// 現在是在哪裡打開的：iPhone／Android、脆或 IG 裡面的瀏覽器、還是已經放到主畫面
const IN_APP = [[/Barcelona/, '脆'], [/Instagram/, 'Instagram'], [/FBAN|FBAV|FB_IAB/, 'Facebook'], [/Line\//i, 'LINE'], [/MicroMessenger/, '微信'], [/BytedanceWebview|musical_ly/i, 'TikTok']];

export function envOf(ua = '', { standalone = false, touch = 0 } = {}) {
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
  const android = /Android/.test(ua);
  const inApp = standalone ? null : IN_APP.find(([re]) => re.test(ua))?.[1] ?? (android && /; wv\)/.test(ua) ? '這個 App' : null);
  return { os: ios ? 'ios' : android ? 'android' : 'other', inApp, standalone };
}

let cached = null;
export function env() {
  if (cached) return cached;
  let standalone = false;
  try { standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches; } catch { /* 測試環境 */ }
  cached = envOf(typeof navigator === 'undefined' ? '' : navigator.userAgent, { standalone, touch: typeof navigator === 'undefined' ? 0 : navigator.maxTouchPoints });
  return cached;
}

/** 從脆、IG 裡面的瀏覽器跳到手機真正的瀏覽器。不是每一版都有用，畫面上要另外寫手動的做法 */
export function outsideUrl(e, href) {
  const u = new URL(href);
  const base = `${u.host}${u.pathname}`;
  if (e.inApp === 'LINE') return `https://${base}?openExternalBrowser=1#install`;
  if (e.os === 'ios') return `x-safari-https://${base}#install`;
  if (e.os === 'android') return `intent://${base}?from=app#Intent;scheme=https;action=android.intent.action.VIEW;end`;
  return null;
}
