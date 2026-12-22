// 倉鼠毛色（神話）：背上那條條紋換顏色，白毛統一成奶油白，臉和動作不變。
// 圖是事先做好的（public/hamster/fur/<毛色>/，每張原圖一張），手機只負責顯示，不在手機上算顏色。

/** key 存在存檔裡（s.furs、s.fur），也是資料夾名稱，不要改 */
export const FURS = {
  caramel: { name: '焦糖拿鐵' },
  milktea: { name: '奶茶布丁' },
  brownsugar: { name: '黑糖麻糬' },
  peach: { name: '蜜桃牛奶' },
  moonblue: { name: '灰藍月光' },
  matcha: { name: '抹茶大福' },
};

/** 這張圖有沒有倉鼠（動作、走路、吃東西、摸摸、家具上的動作圖層） */
export const isHamSprite = (n) => /^(a_|w_\d|f_|hamster|ov_)/.test(n);

// 每個毛色一個指紋（打包時算），圖有改才會重新下載
const FUR_V = typeof __FUR_V__ !== 'undefined' ? __FUR_V__ : {};
export const furFile = (name, fur) => `./hamster/fur/${fur}/${name}.webp${FUR_V[fur] ? `?v=${FUR_V[fur]}` : ''}`;

const OK_KEY = (fur) => `ham.fur.${fur}`;
const stamp = (fur) => FUR_V[fur] ?? 'dev';
const ready = new Set();   // 整組都下載好的毛色
const loading = new Map(); // fur → 進行中
const keep = new Map();    // 正在用的那組圖留在記憶體，換格時不用等
let shown = null;          // 畫面上現在是哪個毛色（新的還沒好之前先維持這個）
let tick = 0;
const subs = new Set();
export const furTick = () => tick;
export const subscribeFur = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** 以前整組下載過（在手機快取裡）：一開 app 就直接用，不會先閃一下原本的顏色 */
export function isReady(fur) {
  if (ready.has(fur)) return true;
  try { if (localStorage.getItem(OK_KEY(fur)) === stamp(fur)) { ready.add(fur); return true; } } catch { /* 沒有就重載 */ }
  return false;
}

/** 房間裡用的網址：整組好了才換，好之前維持上一個毛色（或原圖），不會新舊混在一起 */
export function furUrl(name, url, fur) {
  if (!isHamSprite(name)) return url;
  if (!fur || !FURS[fur]) { shown = null; return url; }
  if (isReady(fur)) shown = fur;
  return shown ? furFile(name, shown) : url;
}

const loadOne = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });

/** 下載整組（同時 8 張），失敗的再試一次；全部成功才算好 */
export function warmFur(fur, names) {
  if (!fur || !FURS[fur]) { keep.clear(); return Promise.resolve(false); }
  if (loading.has(fur)) return loading.get(fur);
  const list = names.filter(isHamSprite);
  if (!list.length) return Promise.resolve(false);
  const job = (async () => {
    const got = []; let i = 0; let bad = 0;
    const work = async () => {
      while (i < list.length) {
        const src = furFile(list[i++], fur);
        try { got.push([src, await loadOne(src)]); } catch { try { got.push([src, await loadOne(`${src}`)]); } catch { bad += 1; } }
      }
    };
    await Promise.all(Array.from({ length: 8 }, work));
    loading.delete(fur);
    if (bad) return false; // 網路斷了：維持原本的樣子，下次再下載
    keep.clear(); for (const [k, im] of got) keep.set(k, im);
    const first = !isReady(fur);
    ready.add(fur);
    try { localStorage.setItem(OK_KEY(fur), stamp(fur)); } catch { /* 下次重載而已 */ }
    if (first) { tick += 1; subs.forEach((f) => f()); }
    return true;
  })();
  loading.set(fur, job);
  return job;
}
