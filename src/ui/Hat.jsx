// 頭飾：疊在倉鼠圖上面，跟著每一張圖的頭走（位置表在 lib/hatat.js）
import { HAT_AT } from '../lib/hatat.js';

/** 每頂：[寬（兩耳距離的倍數）, 圖裡貼著頭的點 x, y, 多轉幾度, 往旁邊移, 往下移（兩耳距離的倍數）]；bee 是翅膀，看 beeParts */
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
/** 蜜蜂翅膀不是一張圖：兩片翅膀＋觸角（從背後和側面看，根部再加一朵小花），依身體朝哪邊換擺法 */
const REAR = /^(a_play_|hamster_t_back|ov_\w+_hide_)/;
const SIDE = /^(w_\d|hamster_walk|hamster_carry|hamster_push|hamster_turn|hamster_t_look|a_walk|a_carry|a_push|ov_\w*wheel_)/;
const LEAN = /^(a_stand_|hamster_stand)/; const CURL = /^(a_dig|hamster_dig|a_sleep|hamster_sleep|hamster_t_sleep|a_stretch|hamster_stretch)/;
function beeParts(name, [hx, hy, d, hr, bx, by, bw]) {
  const S = bw < 0 ? -bw / 1.75 : bw / 0.78; const top = bw < 0 ? by - 0.42 * S : by; const out = []; // S＝身體大小
  const wing = (ox, oy, rot, { mir = false, back = false, k = 1 } = {}) => out.push({ img: 'bee_wing', x: bx + ox * S, y: top + oy * S, w: 0.86 * S * k, ax: 0.105, ay: 0.81, rot, mir, back, fx: 'flap' });
  const flower = (ox, oy, k) => out.push({ img: 'bee_flower', x: bx + ox * S, y: top + oy * S, w: k * S, ax: 0.5, ay: 0.5, rot: 0, back: false });
  if (REAR.test(name)) { wing(0.03, 0.52, 20); wing(-0.03, 0.52, -20, { mir: true }); flower(0, 0.52, 0.21); }
  else if (SIDE.test(name)) { wing(-0.13, 0.1, -26, { back: true, k: 0.92 }); wing(-0.03, 0.12, 4); flower(-0.03, 0.12, 0.17); }
  else if (name.startsWith('a_look_')) { wing(0.08, 0.36, 2, { back: true, k: 0.92 }); wing(0.12, 0.42, 34, { back: true }); }
  else if (LEAN.test(name)) { wing(0.02, 0.32, -34, { back: true, k: 0.92 }); wing(0.16, 0.44, 8, { back: true }); }
  else if (CURL.test(name)) { wing(-0.02, 0.45, -6, { mir: true, back: true, k: 0.92 }); wing(0.15, 0.45, 8, { back: true }); }
  else { wing(0.13, 0.5, 16, { back: true }); wing(-0.13, 0.5, -16, { mir: true, back: true }); }
  out.push({ img: 'bee_ant', x: hx, y: hy + 0.05 * d, w: d, ax: 0.5, ay: 0.73, rot: hr, back: false, fx: 'ant' });
  return out;
}
/** 要畫的每一塊：x、y＝貼著身體的點，w＝圖多寬（都是佔倉鼠圖的比例），ax、ay＝圖上的那個點，rot＝角度，mir＝左右相反，back＝在身體後面 */
export function hatParts(name, hat) {
  const at = hatAt(name); if (!at || !(hat in HAT_FIT)) return [];
  const v = at.map((n, i) => (i === 3 || i === 7 ? n : n / 1000));
  if (hat === 'bee') return beeParts(name, v);
  const [x, y, d, rot] = v; const [k, ax, ay, tilt, ox, oy] = HAT_FIT[hat]; const a = (rot * Math.PI) / 180;
  return [{ img: `hat_${hat}`, x: x + d * (ox * Math.cos(a) - oy * Math.sin(a)), y: y + d * (ox * Math.sin(a) + oy * Math.cos(a)), w: d * k, ax, ay, rot: rot + tilt, back: false }];
}
/** 放在倉鼠圖的同一個方框裡（外層要有定位）；only＝'back'／'front' 只畫身體後面／前面的 */
export function Hat({ name, hat, img, only }) {
  if (!hat) return null;
  return hatParts(name, hat).map((b, i) => (only && (only === 'back') !== b.back ? null : (
    <i key={i} className="ham-hat" aria-hidden="true" style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, zIndex: b.back ? -1 : 1, transformOrigin: `${b.ax * 100}% ${b.ay * 100}%`, transform: `translate(${-b.ax * 100}%, ${-b.ay * 100}%) rotate(${b.rot}deg)${b.mir ? ' scaleX(-1)' : ''}` }}>
      <b className={b.fx} style={{ backgroundImage: `url(${img(b.img)})`, transformOrigin: `${b.ax * 100}% ${b.ay * 100}%` }} />
    </i>)));
}
/** 拍照用：畫在畫布上。(0, 0) 是倉鼠圖的左上角，size 是倉鼠圖多寬；ims＝圖名 → 圖 */
export function drawHat(g, ims, parts, size) {
  for (const b of parts) {
    const w = b.w * size;
    g.save(); g.translate(b.x * size, b.y * size); g.rotate((b.rot * Math.PI) / 180); if (b.mir) g.scale(-1, 1); g.drawImage(ims[b.img], -b.ax * w, -b.ay * w, w, w); g.restore();
  }
}
