// 養倉鼠（beta）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Page, Sheet, back, useUI } from '../ui/kit.jsx';
import {
  DECOS, FOODS, FURNITURE, PET_DAILY, buyDeco, buyFood, buyFurniture, claim, dayOf, feed, fullNow, initHamster, moodOf,
  pet, place, recordDays, tasksOf, toggleDeco,
} from '../lib/hamster.js';

const img = (n) => `./hamster/${n}.webp`;
const rand = (a, b) => a + Math.random() * (b - a);

// 家具位置：x、y 是底部中心在房間裡的百分比，w 是寬度（房間寬的百分比）
const SPOT = {
  rug: { x: 50, y: 80, w: 62, z: 1 },
  house: { x: 21, y: 53, w: 36 },
  bottle: { x: 50, y: 49, w: 20 },
  wheel: { x: 79, y: 53, w: 36 },
  bed: { x: 23, y: 70, w: 34 },
  tunnel: { x: 77, y: 71, w: 34 },
  bowl: { x: 46, y: 86, w: 24 },
  plant: { x: 90, y: 90, w: 22 },
  lamp: { x: 9, y: 48, w: 20 },
};
const AREA = { x0: 14, x1: 86, y0: 60, y1: 92 };

/** 倉鼠在房間裡走來走去 */
function useHamsterAI(state, mood) {
  const [h, setH] = useState({ x: 50, y: 78, sprite: 'hamster_idle', flip: false, dur: 0 });
  const pos = useRef({ x: 50, y: 78 });
  const walkT = useRef(null);
  const doneT = useRef(null);
  const busy = useRef(0);
  const set = (p) => { if (p.x != null) pos.current = { x: p.x, y: p.y ?? pos.current.y }; setH((o) => ({ ...o, ...p })); };
  const stopWalk = () => { clearInterval(walkT.current); clearTimeout(doneT.current); walkT.current = null; };
  const walkTo = useCallback((x, y, then) => {
    const o = pos.current;
    const dur = Math.max(400, Math.hypot(x - o.x, (y - o.y) * 0.6) * 70);
    stopWalk();
    let f = 0;
    walkT.current = setInterval(() => { f ^= 1; setH((v) => ({ ...v, sprite: f ? 'hamster_walk_2' : 'hamster_walk_1' })); }, 200);
    doneT.current = setTimeout(() => { stopWalk(); then?.(); }, dur);
    set({ x, y, dur, flip: x > o.x, sprite: 'hamster_walk_1' });
  }, []);
  const act = useCallback((sprite, ms, extra = {}) => {
    busy.current = Date.now() + ms;
    set({ sprite, dur: 0, ...extra });
  }, []);

  useEffect(() => {
    if (mood === 'sleep') {
      stopWalk();
      const spot = state.placed.bed ? SPOT.bed : SPOT.house;
      set({ x: spot.x, y: spot.y + 2, sprite: 'hamster_sleep', dur: 0, flip: false });
      return undefined;
    }
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (Date.now() < busy.current || walkT.current) { setTimeout(tick, 800); return; }
      const r = Math.random();
      const idle = mood === 'sad' ? 'hamster_sad' : 'hamster_idle';
      if (r < 0.5) walkTo(rand(AREA.x0, AREA.x1), rand(AREA.y0, AREA.y1), () => set({ sprite: idle }));
      else if (r < 0.62) act('hamster_wash', 2500);
      else if (r < 0.77 && state.placed.wheel && mood !== 'sad') {
        walkTo(SPOT.wheel.x - 4, SPOT.wheel.y + 4, () => { act('hamster_wheel', 5000, { onWheel: true }); setTimeout(() => set({ onWheel: false, sprite: idle, y: SPOT.wheel.y + 6 }), 5000); });
      } else set({ sprite: idle });
      setTimeout(tick, rand(2500, 5000));
    };
    set({ sprite: mood === 'sad' ? 'hamster_sad' : 'hamster_idle', onWheel: false });
    const t = setTimeout(tick, 1200);
    return () => { alive = false; clearTimeout(t); stopWalk(); };
  }, [mood, state.placed.wheel, state.placed.bed, walkTo, act]);

  return { h, walkTo, act, set };
}

export default function Hamster() {
  const { data, actions } = useLedger();
  const { toast } = useUI();
  const [s, setS] = useState(() => data.settings.hamster ?? initHamster());
  const [now, setNow] = useState(Date.now());
  const [sheet, setSheet] = useState(null);
  const [hearts, setHearts] = useState([]);
  const [bowlFood, setBowlFood] = useState(null);
  const saveT = useRef(null);
  const latest = useRef(s);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60e3); return () => clearInterval(t); }, []);
  const save = (next) => {
    latest.current = next; setS(next);
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => actions.updateSettings({ hamster: latest.current }).catch((e) => toast(`倉鼠存檔失敗：${e.message}`)), 800);
  };
  useEffect(() => () => { if (saveT.current) { clearTimeout(saveT.current); actions.updateSettings({ hamster: latest.current }).catch(() => {}); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!data.settings.hamster) save(s); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = dayOf(now);
  const days = useMemo(() => recordDays(data.transactions), [data.transactions]);
  const tasks = tasksOf(s, days, today);
  const canClaim = tasks.some((t) => t.done && !t.claimed);
  const full = fullNow(s, now);
  const mood = moodOf(s, now);
  const night = mood === 'sleep';
  const { h, walkTo, act, set } = useHamsterAI(s, mood);

  const tryDo = (fn, ok) => { try { save(fn(latest.current)); if (ok) toast(ok); return true; } catch (e) { toast(e.message); return false; } };

  const onPet = () => {
    const n = latest.current.pet.day === today ? latest.current.pet.n : 0;
    save(pet(latest.current, today));
    const id = Math.random();
    setHearts((a) => [...a, { id, x: h.x + rand(-4, 4), y: h.y - 14 }]);
    setTimeout(() => setHearts((a) => a.filter((x) => x.id !== id)), 1200);
    if (night) { toast('噓，牠在睡覺'); return; }
    act('hamster_happy', 1800);
    if (n < PET_DAILY) toast('⭐ +1');
  };
  const doFeed = (key) => {
    if (!tryDo((x) => feed(x, key))) return;
    setSheet(null);
    setBowlFood(key);
    walkTo(SPOT.bowl.x + 10, SPOT.bowl.y - 1, () => {
      set({ flip: false });
      act('hamster_eat', 3000);
      setTimeout(() => { act('hamster_cheeks', 2000); setBowlFood(null); }, 3000);
    });
  };

  const things = [];
  for (const slot of Object.keys(FURNITURE)) {
    const tier = s.placed[slot];
    if (!tier || (slot === 'wheel' && h.onWheel)) continue;
    things.push({ key: slot, src: img(`${slot}_${tier}`), ...SPOT[slot] });
  }
  for (const k of Object.keys(DECOS)) if (s.decos[k]?.placed) things.push({ key: k, src: img(`deco_${k}`), ...SPOT[k] });

  return (
    <Page title={s.name} onBack={() => back('more')} right={<button className="link" onClick={() => setSheet('name')}>改名</button>}>
      <div className="ham-room" style={{ backgroundImage: `url(${img(night ? 'bg_room_night' : 'bg_room_day')})` }}>
        <div className="ham-hud">
          <div className="ham-pill"><img src={img('icon_coin')} alt="" />{s.seeds.toLocaleString()}</div>
          <div className="ham-pill"><img src={img('icon_star')} alt="" />{s.stars}</div>
          <div className="ham-pill ham-full" title="飽足度">
            <span>飽</span><i><b style={{ width: `${full}%`, background: full < 30 ? 'var(--expense)' : 'var(--income)' }} /></i>
          </div>
        </div>

        {things.map((t) => (
          <img key={t.key} className="ham-thing" src={t.src} alt="" draggable="false"
            style={{ left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, zIndex: t.z ?? Math.round(t.y) }} />
        ))}
        {bowlFood && s.placed.bowl > 0 && <img className="ham-thing" src={img(`food_${bowlFood}`)} alt="" style={{ left: `${SPOT.bowl.x}%`, top: `${SPOT.bowl.y - 3}%`, width: '11%', zIndex: 90 }} />}
        <button type="button" className="ham-me" onClick={onPet} aria-label="摸摸倉鼠"
          style={{
            left: `${h.onWheel ? SPOT.wheel.x : h.x}%`, top: `${h.onWheel ? SPOT.wheel.y : h.y}%`, width: h.onWheel ? `${SPOT.wheel.w}%` : '25%',
            zIndex: Math.round(h.y) + 1, transition: `left ${h.dur}ms linear, top ${h.dur}ms linear`,
          }}>
          <img src={img(h.sprite)} alt="" draggable="false" style={{ transform: h.flip ? 'scaleX(-1)' : 'none' }} />
        </button>
        {hearts.map((p) => <span key={p.id} className="ham-heart" style={{ left: `${p.x}%`, top: `${p.y}%` }}>{night ? 'z' : '♥'}</span>)}
        {night && <div className="ham-note">牠在睡覺，早上 7 點起床</div>}
        {!night && mood === 'sad' && <div className="ham-note">肚子餓了，餵牠吃點東西</div>}

        <div className="ham-bar">
          {[['feed', '餵食'], ['shop', '商店'], ['decorate', '布置'], ['tasks', '任務']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSheet(k)}>
              <img src={img(`icon_${k}`)} alt="" />{l}{k === 'tasks' && canClaim && <em />}
            </button>
          ))}
        </div>
      </div>
      <p className="small muted center" style={{ margin: '8px 0 0' }}>Beta：每天記帳領瓜子，買食物和家具。摸摸牠一天最多拿 {PET_DAILY} 顆星。</p>

      {sheet === 'feed' && (
        <Sheet title="餵食" onClose={() => setSheet(null)}>
          <div className="ham-grid">
            {Object.entries(FOODS).map(([k, f]) => (
              <button key={k} type="button" disabled={!(s.food[k] > 0)} onClick={() => doFeed(k)}>
                <img src={img(`food_${k}`)} alt="" /><b>{f.name}</b><span>有 {s.food[k] ?? 0} 個 · 飽 +{f.full}{f.stars ? ` · ⭐+${f.stars}` : ''}</span>
              </button>
            ))}
          </div>
          {Object.values(s.food).every((n) => !n) && <p className="small muted center">沒有食物了，去商店買。</p>}
        </Sheet>
      )}
      {sheet === 'shop' && <Shop s={s} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'decorate' && <Decorate s={s} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'tasks' && (
        <Sheet title="任務" onClose={() => setSheet(null)}>
          <div className="list">
            {tasks.filter((t) => t.id === 'daily' || !t.claimed).slice(0, 7).map((t) => (
              <div key={t.id} className="item">
                <div className="main"><div className="title">{t.title}</div><div className="sub">{t.sub || ' '}</div></div>
                <span className="ham-price"><img src={img('icon_coin')} alt="" />{t.reward}</span>
                <button className="btn small primary" style={{ marginLeft: 8 }} disabled={!t.done || t.claimed}
                  onClick={() => tryDo((x) => claim(x, t.id, days, today), `瓜子 +${t.reward}`)}>
                  {t.claimed ? '已領' : t.done ? '領取' : '未完成'}
                </button>
              </div>
            ))}
          </div>
          <p className="small muted" style={{ margin: '8px 4px 0' }}>自己記的帳才算（固定收支自動產生、匯入的不算），照新增那天算。</p>
        </Sheet>
      )}
      {sheet === 'name' && <NameSheet s={s} onSave={(name) => { save({ ...latest.current, name }); setSheet(null); }} onClose={() => setSheet(null)} />}
    </Page>
  );
}

function Shop({ s, tryDo, onClose }) {
  const [tab, setTab] = useState('food');
  return (
    <Sheet title="商店" onClose={onClose}>
      <div className="ham-hud-in"><img src={img('icon_coin')} alt="" />{s.seeds.toLocaleString()}　<img src={img('icon_star')} alt="" />{s.stars}</div>
      <div className="chips" style={{ marginBottom: 10 }}>
        {[['food', '食物'], ['furniture', '家具'], ['deco', '裝飾']].map(([k, l]) => <button key={k} className="chip" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'food' && (
        <div className="ham-grid">
          {Object.entries(FOODS).map(([k, f]) => (
            <button key={k} type="button" disabled={s.seeds < f.price} onClick={() => tryDo((x) => buyFood(x, k), `買了${f.name}`)}>
              <img src={img(`food_${k}`)} alt="" /><b>{f.name}</b><span className="ham-price"><img src={img('icon_coin')} alt="" />{f.price}</span>
              <span>有 {s.food[k] ?? 0} 個</span>
            </button>
          ))}
        </div>
      )}
      {tab === 'furniture' && Object.entries(FURNITURE).map(([slot, f]) => (
        <div key={slot} style={{ marginBottom: 12 }}>
          <div className="small muted" style={{ margin: '0 4px 6px' }}>{f.name}</div>
          <div className="ham-grid three">
            {f.tiers.map(([price, stars], i) => {
              const tier = i + 1; const own = (s.owned[slot] ?? 0) >= tier; const next = (s.owned[slot] ?? 0) + 1 === tier;
              const locked = s.stars < stars;
              return (
                <button key={tier} type="button" className={own ? 'own' : ''} disabled={own || !next || locked || s.seeds < price}
                  onClick={() => tryDo((x) => buyFurniture(x, slot, tier), `買了${f.name}`)}>
                  <img src={img(`${slot}_${tier}`)} alt="" style={{ opacity: locked && !own ? 0.4 : 1 }} />
                  {own ? <span>已擁有</span> : locked ? <span>⭐ {stars} 解鎖</span> : <span className="ham-price"><img src={img('icon_coin')} alt="" />{price}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      {tab === 'deco' && (
        <div className="ham-grid three">
          {Object.entries(DECOS).map(([k, d]) => {
            const own = !!s.decos[k]; const locked = s.stars < d.stars;
            return (
              <button key={k} type="button" className={own ? 'own' : ''} disabled={own || locked || s.seeds < d.price} onClick={() => tryDo((x) => buyDeco(x, k), `買了${d.name}`)}>
                <img src={img(`deco_${k}`)} alt="" style={{ opacity: locked && !own ? 0.4 : 1 }} /><b>{d.name}</b>
                {own ? <span>已擁有</span> : locked ? <span>⭐ {d.stars} 解鎖</span> : <span className="ham-price"><img src={img('icon_coin')} alt="" />{d.price}</span>}
              </button>
            );
          })}
        </div>
      )}
    </Sheet>
  );
}

function Decorate({ s, tryDo, onClose }) {
  return (
    <Sheet title="布置" onClose={onClose}>
      {Object.entries(FURNITURE).filter(([slot]) => s.owned[slot] > 0).map(([slot, f]) => (
        <div key={slot} style={{ marginBottom: 12 }}>
          <div className="small muted" style={{ margin: '0 4px 6px' }}>{f.name}</div>
          <div className="ham-grid three">
            {[0, ...Array.from({ length: s.owned[slot] }, (_, i) => i + 1)].map((t) => (
              <button key={t} type="button" className={s.placed[slot] === t ? 'own' : ''} onClick={() => tryDo((x) => place(x, slot, t))}>
                {t ? <img src={img(`${slot}_${t}`)} alt="" /> : <div className="ham-none">收起來</div>}
              </button>
            ))}
          </div>
        </div>
      ))}
      {Object.keys(s.decos).length > 0 && (
        <div className="ham-grid three">
          {Object.keys(s.decos).map((k) => (
            <button key={k} type="button" className={s.decos[k].placed ? 'own' : ''} onClick={() => tryDo((x) => toggleDeco(x, k))}>
              <img src={img(`deco_${k}`)} alt="" /><span>{s.decos[k].placed ? '擺著' : '收著'}</span>
            </button>
          ))}
        </div>
      )}
    </Sheet>
  );
}

function NameSheet({ s, onSave, onClose }) {
  const [name, setName] = useState(s.name);
  return (
    <Sheet title="幫牠取名字" onClose={onClose} onSave={() => onSave(name.trim().slice(0, 12) || s.name)}>
      <div className="form"><input className="input" maxLength={12} value={name} onChange={(e) => setName(e.target.value)} /></div>
    </Sheet>
  );
}
