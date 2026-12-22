// Service Worker：快取 app 本身，讓它可以加入主畫面、沒網路時也能打開（看最後一次的資料）。
// 記帳資料不經過這裡快取（由 app 自己存最後一次的快照；離線記的帳存在「待上傳」，有網路再送）。
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `ledger-${VERSION}`;
// 倉鼠圖另外一個快取，更新版本也不清掉（網址帶內容指紋，圖換了網址就不同）；只把這一版沒用到的舊圖刪掉
const HAM_CACHE = 'ham-assets';
const HAM_URLS = new Set(__HAM_URLS__);
const FUR_V = __FUR_V__; // 毛色 → 指紋（hamster/fur/<毛色>/*.webp?v=指紋）
const hamKeep = (u) => {
  const m = u.pathname.match(/\/hamster\/fur\/([^/]+)\//);
  return m ? u.search === `?v=${FUR_V[m[1]]}` : HAM_URLS.has(`${u.pathname.split('/').slice(-2).join('/')}${u.search}`);
};

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => (k.startsWith('ledger-') && k !== CACHE) || k === 'ham-fur').map((k) => caches.delete(k))))
    .then(() => caches.open(HAM_CACHE))
    .then((c) => c.keys().then((reqs) => Promise.all(reqs
      .filter((q) => !hamKeep(new URL(q.url)))
      .map((q) => c.delete(q)))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) || (await cache.match('./index.html')) || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

async function hamFirst(req) {
  const cache = await caches.open(HAM_CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co')) return; // API 不快取
  if (url.origin === self.location.origin && url.pathname.includes('/hamster/') && url.search.startsWith('?v=')) { e.respondWith(hamFirst(req)); return; }
  if (req.mode === 'navigate' || url.pathname.endsWith('/config.js')) { e.respondWith(networkFirst(req)); return; }
  // 粉紅主題的字型也快取，沒網路時字一樣
  if (url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(cacheFirst(req));
});
