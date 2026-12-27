// 手機通知：這台裝置的訂閱、存在手機上的名稱（通知跳出來時用）
const CACHE = 'notify';
const ios = () => /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** ok｜install（iPhone 要先加到主畫面）｜denied（手機設定裡關掉了）｜no（瀏覽器不支援） */
export function pushSupport() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return ios() && !matchMedia('(display-mode: standalone)').matches ? 'install' : 'no';
  return Notification.permission === 'denied' ? 'denied' : 'ok';
}
export async function currentSub() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || Notification.permission !== 'granted') return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? null;
}
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const same = (buf, key) => !buf || String(new Uint8Array(buf)) === String(key);

/** 開通知。要直接從按鈕叫（手機規定要使用者按了才能問） */
export async function turnOn(push) {
  if (await Notification.requestPermission() !== 'granted') throw new Error('未取得通知權限');
  const { key } = await push.get();
  if (!key) throw new Error('通知服務尚未就緒，請稍後再試');
  const reg = await Promise.race([navigator.serviceWorker.ready, new Promise((_, no) => { setTimeout(() => no(new Error('通知服務尚未就緒，請重新開啟 App 後再試')), 8000); })]);
  const k = bytes(key);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !same(sub.options?.applicationServerKey, k)) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  await push.on(sub.toJSON());
  await push.test().catch(() => {});
  return sub;
}

export async function savePlan(plan) {
  if (typeof caches === 'undefined') return;
  await (await caches.open(CACHE)).put('./notify-plan', new Response(JSON.stringify(plan), { headers: { 'content-type': 'application/json' } }));
}

/** 關通知、登出、刪帳號：這台不再收，存的名稱也刪掉。最多等 3 秒，不要卡住登出 */
export async function forgetDevice(push) {
  const run = async () => {
    const sub = await currentSub();
    if (typeof caches !== 'undefined') await caches.delete(CACHE);
    if (!sub) return;
    await Promise.all([push?.off(sub.endpoint).catch(() => {}), sub.unsubscribe()]);
  };
  await Promise.race([run().catch(() => {}), new Promise((r) => { setTimeout(r, 3000); })]);
}
