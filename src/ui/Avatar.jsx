// 成員頭像：沒有照片，用名字和固定的顏色認人
const COLORS = ['#4f7cac', '#c4694f', '#5b8f5e', '#8a68b0', '#b07a1e', '#37888e', '#b65c86', '#66707c'];
/** 中文取最後兩個字（王小明 → 小明），英文取第一個字母 */
export function initials(name, n = 2) {
  const s = [...String(name ?? '').trim()]; if (!s.length) return '？';
  return /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(s.join('')) ? s.slice(-n).join('') : s[0].toUpperCase();
}
/** 顏色跟著 id，改名、換順序都不變；同一個群組裡盡量不撞色 */
export function colorsOf(people) {
  const out = new Map(); const used = new Set();
  for (const p of people) if (p.c != null) { out.set(p.id, COLORS[p.c % COLORS.length]); used.add(p.c % COLORS.length); }
  for (const id of people.filter((p) => p.c == null).map((p) => p.id).sort()) { // 以前加的沒有記顏色
    let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
    let k = h % COLORS.length; if (used.size < COLORS.length) while (used.has(k)) k = (k + 1) % COLORS.length;
    used.add(k); out.set(id, COLORS[k]);
  }
  return out;
}

export function Avatar({ people, id, size = 44 }) {
  const p = people.find((x) => x.id === id);
  return <span className="ava" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * (size < 32 ? 0.44 : 0.34)), background: colorsOf(people).get(id) ?? '#9a9a96' }}>{initials(p?.name, size < 32 ? 1 : 2)}</span>;
}

/** 疊在一起的頭像，最多 5 個 */
export function AvatarStack({ people, size = 28, max = 5 }) {
  return <span className="ava-stack" aria-label={`${people.length} 位成員`}>{people.slice(0, max).map((p) => <Avatar key={p.id} people={people} id={p.id} size={size} />)}{people.length > max && <span className="ava more" style={{ width: size, height: size }}>+{people.length - max}</span>}</span>;
}

/** 一排頭像讓人點：選一個（付款人）或選好幾個（分攤）。under＝名字下面的小字 */
export function AvatarPick({ people, on, onPick, nameOf, under, multi = false, hide, only, label, children }) {
  return (
    <div className="ava-pick" role="group" aria-label={label}>
      {people.filter((p) => p.id !== hide && (!only || only(p))).map((p) => { const yes = on(p.id); return (
        <button key={p.id} type="button" className={`ava-btn ${yes ? 'on' : ''}`} aria-pressed={yes} aria-label={nameOf(p.id)} onClick={() => onPick(p.id)}>
          <span className="ava-wrap"><Avatar people={people} id={p.id} size={48} />{yes && <i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg></i>}</span>
          <span className="nm">{nameOf(p.id)}</span>{under && <span className="amt num">{yes || !multi ? under(p.id) : ''}</span>}
        </button>
      ); })}
      {children}
    </div>
  );
}
