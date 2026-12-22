// 倉鼠毛色（神話）：只換背上那條灰色條紋，臉和身體不動。
// 不用另外畫圖：在手機上把原本的圖重新上色，做好存在手機的快取（下次直接用）。

/** 條紋的顏色。key 存在存檔裡（s.furs、s.fur），不要改 */
export const FURS = {
  caramel: { name: '焦糖拿鐵', rgb: [205, 125, 65] },
  milktea: { name: '奶茶布丁', rgb: [195, 155, 115] },
  brownsugar: { name: '黑糖麻糬', rgb: [105, 72, 55] },
  peach: { name: '蜜桃牛奶', rgb: [238, 150, 140] },
  moonblue: { name: '灰藍月光', rgb: [115, 140, 190] },
  matcha: { name: '抹茶大福', rgb: [125, 160, 95] },
};

/** 這張圖有沒有倉鼠（動作、走路、吃東西、摸摸、家具上的動作圖層） */
export const isHamSprite = (n) => /^(a_|w_\d|f_|hamster|ov_)/.test(n);

/**
 * 把 RGBA 像素裡的灰色條紋換成 rgb（就地修改）。
 * 條紋：幾乎沒有彩度、亮度在 0.52–0.83 之間（白毛更亮、描邊更暗、耳朵鼻子有顏色都不會被動到），
 * 新顏色照原本的明暗走，條紋的陰影保留。
 */
export function recolorStripe(data, [tr, tg, tb]) {
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] <= 20) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const c = mx - mn;
    if (c >= 24) continue;
    const L = (mx + mn) / 510;
    if (L <= 0.52 || L >= 0.83) continue;
    const w = Math.min(1, (24 - c) / 8) * Math.min(1, (L - 0.52) / 0.05) * Math.min(1, (0.83 - L) / 0.04);
    const k = L / 0.72;
    data[i] = r + (Math.min(255, tr * k) - r) * w;
    data[i + 1] = g + (Math.min(255, tg * k) - g) * w;
    data[i + 2] = b + (Math.min(255, tb * k) - b) * w;
  }
  return data;
}

// ---------- 瀏覽器：做好的圖放在記憶體和快取 ----------
const made = new Map(); // `${fur}|${url}` → blob 網址
const queue = []; // [key, url, fur]
const queued = new Set();
let busy = false;
let tick = 0;
const subs = new Set();
export const furTick = () => tick;
export const subscribeFur = (fn) => { subs.add(fn); return () => subs.delete(fn); };
const CACHE = 'ham-fur';

async function makeOne(url, fur) {
  const abs = new URL(url, location.href).href;
  const key = `${abs}&fur=${fur}`;
  let box = null;
  try { box = await caches.open(CACHE); const hit = await box.match(key); if (hit) return hit.blob(); } catch { /* 沒有快取就算了 */ }
  const res = await fetch(abs);
  const bmp = await createImageBitmap(await res.blob());
  const cv = document.createElement('canvas');
  cv.width = bmp.width; cv.height = bmp.height;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const px = g.getImageData(0, 0, cv.width, cv.height);
  recolorStripe(px.data, FURS[fur].rgb);
  g.putImageData(px, 0, 0);
  const blob = await new Promise((ok) => cv.toBlob(ok, 'image/png'));
  try { if (box && blob) await box.put(key, new Response(blob, { headers: { 'content-type': 'image/png' } })); } catch { /* 存不下就算了 */ }
  return blob;
}

// 房間裡的倉鼠：同一個毛色的圖要全部做好、解碼好才一起換上，不然有的格是新顏色、有的格是舊的，動起來一直閃
const ready = new Set(); // 全部做好的毛色
const total = new Map(); // fur → 要做幾張
const doneN = new Map(); // fur → 做好幾張

async function finish(fur) {
  const urls = [...made.entries()].filter(([k]) => k.startsWith(`${fur}|`)).map(([, u]) => u);
  await Promise.all(urls.map((u) => { const im = new Image(); im.src = u; return im.decode().catch(() => {}); }));
  ready.add(fur);
  tick += 1; subs.forEach((f) => f());
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const [key, url, fur, preview] = queue.shift();
    try { const blob = await makeOne(url, fur); if (blob) made.set(key, URL.createObjectURL(blob)); } catch { /* 這張用原圖 */ }
    queued.delete(key);
    if (!preview || total.has(fur)) doneN.set(fur, (doneN.get(fur) ?? 0) + 1);
    if (preview) { tick += 1; subs.forEach((f) => f()); } // 抽獎、布置的小圖：一張做好就換（不會動，不會閃）
    if (total.has(fur) && !ready.has(fur) && doneN.get(fur) >= total.get(fur)) await finish(fur);
    await new Promise((ok) => setTimeout(ok, 0));
  }
  busy = false;
}

function want(key, url, fur, preview) {
  if (typeof document === 'undefined') return;
  if (made.has(key)) return;
  if (queued.has(key)) {
    if (!preview) return;
    const i = queue.findIndex((q) => q[0] === key);
    if (i > 0) queue.unshift(...queue.splice(i, 1));
    return;
  }
  queued.add(key);
  if (preview) queue.unshift([key, url, fur, true]); else queue.push([key, url, fur, false]);
  pump();
}

/** 房間裡用的網址：這個毛色全部做好才換，之前一律用原圖 */
export function furUrl(name, url, fur) {
  if (!fur || !FURS[fur] || !isHamSprite(name) || !ready.has(fur)) return url;
  return made.get(`${fur}|${url}`) ?? url;
}

/** 單張小圖（抽獎、布置的毛色預覽）：做好就換 */
export function furPreview(name, url, fur) {
  if (!fur || !FURS[fur] || !isHamSprite(name)) return url;
  const key = `${fur}|${url}`;
  const u = made.get(key);
  if (u) return u;
  want(key, url, fur, true);
  return url;
}

/** 換上毛色：背景把所有倉鼠圖都做好（第二次開會從快取讀，很快），做完才一起換上 */
export function warmFur(fur, list) {
  if (!fur || !FURS[fur] || ready.has(fur) || total.has(fur)) return;
  const items = list.filter(([name]) => isHamSprite(name));
  total.set(fur, items.length);
  doneN.set(fur, items.filter(([, url]) => made.has(`${fur}|${url}`)).length);
  for (const [, url] of items) want(`${fur}|${url}`, url, fur, false);
  if (doneN.get(fur) >= items.length) finish(fur);
}
