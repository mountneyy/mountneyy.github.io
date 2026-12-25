import { Hat } from './Hat.jsx';

// 倉鼠在大型家具上玩：摩天輪會轉、木馬上下動、鞦韆會搖，其他的是牠在上面做動作
// 圖：big_<名字> 是整件；bl_<名字>_<層> 是拆開的零件（跟整件同一個框，照順序疊起來等於整件）

/** pose＝動作（a_<pose>_<格>），x、y＝身體中心和腳底在圖框的哪裡，s＝倉鼠畫布佔圖框多寬，ms＝玩多久，rim＝從這個高度往下蓋回家具（欄杆在牠前面），flip＝左右翻過來（原圖都面向左邊） */
export const RIDE = {
  flowerwheel: { pose: 'sit', x: 0.7246, y: 0.318, s: 0.21, ms: 16000, type: 'wheel', axis: [50.0, 42.19], cabins: [[27.83, 28.12], [72.46, 28.12], [19.34, 51.27], [80.66, 51.27], [31.84, 69.73], [68.16, 69.73]] },
  starwheel: { pose: 'sit', x: 0.7246, y: 0.318, s: 0.21, ms: 16000, type: 'wheel', axis: [50.0, 43.12], cabins: [[28.12, 27.83], [72.46, 27.83], [19.34, 50.59], [80.96, 50.59], [31.54, 68.75], [67.77, 68.75]] },
  carousel: { pose: 'sit', x: 0.53, y: 0.63, s: 0.27, ms: 12000, type: 'carousel' },
  moon_swing: { pose: 'sit', x: 0.56, y: 0.625, s: 0.34, ms: 12000, type: 'swing', pivot: [54, 14] },
  rainbow_swing: { pose: 'sit', x: 0.503, y: 0.69, s: 0.38, ms: 12000, type: 'swing', pivot: [50, 24] },
  piano: { pose: 'play', x: 0.5, y: 0.8, s: 0.46, ms: 11000, fx: 'note', at: [0.5, 0.3] },
  telescope: { pose: 'look', x: 0.148, y: 0.807, s: 0.44, flip: true, ms: 10000, fx: 'spark', at: [0.86, 0.1] },
  berry_bath: { pose: 'bath', x: 0.5, y: 0.545, s: 0.42, ms: 14000, fx: 'bubble', at: [0.5, 0.5] },
  spring: { pose: 'bath', x: 0.5, y: 0.665, s: 0.37, ms: 14000, fx: 'bubble', at: [0.5, 0.55] },
  aquarium: { pose: 'look', x: 0.8, y: 1.0, s: 0.5, ms: 10000, fx: 'bubble', at: [0.45, 0.5] },
  candy: { pose: 'look', x: 0.36, y: 0.99, s: 0.48, ms: 10000, fx: 'puff', at: [0.16, 0.4] },
  castle: { pose: 'sit', x: 0.5, y: 0.93, s: 0.3, ms: 12000, fx: 'spark', at: [0.5, 0.12] },
  desk: { pose: 'play', x: 0.5, y: 0.96, s: 0.5, ms: 11000 },
  fountain: { pose: 'look', x: 0.86, y: 1.0, s: 0.46, ms: 10000, fx: 'spark', at: [0.5, 0.2] },
  globe: { pose: 'look', x: 0.86, y: 1.0, s: 0.46, ms: 10000, fx: 'spark', at: [0.45, 0.4] },
  piggy: { pose: 'sit', x: 0.5, y: 0.2, s: 0.34, ms: 12000, fx: 'spark', at: [0.5, 0.1] },
  train: { pose: 'sit', x: 0.69, y: 0.255, s: 0.34, ms: 12000, fx: 'puff', at: [0.25, 0.14], type: 'shake' },
  treasure: { pose: 'sit', x: 0.72, y: 0.46, s: 0.3, ms: 12000, fx: 'spark', at: [0.72, 0.4] },
  treehouse: { pose: 'sit', x: 0.4, y: 0.6, s: 0.26, ms: 12000, rim: 0.56 },
  pearl: { pose: 'sleep', x: 0.5, y: 0.755, s: 0.5, ms: 16000 },
  acorn: { pose: 'sit', x: 0.47, y: 0.555, s: 0.27, ms: 12000, rim: 0.462 },
  amber: { pose: 'sit', x: 0.42, y: 0.6, s: 0.26, ms: 12000, rim: 0.565 },
  anniversary: { pose: 'sit', x: 0.52, y: 0.93, s: 0.27, ms: 12000, fx: 'spark', at: [0.5, 0.1] },
  hundred: { pose: 'sit', x: 0.5, y: 0.96, s: 0.3, ms: 12000, fx: 'spark', at: [0.5, 0.1] },
};
const FEET = {sit: 0.897, play: 0.902, look: 0.908, bath: 0.9, sleep: 0.96};
const LAYERS = { wheel: 8, carousel: 5, swing: 2 };
/** 要先載好的圖 */
export const rideImgs = (k) => { const r = RIDE[k]; return [...Array.from({ length: LAYERS[r.type] ?? 0 }, (_, i) => `bl_${k}_${i + 1}`), ...[1, 2, 3].map((n) => `a_${r.pose}_${n}`)]; };
/** 拍照：牠在房間裡的位置 */
export const ridePhoto = (k, t, ar, img) => { const r = RIDE[k]; const top = r.y - FEET[r.pose] * r.s; const name = `a_${r.pose}_${r.pose === 'sleep' ? 2 : 1}`; return { src: img(name), hatOn: name, x: t.x + (r.x - 0.5) * t.w, y: t.y - (1 - top - r.s) * t.w * ar, w: t.w * r.s, z: t.z + 1, flip: r.flip }; };

const FX = {
  note: <path d="M7 15.500V4.500l8-1.800v10.300" fill="none" stroke="#7a5a9a" strokeWidth="1.800" strokeLinejoin="round" />,
  bubble: <circle cx="10" cy="10" r="6.500" fill="#e6f7fd" fillOpacity=".8" stroke="#8cc7dd" strokeWidth="1.300" />,
  puff: <circle cx="10" cy="10" r="7.500" fill="#fffaf2" stroke="#cbb8a6" strokeWidth="1.200" />,
  spark: <path d="M10 1.500c.8 5.300 3.200 7.700 8.500 8.500-5.300.8-7.700 3.200-8.500 8.500-.8-5.300-3.200-7.700-8.500-8.500 5.300-.8 7.700-3.200 8.500-8.500Z" fill="#ffe08a" stroke="#c58f2c" strokeWidth="1.200" strokeLinejoin="round" />,
};
const NOTE_HEAD = <><ellipse cx="5.200" cy="15.700" rx="2.600" ry="2" fill="#7a5a9a" /><ellipse cx="13.200" cy="13.400" rx="2.600" ry="2" fill="#7a5a9a" /></>;

export function Ride({ k, img, frame, style, hat }) {
  const r = RIDE[k];
  const L = (n, st) => <img key={n} className="l" src={img(`bl_${k}_${n}`)} alt="" draggable="false" style={st} />;
  const pose = `a_${r.pose}_${r.pose === 'sleep' ? 2 : frame}`;
  const me = (
    <span key="me" className="me" style={{ left: `${(r.x - r.s / 2) * 100}%`, top: `${(r.y - FEET[r.pose] * r.s) * 100}%`, width: `${r.s * 100}%`, transform: r.flip ? 'scaleX(-1)' : undefined }}>
      <img src={img(pose)} alt="" decoding="sync" draggable="false" /><Hat name={pose} hat={hat} img={img} />
    </span>
  );
  let body;
  if (r.type === 'wheel') {
    const o = { transformOrigin: `${r.axis[0]}% ${r.axis[1]}%` };
    body = <>{L(1)}<div className="l spin" style={o}>{L(2)}</div>
      {r.cabins.map((c, i) => <div key={i} className="l spin" style={o}><div className="l unspin" style={{ transformOrigin: `${c[0]}% ${c[1]}%` }}>{i === 1 && me}{L(i + 3, i === 1 ? { clipPath: 'inset(26.2% 0 0 0)' } : undefined)}</div></div>)}</>;
  } else if (r.type === 'carousel') body = <>{L(1)}<div className="l bob b">{L(2)}</div><div className="l bob b">{L(3)}</div><div className="l bob">{L(4)}{me}</div>{L(5)}</>;
  else if (r.type === 'swing') body = <>{L(1)}<div className="l sway" style={{ transformOrigin: `${r.pivot[0]}% ${r.pivot[1]}%` }}>{L(2)}{me}</div></>;
  else {
    const base = <img className="l" src={img(`big_${k}`)} alt="" draggable="false" />;
    body = <>{base}{me}{r.rim && <img className="l" src={img(`big_${k}`)} alt="" draggable="false" style={{ clipPath: `inset(${r.rim * 100}% 0 0 0)` }} />}</>;
  }
  return (
    <div className="ham-thing ham-ride" style={style}>
      {r.type === 'shake' ? <div className="l shake">{body}</div> : body}
      {r.fx && [0, 1, 2].map((i) => <svg key={i} className="fx" viewBox="0 0 20 20" style={{ left: `${(r.at[0] + (i - 1) * 0.13) * 100}%`, top: `${r.at[1] * 100}%`, animationDelay: `${-i * 0.9}s` }}>{FX[r.fx]}{r.fx === 'note' && NOTE_HEAD}</svg>)}
    </div>
  );
}
