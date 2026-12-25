// 會動的場景：底圖上面疊幾層一直在動的東西（都是 CSS 動畫，畫面沒顯示時瀏覽器會自己停）
// 位置都是佔底圖（9:16）的比例，用跟 background-size: cover 一樣的算法對齊；py＝底圖靠上還是置中（跟那個地方的 background-position 一樣）

/** 櫻花列車的窗外，由遠到近：[圖, 從窗戶的哪裡開始, 多高, 圖是窗戶的幾倍寬, 跑完一張幾秒]。越近跑越快 */
const VIEW = [['clouds', 0, 55, 2, 110], ['hills', 68, 32, 2, 44], ['trees', 64, 36, 2, 13], ['near', 0, 50, 3, 9.5]];
const STRAPS = [270, 468, 676, 871];
/** 夏日祭典的煙火：[顏色, x, y（佔底圖的 %）, 直徑（佔底圖寬的 %）, 幾秒放一次, 錯開幾秒] */
const FIREWORKS = [['gold', 37, 16.1, 26, 6.5, 0], ['violet', 68, 15.6, 23, 7.4, 2.6], ['pink', 54.5, 19.3, 17, 5.6, 1.5], ['violet', 28.5, 19, 14, 8.3, 4.4], ['gold', 76.5, 18.9, 15, 7.9, 5.6]];
const LANTERNS = [[7.7, 10.6], [21, 8.2], [36.8, 6.5], [53.1, 7.65], [69.3, 6.1], [85.4, 9.1], [94.3, 11.9]];

export const isLive = (scene) => scene === 'train' || scene === 'festival';
export function LiveScene({ scene, img, py = 50 }) {
  if (!isLive(scene)) return null;
  const pic = (n, k) => <img key={k} src={img(`lv_${n}`)} alt="" draggable="false" />;
  return (
    <div className={`ham-live ${scene}`} aria-hidden="true">
      <div className="plate" style={{ top: `${py}%`, transform: `translate(-50%, -${py}%)` }}>
        {scene === 'train' ? (
          <>
            <div className="win">
              {pic('sky')}
              {VIEW.map(([n, top, h, w, sec]) => <i key={n} className="run" style={{ top: `${top}%`, height: `${h}%`, width: `${(w + 1) * 100}%`, backgroundImage: `url(${img(`lv_${n}`)})`, backgroundSize: `${(w / (w + 1)) * 100}% 100%`, '--x': `${(-w / (w + 1)) * 100}%`, animationDuration: `${sec}s` }} />)}
              <i className="fall" style={{ backgroundImage: `url(${img('lv_petals')})` }} />
            </div>
            <div className="car">{pic('train')}</div>
            {STRAPS.map((x, i) => <div key={x} className="strap" style={{ left: `${(x - 56) / 10.8}%`, animationDelay: `${-1 - i * 0.16}s` }}>{pic('strap')}</div>)}
          </>
        ) : (
          <>
            <div className="car">{pic('festival')}</div>
            {FIREWORKS.map(([c, x, y, r, sec, wait], i) => (
              <div key={i} className={`fw ${c}`} style={{ left: `${x}%`, top: `${y}%`, width: `${r}%`, '--t': `${sec}s`, '--d': `${-wait}s` }}><i className="up" />{pic(`fw_${c}`)}</div>
            ))}
            {LANTERNS.map(([x, y], i) => <i key={x} className="glow" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${-i * 0.7}s`, animationDuration: `${3 + (i % 3) * 0.6}s` }} />)}
          </>
        )}
      </div>
    </div>
  );
}
