// 頭飾：疊在倉鼠圖上面，跟著每一張圖的頭走（位置表在 lib/hatat.js）
import { HAT_AT } from '../lib/hatat.js';

/** 每頂：[寬（兩耳距離的倍數）, 圖裡貼著頭的點 x, y, 多轉幾度, 往旁邊移, 往下移（兩耳距離的倍數）]；bee 是翅膀，用自己的位置 */
export const HAT_FIT = {
  egg: [1.134, 0.5, 0.7, 0, 0, 0],
  orange: [1.098, 0.5, 0.72, 0, 0, 0],
  strawberry: [1.134, 0.5, 0.56, 0, 0, 0],
  sprout: [0.74, 0.5, 0.73, 0, 0, 0.06],
  toast: [0.931, 0.5, 0.72, -6, 0, 0],
  crown: [0.859, 0.5, 0.78, 0, 0, 0],
  daisy: [1.193, 0.5, 0.44, 0, 0, 0],
  bow: [0.859, 0.5, 0.62, 0, 0, 0],
  cherry: [0.74, 0.5, 0.6, 0, 0.42, 0.05],
  sailor: [1.026, 0.5, 0.7, -5, 0, 0],
  mushroom: [1.134, 0.5, 0.72, 0, 0, 0],
  leaf: [1.134, 0.5, 0.72, 0, 0, 0],
  witch: [1.253, 0.5, 0.76, 4, 0, 0],
  bee: null,
};
/** 這張圖的頭在哪裡（吃東西的 9 格每種食物共用） */
export const hatAt = (name) => HAT_AT[name] ?? HAT_AT[/^f_[a-z]+_(\d)$/.test(name) ? `f_${name.slice(-1)}` : ''] ?? null;
/** 算出要畫在哪：x、y＝貼著頭的點，w＝帽子圖多寬（都是佔倉鼠圖的比例），ax、ay＝帽子圖上的那個點，rot＝角度，back＝在身體後面 */
export function hatBox(name, hat) {
  const at = hatAt(name); if (!at || !(hat in HAT_FIT)) return null;
  const [x, y, d, rot, bx, by, bw, br] = at.map((v, i) => (i === 3 || i === 7 ? v : v / 1000));
  if (hat === 'bee') return { x: bx, y: by, w: Math.abs(bw), ax: 0.5, ay: 0.5, rot: br, back: bw < 0 };
  const [k, ax, ay, tilt, ox, oy] = HAT_FIT[hat]; const a = (rot * Math.PI) / 180;
  return { x: x + d * (ox * Math.cos(a) - oy * Math.sin(a)), y: y + d * (ox * Math.sin(a) + oy * Math.cos(a)), w: d * k, ax, ay, rot: rot + tilt, back: false };
}
/** 放在倉鼠圖的同一個方框裡（外層要有定位） */
export function Hat({ name, hat, img }) {
  const b = hat ? hatBox(name, hat) : null;
  if (!b) return null;
  return <i className="ham-hat" aria-hidden="true" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, zIndex: b.back ? -1 : 1, backgroundImage: `url(${img(`hat_${hat}`)})`, transformOrigin: `${b.ax * 100}% ${b.ay * 100}%`, transform: `translate(${-b.ax * 100}%, ${-b.ay * 100}%) rotate(${b.rot}deg)` }} />;
}
/** 拍照用：畫在畫布上。(0, 0) 是倉鼠圖的左上角，size 是倉鼠圖多寬 */
export function drawHat(g, im, name, hat, size) {
  const b = hatBox(name, hat); if (!b) return;
  const w = b.w * size;
  g.save(); g.translate(b.x * size, b.y * size); g.rotate((b.rot * Math.PI) / 180); g.drawImage(im, -b.ax * w, -b.ay * w, w, w); g.restore();
}
