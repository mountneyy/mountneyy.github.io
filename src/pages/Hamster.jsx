// 養倉鼠（beta）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Icon, Page, Sheet, back, go, useUI } from '../ui/kit.jsx';
import {
  BADGES, DECOS, DRAW_COST, FOODS, FURNITURE, PET_DAILY, PITY, RARES, SIGNIN_REWARDS, badgeList, buyDeco, buyFood, buyFurniture, buyLimited, bump, claim,
  claimBadge, claimExtra, dayOf, draw, ensure, extraTasks, feed, fullNow, initHamster, limitedOfWeek, moodOf, pet, place, recordDays,
  signIn, signinState, tasksOf, todayTxns, toggleDeco, foundHamster, hideSpotsOf, HIDE_DAILY,
  needsOf, dropsNow, poopsNow, dropSpot, pickDrop, cleanPoop, refill,
  eatStash, takeStash, runTick, addKm, gamesLeft, finishGame, farmState, plantSeeds, harvest, note, daysTogether, diaryLine, GAME_DAILY, FARM_COST, FARM_GAIN,
} from '../lib/hamster.js';

/** 新圖到了就把檔名加進來（抽獎的稀有款要有圖才會出現在獎池） */
const ART = new Set([]);
const decoImg = (k) => (k.startsWith('rare_') ? k : `deco_${k}`);
const decoName = (k) => DECOS[k]?.name ?? RARES[k]?.name ?? k;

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
  bowl: { x: 46, y: 83, w: 24 },
  plant: { x: 90, y: 90, w: 22 },
  lamp: { x: 9, y: 48, w: 20 },
};
const AREA = { x0: 14, x1: 86, y0: 58, y1: 85 };
const DEFAULT_SPOT = { x: 50, y: 76, w: 26 };
const spotOf = (s, k) => ({ ...(SPOT[k] ?? SPOT[k.replace('rare_', '')] ?? DEFAULT_SPOT), ...(s.pos?.[k] ?? {}) });

/** 倉鼠在房間裡走來走去 */
function useHamsterAI(state, mood, onRun) {
  const sp = (k) => spotOf(state, k);
  const [h, setH] = useState({ x: 50, y: 78, sprite: 'hamster_idle', flip: false, dur: 0 });
  const pos = useRef({ x: 50, y: 78 });
  const posRef = () => pos.current;
  const walkT = useRef(null);
  const doneT = useRef(null);
  const busy = useRef(0);
  const set = (p) => { if (p.x != null) pos.current = { x: p.x, y: p.y ?? pos.current.y }; setH((o) => ({ ...o, ...p })); };
  const stopWalk = () => { clearInterval(walkT.current); clearTimeout(doneT.current); walkT.current = null; };
  /** 走過去；carry：嘴裡叼木屑走（同一張圖，慢一點） */
  const walkTo = useCallback((x, y, then, { carry = false } = {}) => {
    const o = pos.current;
    const dur = Math.max(400, Math.hypot(x - o.x, (y - o.y) * 0.6) * (carry ? 110 : 95));
    stopWalk();
    let f = 0;
    walkT.current = setInterval(() => { f ^= 1; if (!carry) setH((v) => ({ ...v, sprite: f ? 'hamster_walk_2' : 'hamster_walk_1' })); }, 320);
    doneT.current = setTimeout(() => { stopWalk(); then?.(); }, dur);
    set({ x, y, dur, flip: x > o.x, sprite: carry ? 'hamster_carry' : 'hamster_walk_1' });
  }, []);
  const act = useCallback((sprite, ms, extra = {}) => {
    busy.current = Date.now() + ms;
    set({ sprite, dur: 0, ...extra });
  }, []);

  useEffect(() => {
    if (mood === 'sleep') {
      stopWalk();
      const spot = state.placed.bed ? sp('bed') : sp('house');
      set({ x: spot.x, y: spot.y + 2, sprite: 'hamster_sleep', dur: 0, flip: false, inTunnel: null, hidden: false, onWheel: false });
      return undefined;
    }
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (Date.now() < busy.current || walkT.current) { setTimeout(tick, 800); return; }
      const r = Math.random();
            const p = posRef();
      const near = (v, d, lo, hi) => Math.max(lo, Math.min(hi, v + rand(-d, d)));
      // 平常大多趴著慢慢爬來爬去，停下來也是趴著；偶爾坐起來整理毛、站起來聞。每個動作都撐久一點，不要一直換
      const rest = mood === 'sad' ? 'hamster_sad' : 'hamster_walk_1';
      const back = () => act(rest, rand(2500, 5000));
      const w = state.placed.wheel && mood !== 'sad' ? sp('wheel') : null;
      const tun = state.placed.tunnel === 1 && mood !== 'sad' ? sp('tunnel') : null;
      const plan = mood === 'sad'
        ? [[55, () => act('hamster_sad', rand(4000, 7000))], [30, () => walkTo(near(p.x, 10, AREA.x0, AREA.x1), near(p.y, 5, AREA.y0, AREA.y1), back)], [15, () => act('hamster_groom', 4000)]]
        : [
          [55, () => walkTo(near(p.x, 20, AREA.x0, AREA.x1), near(p.y, 9, AREA.y0, AREA.y1), back)],
          [12, () => walkTo(rand(AREA.x0, AREA.x1), rand(AREA.y0, AREA.y1), back)],
          [7, () => act(Math.random() < 0.5 ? 'hamster_wash' : 'hamster_groom', rand(3500, 5000))],
          [5, () => act('hamster_stand', 3000)],
          [4, () => act('hamster_idle', 4000)],
          [2, () => act('hamster_stretch', 2200)],
          [w ? 10 : 0, () => walkTo(w.x - 4, w.y + 4, () => { act('hamster_wheel', 8000, { onWheel: true }); onRun?.(0.03); setTimeout(() => act(rest, 3000, { onWheel: false, x: w.x - 4, y: w.y + 6 }), 8000); })],
          [tun ? 5 : 0, () => walkTo(tun.x + 4, tun.y - 1, () => {
            act('hamster_idle', 6200, { inTunnel: 'hamster_hide', hidden: true });
            setTimeout(() => set({ inTunnel: 'hamster_peek' }), 3800);
            setTimeout(() => act(rest, 3000, { inTunnel: null, hidden: false, x: tun.x + 12, y: Math.min(AREA.y1, tun.y + 3) }), 6200);
          })],
        ];
      const total = plan.reduce((a, [wt]) => a + wt, 0);
      let x = r * total;
      (plan.find(([wt]) => (x -= wt) < 0) ?? plan[plan.length - 1])[1]();
      setTimeout(tick, 1000);
    };
    set({ sprite: mood === 'sad' ? 'hamster_sad' : 'hamster_walk_1', onWheel: false });
    const t = setTimeout(tick, 1200);
    return () => { alive = false; clearTimeout(t); stopWalk(); };
  }, [mood, state.placed.wheel, state.placed.bed, JSON.stringify(state.pos), walkTo, act]); // eslint-disable-line react-hooks/exhaustive-deps

  return { h, walkTo, act, set, stop: stopWalk };
}

export default function Hamster() {
  const { data, actions } = useLedger();
  const { toast, confirm } = useUI();
  const [s, setS] = useState(() => ensure(data.settings.hamster ?? initHamster()));
  const [now, setNow] = useState(Date.now());
  const [sheet, setSheet] = useState(null);
  const [hearts, setHearts] = useState([]);
  const [bowlFood, setBowlFood] = useState(null);
  const [moving, setMoving] = useState(false);
  const [game, setGame] = useState(null); // 躲貓貓
  const [game2, setGame2] = useState(false); // 接瓜子
  const [holding, setHolding] = useState(null); // 拿著食物
  const holdDrag = useRef(false);
  const roomRef = useRef(null);
  const saveT = useRef(null);
  const latest = useRef(s);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60e3); return () => clearInterval(t); }, []);
  const save = (next) => {
    latest.current = next; setS(next);
    clearTimeout(saveT.current);
    saveT.current = setTimeout(() => { saveT.current = null; actions.updateSettings({ hamster: latest.current }).catch((e) => toast(`倉鼠存檔失敗：${e.message}`)); }, 800);
  };
  useEffect(() => () => { if (saveT.current) { clearTimeout(saveT.current); actions.updateSettings({ hamster: latest.current }).catch(() => {}); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!data.settings.hamster) save(s); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = dayOf(now);
  const days = useMemo(() => recordDays(data.transactions), [data.transactions]);
  const txnsToday = useMemo(() => todayTxns(data.transactions, today), [data.transactions, today]);
  const tasks = tasksOf(s, days, today);
  const extras = extraTasks(s, txnsToday, today);
  const badges = badgeList(s, days);
  const sign = signinState(s, today);
  const dots = {
    games: gamesLeft(s, today) > 0 || farmState(s, now).ready,
    tasks: tasks.some((t) => t.done && !t.claimed) || extras.some((t) => t.done && !t.claimed),
    signin: !sign.done,
    badges: badges.some((b) => b.done && !b.claimed),
  };
  const full = fullNow(s, now);
  const mood = moodOf(s, now);
  const night = mood === 'sleep';
  const { h, walkTo, act, set, stop } = useHamsterAI(s, mood, (km) => save(note(addKm(latest.current, km), dayOf(Date.now()), { km })));
  const meRef = useRef(null);
  const petT = useRef([]);
  const latestH = useRef(h);
  latestH.current = h;

  const tryDo = (fn, ok) => { try { save(fn(latest.current)); if (ok) toast(ok); return true; } catch (e) { toast(e.message); return false; } };

  const onPet = () => {
    if (moving || game || holding) return;
    const n = latest.current.pet.day === today ? latest.current.pet.n : 0;
    save(note(bump(pet(latest.current, today), 'pets', today), today, { pets: 1 }));
    if (night) {
      const id = Math.random();
      setHearts((x) => [...x, { id, x: h.x + rand(-4, 4), y: h.y - 14 }]);
      setTimeout(() => setHearts((x) => x.filter((v) => v.id !== id)), 1200);
      toast('噓，牠在睡覺'); return;
    }
    if (h.hidden || h.onWheel) return;
    // 被摸：先停在原地（走到一半就停在當下的位置），縮一下（偶爾一臉不爽），停一會兒才慢慢爬走
    stop();
    petT.current.forEach(clearTimeout);
    let x = h.x; let y = h.y;
    if (meRef.current && roomRef.current) {
      const r = roomRef.current.getBoundingClientRect(); const m = meRef.current.getBoundingClientRect();
      x = ((m.left + m.width / 2 - r.left) / r.width) * 100; y = ((m.bottom - r.top) / r.height) * 100;
    }
    const away = x > 50 ? -10 : 10;
    act(Math.random() < 0.3 ? 'hamster_bothered_2' : 'hamster_bothered', 6000, { x, y, dur: 0 });
    petT.current = [
      setTimeout(() => act('hamster_walk_1', 3500), 2600),
      setTimeout(() => walkTo(Math.max(AREA.x0, Math.min(AREA.x1, x + away)), y, () => act('hamster_walk_1', 3000)), 3800),
    ];
    if (n < PET_DAILY) toast('⭐ +1');
  };
  // 太飽還餵：塞頰囊，叼去小屋旁邊藏起來
  const afterFeed = (key, fromBowl) => {
    const st = latest.current.stashed;
    save(note(latest.current, today, st ? { stashed: 1 } : { ate: [key] }));
    if (fromBowl) setBowlFood(key);
    const go2 = () => {
      if (st) {
        act('hamster_stuff', 2000);
        const hs = spotOf(latest.current, 'house');
        setTimeout(() => { setBowlFood(null); walkTo(hs.x + 14, Math.min(AREA.y1, hs.y + 6), () => act('hamster_push', 2500), { carry: true }); }, 2000);
        toast('太飽了，牠塞進頰囊拿去藏起來');
        return;
      }
      act('hamster_eat', 3500);
      setTimeout(() => { act('hamster_stuff', 1800); setBowlFood(null); setTimeout(() => act('hamster_cheeks', 2500), 1800); }, 3500);
    };
    if (!fromBowl) { go2(); return; }
    const bw = spotOf(latest.current, 'bowl');
    walkTo(bw.x + 10, bw.y - 1, () => { set({ flip: false }); go2(); });
  };
  const eatHere = (key) => {
    if (!tryDo((x) => bump(feed(x, key), 'feeds', today))) return;
    setHolding(null);
    afterFeed(key, false);
  };
  const doFeed = (key) => {
    if (!tryDo((x) => bump(feed(x, key), 'feeds', today))) return;
    setSheet(null); setHolding(null);
    afterFeed(key, true);
  };

  // 每分鐘：跑輪里程、餓了自己吃存糧
  useEffect(() => {
    // 里程累積到 0.05 公里以上才存，不要每分鐘都寫一次
    const before = latest.current.run?.km ?? 0;
    let n = latest.current; let dirty = false;
    const r = runTick(n, now);
    const delta = r.run.km - before;
    if (delta >= 0.05) { n = note(r, today, { km: delta }); dirty = true; }
    const e = eatStash(n, now);
    if (e.ate) { n = note(e.s, today, { ate: [e.ate] }); dirty = true; toast(`牠餓了，自己去吃藏起來的${FOODS[e.ate].name}`); }
    if (dirty) save(n);
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  // 擺放模式：拖家具
  const drag = useRef(null);
  const onDown = (key) => (e) => {
    if (!moving) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = key;
  };
  const pctOf = (e) => { const r = roomRef.current.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }; };
  // 抓倉鼠：按住拖超過一點點就是抓起來，沒拖就是摸摸
  const grab = useRef(null);
  const startGrab = (e) => {
    if (moving || game || holding || h.hidden || h.onWheel) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    grab.current = { sx: e.clientX, sy: e.clientY, moved: false };
  };
  const onMove = (e) => {
    if (grab.current && roomRef.current) {
      const g = grab.current;
      if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 8) return;
      if (night) return;
      const p = pctOf(e);
      if (!g.moved) { g.moved = true; stop(); petT.current.forEach(clearTimeout); }
      act('hamster_bothered', 600000, { x: Math.max(5, Math.min(95, p.x)), y: Math.max(25, Math.min(98, p.y + 9)), dur: 0, grabbed: true });
      return;
    }
    if (holdDrag.current && roomRef.current) { const p = pctOf(e); setHolding((o) => (o ? { ...o, x: p.x, y: p.y } : o)); return; }
    if (!drag.current || !roomRef.current) return;
    const r = roomRef.current.getBoundingClientRect();
    const sp0 = spotOf(latest.current, drag.current);
    const x = Math.max(5, Math.min(95, ((e.clientX - r.left) / r.width) * 100));
    const y = Math.max(30, Math.min(97, ((e.clientY - r.top) / r.height) * 100 + sp0.w * 0.25));
    const cur = latest.current;
    latest.current = { ...cur, pos: { ...cur.pos, [drag.current]: { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } } };
    setS(latest.current);
  };
  const onUp = (e) => {
    if (grab.current) {
      const g = grab.current; grab.current = null;
      if (!g.moved) { onPet(); return; }
      // 放下：落在地板範圍內，愣一下再爬走
      const x = Math.max(AREA.x0, Math.min(AREA.x1, latestH.current.x));
      const y = Math.max(AREA.y0, Math.min(AREA.y1, latestH.current.y));
      act('hamster_walk_1', 2500, { x, y, dur: 250, grabbed: false });
      save(note(latest.current, today, { grabbed: 1 }));
      return;
    }
    if (holdDrag.current) {
      holdDrag.current = false;
      const p = holding;
      if (!p) return;
      const hx = h.x; const hy = h.y - 8;
      const bw = spotOf(latest.current, 'bowl');
      if (Math.abs(p.x - hx) < 12 && Math.abs(p.y - hy) < 12 && !night) eatHere(p.key);
      else if (s.placed.bowl && Math.abs(p.x - bw.x) < 12 && Math.abs(p.y - (bw.y - 5)) < 10) doFeed(p.key);
      return;
    }
    if (drag.current) { drag.current = null; save(latest.current); }
  };

  // 躲貓貓
  const startHide = () => {
    if (night) { toast('牠在睡覺，明天再玩'); return; }
    const spots = hideSpotsOf(latest.current);
    if (spots.length < 2) { toast('要擺 2 個以上能躲的家具（小屋、隧道、床）'); return; }
    const spot = spots[Math.floor(Math.random() * spots.length)];
    setSheet(null);
    setGame({ phase: 'hiding', spot, tries: 0 });
    act('hamster_idle', 120000, { hidden: true, inTunnel: null, onWheel: false });
    setTimeout(() => setGame((g) => (g ? { ...g, phase: 'seek' } : g)), 1600);
  };
  const reveal = (spot) => {
    const sp0 = spotOf(latest.current, spot);
    setGame(null);
    if (spot === 'tunnel' && latest.current.placed.tunnel === 1) {
      act('hamster_idle', 1700, { inTunnel: 'hamster_peek', hidden: true });
      setTimeout(() => act('hamster_walk_1', 3000, { inTunnel: null, hidden: false, x: sp0.x + 12, y: Math.min(95, sp0.y + 3), dur: 0 }), 1600);
      return;
    }
    act('hamster_stand', 2500, { hidden: false, x: sp0.x + 6, y: Math.min(95, sp0.y + 3), dur: 0 });
  };
  const guess = (key) => {
    if (game?.phase !== 'seek') return;
    if (key === game.spot) {
      const r = foundHamster(latest.current, today);
      save(note(r.s, today, { found: 1 }));
      toast(r.reward ? '找到了！瓜子 +5、⭐ +1' : `找到了！（今天的獎勵 ${HIDE_DAILY} 次領完了）`);
      reveal(key);
    } else if (game.tries >= 1) { toast('在這裡！'); reveal(game.spot); }
    else { setGame({ ...game, tries: game.tries + 1, wrong: key }); toast('不在這裡，再猜一次'); }
  };

  // 拍照：把房間畫成一張圖
  const photo = async () => {
    const W = 720; const H = 1280;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const load = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
    try {
      g.drawImage(await load(img(night ? 'bg_room_night' : 'bg_room_day')), 0, 0, W, H);
      const list = [...things.map((t) => ({ ...t, z: t.z ?? Math.round(t.y) }))];
      if (!h.hidden) list.push({ src: img(h.sprite), x: h.onWheel ? wheel.x : h.x, y: h.onWheel ? wheel.y : h.y, w: h.onWheel ? wheel.w : 25, z: Math.round(h.y) + 1, flip: h.flip });
      list.sort((a, b) => a.z - b.z);
      for (const t of list) {
        const im = await load(t.src); const w = (t.w / 100) * W; const x = (t.x / 100) * W; const y = (t.y / 100) * H;
        g.save(); g.translate(x, y - w);
        if (t.flip) { g.scale(-1, 1); g.drawImage(im, -w / 2, 0, w, w); } else g.drawImage(im, -w / 2, 0, w, w);
        g.restore();
      }
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
      const file = new File([blob], `${latest.current.name}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }).catch(() => {}); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { toast(`拍照失敗：${e.message}`); }
  };

  const things = [];
  for (const slot of Object.keys(FURNITURE)) {
    const tier = s.placed[slot];
    if (!tier || (slot === 'wheel' && h.onWheel)) continue;
    const src = slot === 'tunnel' && h.inTunnel && tier === 1 ? img(h.inTunnel) : img(`${slot}_${tier}`);
    things.push({ key: slot, src, ...spotOf(s, slot) });
  }
  for (const k of Object.keys(s.decos)) if (s.decos[k]?.placed) things.push({ key: k, src: img(decoImg(k)), ...spotOf(s, k) });
  const wheel = spotOf(s, 'wheel');
  const bowl = spotOf(s, 'bowl');

  return (
    <Page title={s.name} onBack={() => back('more')} right={<button className="link" onClick={() => setSheet('name')}>改名</button>}>
      <div ref={roomRef} className={`ham-room${moving ? ' moving' : ''}${holding ? ' holding' : ''}`} style={{ backgroundImage: `url(${img(night ? 'bg_room_night' : 'bg_room_day')})` }}
        onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="ham-hud">
          <div className="ham-pill"><img src={img('icon_coin')} alt="" />{s.seeds.toLocaleString()}</div>
          <div className="ham-pill"><img src={img('icon_star')} alt="" />{s.stars}</div>
          {s.tickets > 0 && <div className="ham-pill">🎟️ {s.tickets}</div>}
          <div className="ham-pill ham-needs">
            {needsOf(s, now).map((n) => (
              <span key={n.key} className="ham-need"><span>{n.label}</span><i><b style={{ width: `${n.value}%`, background: n.bad ? 'var(--expense)' : 'var(--income)' }} /></i></span>
            ))}
          </div>
        </div>
        {!moving && !game && !holding && (
          <div className="ham-side">
            {[['signin', 'calendar', '簽到'], ['gacha', 'gift', '抽獎'], ['badges', 'star', '成就'], ['games', 'game', '遊戲'], ['diary', 'book', '日記'], ['photo', 'eye', '拍照']].map(([k, ic, l]) => (
              <button key={k} type="button" onClick={() => (k === 'hide' ? startHide() : k === 'photo' ? photo() : setSheet(k))}><Icon name={ic} /><span>{l}</span>{dots[k] && <em />}</button>
            ))}
          </div>
        )}

        {things.map((t) => (
          <img key={t.key} className={`ham-thing${game?.phase === 'seek' && hideSpotsOf(s).includes(t.key) ? ' seek' : ''}${game?.wrong === t.key ? ' wrong' : ''}`} src={t.src} alt="" draggable="false"
            onPointerDown={onDown(t.key)} onClick={() => guess(t.key)}
            style={{ left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, zIndex: t.z ?? Math.round(t.y) }} />
        ))}
        {!moving && Array.from({ length: dropsNow(s, now) }, (_, i) => { const p = dropSpot('d', i, s.dropsAt); return (
          <button key={`d${i}`} type="button" className="ham-drop" style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 150 }}
            onClick={() => { const before = latest.current.seeds; if (tryDo((x) => pickDrop(x))) toast(`撿到瓜子 +${latest.current.seeds - before}`); }}>
            <img src={img('food_seed')} alt="瓜子" draggable="false" />
          </button>
        ); })}
        {!moving && Array.from({ length: poopsNow(s, now) }, (_, i) => { const p = dropSpot('p', i, s.poopsAt); return (
          <button key={`p${i}`} type="button" className="ham-poop" aria-label="清便便" style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 150 }}
            onClick={() => tryDo((x) => note(cleanPoop(x), today, { poops: 1 }), '清乾淨了 +1')}><i /><i /></button>
        ); })}
        {!moving && s.placed.bottle > 0 && (() => { const b = spotOf(s, 'bottle'); const low = needsOf(s, now)[1].value < 40; return (
          <button type="button" className={`ham-bottle${low ? ' low' : ''}`} aria-label="加水"
            style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.w * 0.5625 * 1.0}%` }}
            onClick={() => tryDo((x) => refill(x), '水加滿了')}>{low && <span>沒水了，點我加水</span>}</button>
        ); })()}
        {!moving && s.stash.length > 0 && (() => { const hs = spotOf(s, 'house'); return (
          <button type="button" className="ham-stash" style={{ left: `${hs.x + 14}%`, top: `${Math.min(AREA.y1, hs.y + 6)}%`, zIndex: 140 }}
            onClick={async () => { if (await confirm(`牠藏了 ${s.stash.length} 個食物，要拿回來嗎？`, { ok: '拿回來' })) tryDo((x) => takeStash(x), '拿回來了'); }}>
            {s.stash.slice(0, 3).map((k, i) => <img key={i} src={img(`food_${k}`)} alt="" style={{ marginLeft: i ? '-40%' : 0 }} />)}
          </button>
        ); })()}
        {!moving && s.decos.plant?.placed && (() => { const pl = spotOf(s, 'plant'); const f = farmState(s, now); return (
          <button type="button" className={`ham-farm${f.ready ? ' ready' : ''}`} style={{ left: `${pl.x}%`, top: `${pl.y - pl.w * 0.5625 - 1}%` }}
            onClick={() => (f.ready ? tryDo((x) => harvest(x), `收成瓜子 +${FARM_GAIN}`) : f.growing ? toast(`還要 ${Math.ceil(f.left / 60e3)} 分鐘`) : tryDo((x) => plantSeeds(x), `種下 ${FARM_COST} 顆瓜子`))}>
            {f.ready ? '收成！' : f.growing ? `🌱 ${Math.floor(f.left / 3600e3)}:${String(Math.ceil((f.left % 3600e3) / 60e3) % 60).padStart(2, '0')}` : `種瓜子 ${FARM_COST}`}
          </button>
        ); })()}
        {game2 && <CatchGame onEnd={(n) => { setGame2(false); tryDo((x) => note(finishGame(x, n, today), today, { caught: n }), `接到 ${n} 顆，瓜子 +${Math.min(40, n)}`); }} />}
        {bowlFood && s.placed.bowl > 0 && <img className="ham-thing" src={img(`food_${bowlFood}`)} alt="" style={{ left: `${bowl.x}%`, top: `${bowl.y - 3}%`, width: '11%', zIndex: 98 }} />}
        <button ref={meRef} type="button" className={`ham-me${h.grabbed ? ' grabbed' : ''}`} onPointerDown={startGrab} aria-label="摸摸倉鼠，或按住拖著走"
          style={{
            left: `${h.onWheel ? wheel.x : h.x}%`, top: `${h.onWheel ? wheel.y : h.y}%`, width: h.onWheel ? `${wheel.w}%` : '25%',
            zIndex: h.grabbed ? 260 : Math.round(h.y) + 1, transition: `left ${h.dur}ms linear, top ${h.dur}ms linear`, opacity: moving ? 0.4 : 1, visibility: h.hidden ? 'hidden' : 'visible',
          }}>
          <img src={img(h.sprite)} alt="" draggable="false" style={{ transform: h.flip ? 'scaleX(-1)' : 'none' }} />
        </button>
        {hearts.map((p) => <span key={p.id} className="ham-heart" style={{ left: `${p.x}%`, top: `${p.y}%` }}>z</span>)}
        {game?.phase === 'hiding' && <div className="ham-cover">倉鼠在找地方躲…</div>}
        {game?.phase === 'seek' && <div className="ham-note">牠躲起來了，點點看在哪裡 <button type="button" className="link small" onClick={() => reveal(game.spot)}>不玩了</button></div>}
        {holding && (
          <>
            <img className="ham-held" src={img(`food_${holding.key}`)} alt="" draggable="false"
              style={{ left: `${holding.x}%`, top: `${holding.y}%` }}
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); holdDrag.current = true; }} />
            <div className="ham-note">把{FOODS[holding.key].name}拖到倉鼠身上或碗裡 <button type="button" className="link small" onClick={() => setHolding(null)}>不餵了</button></div>
          </>
        )}
        {moving && <div className="ham-note">拖動家具到想要的位置</div>}
        {!moving && !game && !holding && night && <div className="ham-note low">牠在睡覺，早上 7 點起床</div>}
        {!moving && !game && !holding && !night && mood === 'sad' && (() => { const bad = needsOf(s, now).find((n) => n.bad)?.key; return (
          <div className="ham-note low">{bad === 'full' ? '肚子餓了，餵牠吃點東西' : bad === 'water' ? '沒水了，點水瓶加水' : '便便太多了，點一下清掉'}</div>
        ); })()}

        <div className="ham-bar">
          {moving ? (
            <>
              <button type="button" style={{ gridColumn: 'span 2' }} onClick={() => { save({ ...latest.current, pos: {} }); }}><span className="ham-txtbtn">全部歸位</span></button>
              <button type="button" style={{ gridColumn: 'span 2' }} onClick={() => setMoving(false)}><span className="ham-txtbtn primary">完成</span></button>
            </>
          ) : [['feed', '餵食'], ['shop', '商店'], ['decorate', '布置'], ['tasks', '任務']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSheet(k)}>
              <img src={img(`icon_${k}`)} alt="" />{l}{dots[k] && <em />}
            </button>
          ))}
        </div>
      </div>
      <p className="small muted center" style={{ margin: '8px 0 0' }}>Beta：每天簽到、記帳領瓜子。摸摸牠一天最多拿 {PET_DAILY} 顆星。</p>

      {sheet === 'feed' && (
        <Sheet title="餵食" onClose={() => setSheet(null)}>
          <div className="ham-grid">
            {Object.entries(FOODS).map(([k, f]) => (
              <button key={k} type="button" disabled={!(s.food[k] > 0)} onClick={() => { setSheet(null); setHolding({ key: k, x: 50, y: 82 }); }}>
                <img src={img(`food_${k}`)} alt="" /><b>{f.name}</b><span>有 {s.food[k] ?? 0} 個 · 飽 +{f.full}{f.stars ? ` · ⭐+${f.stars}` : ''}</span>
              </button>
            ))}
          </div>
          {Object.values(s.food).every((n) => !n) && <p className="small muted center">沒有食物了，去商店買。</p>}
        </Sheet>
      )}
      {sheet === 'shop' && <Shop s={s} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'decorate' && <Decorate s={s} tryDo={tryDo} onClose={() => setSheet(null)} onMove={() => { setSheet(null); setMoving(true); }} />}
      {sheet === 'tasks' && (
        <Sheet title="任務" onClose={() => setSheet(null)}>
          <div className="small muted" style={{ margin: '0 4px 6px' }}>今天</div>
          <div className="list">
            {[tasks[0], ...extras].map((t) => (
              <TaskRow key={t.id} t={t} onClaim={() => (t.id === 'daily'
                ? tryDo((x) => claim(x, 'daily', days, today), `瓜子 +${t.reward}`)
                : tryDo((x) => claimExtra(x, t.key, txnsToday, today), `瓜子 +${t.reward}`))} />
            ))}
          </div>
          <p className="small muted" style={{ margin: '6px 4px 12px' }}>今天的兩個小任務都領完，送一張補簽卡（最多存 3 張，現在 {s.signin.cards} 張）。</p>
          <div className="small muted" style={{ margin: '0 4px 6px' }}>長期</div>
          <div className="list">
            {tasks.slice(1).filter((t) => !t.claimed).slice(0, 4).map((t) => (
              <TaskRow key={t.id} t={t} onClaim={() => tryDo((x) => claim(x, t.id, days, today), `瓜子 +${t.reward}`)} />
            ))}
          </div>
          <p className="small muted" style={{ margin: '8px 4px 0' }}>自己記的帳才算（固定收支自動產生、匯入的不算），照新增那天算。</p>
        </Sheet>
      )}
      {sheet === 'signin' && <SignInSheet s={s} today={today} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'gacha' && <GachaSheet s={s} save={save} latest={latest} onClose={() => setSheet(null)} />}
      {sheet === 'limited' && <LimitedSheet s={s} today={today} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'games' && (
        <Sheet title="遊戲" onClose={() => setSheet(null)}>
          <div className="list">
            <button type="button" className="item" onClick={() => startHide()}>
              <div className="main"><div className="title">躲貓貓</div><div className="sub">找出牠躲在哪，每天前 {HIDE_DAILY} 次有獎勵</div></div>
            </button>
            <button type="button" className="item" disabled={gamesLeft(s, today) < 1 || night} onClick={() => { setSheet(null); setGame2(true); }}>
              <div className="main"><div className="title">接瓜子</div><div className="sub">{night ? '牠在睡覺' : `左右拖倉鼠接掉下來的瓜子，今天還能玩 ${gamesLeft(s, today)} / ${GAME_DAILY} 次`}</div></div>
            </button>
          </div>
          <p className="small muted" style={{ margin: '8px 4px 0' }}>買了盆栽擺出來，可以點盆栽種瓜子：{FARM_COST} 顆種下去，4 小時後收 {FARM_GAIN} 顆。</p>
        </Sheet>
      )}
      {sheet === 'diary' && (
        <Sheet title={`${s.name}的日記`} onClose={() => setSheet(null)}>
          <div className="ham-diary-top">
            <div><b>{daysTogether(s, today)}</b><span>一起的天數</span></div>
            <div><b>{(s.run.day === today ? s.run.today : 0).toFixed(1)}</b><span>今天跑（公里）</span></div>
            <div><b>{s.run.km.toFixed(1)}</b><span>總共跑（公里）</span></div>
          </div>
          {!s.placed.wheel && <p className="small muted" style={{ margin: '0 4px 8px' }}>擺了跑輪，牠白天醒著的時候就會跑。</p>}
          <div className="list">
            {Object.keys(s.diary).sort().reverse().slice(0, 30).map((d) => (
              <div key={d} className="item"><div className="main"><div className="title">{d.slice(5).replace('-', '/')}{d === today ? '（今天）' : ''}</div><div className="sub">{diaryLine(s.diary[d])}</div></div></div>
            ))}
            {!Object.keys(s.diary).length && <div className="item"><div className="main"><div className="sub">還沒有紀錄</div></div></div>}
          </div>
        </Sheet>
      )}
      {sheet === 'badges' && (
        <Sheet title="成就" onClose={() => setSheet(null)}>
          <div className="list">
            {badges.map((b) => (
              <div key={b.id} className="item">
                <div className="main"><div className="title">{b.claimed ? '🏅 ' : ''}{b.title}</div><div className="sub">{rewardText(b.reward)}</div></div>
                <button className="btn small primary" disabled={!b.done || b.claimed} onClick={() => tryDo((x) => claimBadge(x, b.id, days), '拿到成就')}>
                  {b.claimed ? '已領' : b.done ? '領取' : '未達成'}
                </button>
              </div>
            ))}
          </div>
          <p className="small muted center" style={{ margin: '8px 0 0' }}>{badges.filter((b) => b.claimed).length} / {BADGES.length}</p>
        </Sheet>
      )}
      {sheet === 'name' && <NameSheet s={s} onSave={(name) => { save({ ...latest.current, name }); setSheet(null); }} onClose={() => setSheet(null)} />}
    </Page>
  );
}

const rewardText = (r) => [r.seeds && `瓜子 ${r.seeds}`, r.stars && `⭐ ${r.stars}`, r.tickets && `抽獎券 ${r.tickets}`,
  r.food && `${FOODS[r.food[0]].name} ×${r.food[1]}`].filter(Boolean).join('、');

function TaskRow({ t, onClaim }) {
  return (
    <div className="item">
      <div className="main"><div className="title">{t.title}</div><div className="sub">{t.sub || ' '}</div></div>
      <span className="ham-price"><img src={img('icon_coin')} alt="" />{t.reward}</span>
      <button className="btn small primary" style={{ marginLeft: 8 }} disabled={!t.done || t.claimed} onClick={onClaim}>
        {t.claimed ? '已領' : t.done ? '領取' : '未完成'}
      </button>
    </div>
  );
}

function SignInSheet({ s, today, tryDo, onClose }) {
  const st = signinState(s, today);
  const doneUpTo = st.done ? st.day : st.broken ? 0 : st.day - 1;
  return (
    <Sheet title="每日簽到" onClose={onClose}>
      <div className="ham-stamps">
        {SIGNIN_REWARDS.map((r, i) => {
          const d = i + 1; const got = d <= doneUpTo; const isToday = !st.done && d === st.day;
          return (
            <div key={d} className={`ham-stamp${got ? ' got' : ''}${isToday ? ' today' : ''}${d === 7 ? ' big' : ''}`}>
              <div className="small">第 {d} 天</div>
              <img src={img(d === 7 ? 'icon_star' : 'icon_coin')} alt="" />
              <div className="small">{r.seeds}{r.tickets ? ' + 券' : ''}{r.food ? ' + 點心' : ''}</div>
              {got && <span className="ham-paw">🐾</span>}
            </div>
          );
        })}
      </div>
      {st.done ? <p className="center muted">今天簽過了，明天再來。</p> : (
        <div className="form" style={{ marginTop: 12 }}>
          {st.canPatch && <button className="btn block" onClick={() => tryDo((x) => signIn(x, today, { patch: true }), '補簽成功')}>用補簽卡接上昨天（剩 {s.signin.cards} 張）</button>}
          {st.broken && !st.canPatch && <p className="small muted center" style={{ margin: 0 }}>斷掉了，從第 1 天重新開始。</p>}
          <button className="btn primary block" onClick={() => tryDo((x) => signIn(x, today), `簽到成功：${rewardText(SIGNIN_REWARDS[st.day - 1])}`)}>簽到</button>
        </div>
      )}
      <p className="small muted center" style={{ margin: '10px 0 0' }}>累積簽到 {s.signin.total} 天 · 補簽卡 {s.signin.cards} 張</p>
    </Sheet>
  );
}

function GachaSheet({ s, save, latest, onClose }) {
  const { toast } = useUI();
  const [prize, setPrize] = useState(null);
  const [spin, setSpin] = useState(false);
  const go1 = (useTicket) => {
    try {
      const r = draw(latest.current, { useTicket, availableArt: ART });
      setSpin(true); setPrize(null);
      setTimeout(() => { save(r.s); setPrize(r.prize); setSpin(false); }, 900);
    } catch (e) { toast(e.message); }
  };
  const rareLeft = Object.keys(RARES).filter((k) => ART.has(k) && !s.decos[k]).length;
  return (
    <Sheet title="抽獎" onClose={onClose}>
      <div className={`ham-gacha${spin ? ' spin' : ''}`}>
        {spin ? <div className="ham-capsule">？</div> : prize ? (
          <div className="ham-prize">
            {prize.kind === 'seeds' && <img src={img('icon_coin')} alt="" />}
            {prize.kind === 'food' && <img src={img(`food_${prize.key}`)} alt="" />}
            {(prize.kind === 'deco' || prize.kind === 'rare') && <img src={img(decoImg(prize.key))} alt="" />}
            {prize.kind === 'card' && <div className="ham-capsule">補</div>}
            <b>{prize.kind === 'rare' ? '✨ 稀有！' : ''}{prize.label}</b>
            {(prize.kind === 'deco' || prize.kind === 'rare') && <span className="small muted">已經擺進房間，可以在布置調整</span>}
          </div>
        ) : <div className="ham-capsule">🎁</div>}
      </div>
      <div className="grid2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
        <button className="btn primary" disabled={spin || s.seeds < DRAW_COST} onClick={() => go1(false)}>瓜子 {DRAW_COST} 抽一次</button>
        <button className="btn" disabled={spin || s.tickets < 1} onClick={() => go1(true)}>用券抽（{s.tickets} 張）</button>
      </div>
      <p className="small muted" style={{ margin: '10px 4px 0' }}>
        可能抽到瓜子、點心、補簽卡、裝飾{rareLeft ? `，還有 ${rareLeft} 種稀有家具` : ''}。
        {rareLeft ? `連續 ${PITY} 抽沒出稀有，下一抽一定出（已經 ${s.stats.sinceRare} 抽）。` : '稀有家具的圖還在畫，到了就會放進來。'}
      </p>
    </Sheet>
  );
}

function LimitedSheet({ s, today, tryDo, onClose }) {
  const { ends, items, week } = limitedOfWeek(today);
  const bought = s.limited.week === week ? s.limited.bought : [];
  return (
    <Sheet title="限定商店" onClose={onClose}>
      <p className="small muted" style={{ margin: '0 4px 10px' }}>每週一換，賣到 {ends.slice(5).replace('-', '/')}，每樣限買一次。</p>
      <div className="list">
        {items.map((it) => (
          <div key={it.id} className="item">
            <div className="main"><div className="title">{it.name}</div><div className="sub">{it.desc}</div></div>
            <button className="btn small primary" disabled={bought.includes(it.id) || s.seeds < it.price} onClick={() => tryDo((x) => buyLimited(x, it.id, today), `買了${it.name}`)}>
              {bought.includes(it.id) ? '已買' : <span className="ham-price" style={{ color: 'inherit' }}><img src={img('icon_coin')} alt="" />{it.price}</span>}
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/** 首頁小卡：倉鼠現在怎樣，有東西可以領就提醒 */
export function HomeHamster() {
  const { data, backend } = useLedger();
  const raw = data.settings.hamster;
  if (backend.encrypted || !raw || data.settings.homeShowHamster === false) return null;
  const s = ensure(raw);
  const now = Date.now();
  const today = dayOf(now);
  const mood = moodOf(s, now);
  const full = fullNow(s, now);
  const sprite = mood === 'sleep' ? 'hamster_sleep' : mood === 'sad' ? 'hamster_sad' : 'hamster_idle';
  const sign = signinState(s, today);
  const bad = needsOf(s, now).find((n) => n.bad)?.key;
  const drops = dropsNow(s, now); const poops = poopsNow(s, now);
  const text = mood === 'sleep' ? `${s.name}在睡覺` : bad === 'full' ? `${s.name}肚子餓了` : bad === 'water' ? `${s.name}沒水喝了` : bad === 'clean' ? '籠子該清了'
    : !sign.done ? '今天還沒簽到' : drops ? `地上有 ${drops} 顆瓜子` : poops ? `有 ${poops} 坨便便` : `${s.name}很好`;
  return (
    <button type="button" className="card ham-home" onClick={() => go('hamster')}>
      <img src={img(sprite)} alt="" />
      <div className="main">
        <div className="title">{text}</div>
        <div className="sub">飽足度 {Math.round(full)} · 瓜子 {s.seeds.toLocaleString()}</div>
      </div>
      {(!sign.done || mood === 'sad' || drops > 0) && <em />}
      <Icon name="chev" />
    </button>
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

function Decorate({ s, tryDo, onClose, onMove }) {
  return (
    <Sheet title="布置" onClose={onClose}>
      <button type="button" className="btn block" style={{ marginBottom: 12 }} onClick={onMove}>移動家具位置</button>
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
              <img src={img(decoImg(k))} alt="" /><span>{decoName(k)} · {s.decos[k].placed ? '擺著' : '收著'}</span>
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

/** 接瓜子：25 秒，左右拖倉鼠接住掉下來的瓜子 */
function CatchGame({ onEnd }) {
  const ref = useRef(null);
  const st = useRef({ hx: 50, seeds: [], caught: 0, t0: 0, last: 0, spawn: 0, flip: false });
  const [, force] = useState(0);
  const [phase, setPhase] = useState('ready');
  const LEN = 25000;
  useEffect(() => {
    if (phase !== 'play') return undefined;
    let raf;
    const s = st.current;
    s.t0 = performance.now(); s.last = s.t0; s.spawn = 0;
    const loop = (t) => {
      const dt = Math.min(50, t - s.last); s.last = t;
      const el = t - s.t0;
      s.spawn -= dt;
      if (s.spawn <= 0 && el < LEN - 1200) {
        s.seeds.push({ id: Math.random(), x: rand(8, 92), y: -5, v: rand(0.022, 0.034) + el / LEN * 0.02 });
        s.spawn = rand(380, 650) - el / LEN * 180;
      }
      for (const sd of s.seeds) sd.y += sd.v * dt;
      const keep = [];
      for (const sd of s.seeds) {
        if (sd.y > 80 && sd.y < 92 && Math.abs(sd.x - s.hx) < 10) s.caught += 1;
        else if (sd.y < 105) keep.push(sd);
      }
      s.seeds = keep;
      force((n) => n + 1);
      if (el >= LEN) { setPhase('done'); return; }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase]);
  const move = (e) => {
    if (phase !== 'play' || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    const x = Math.max(8, Math.min(92, ((e.clientX - r.left) / r.width) * 100));
    st.current.flip = x > st.current.hx;
    st.current.hx = x;
  };
  const s = st.current;
  const left = phase === 'play' ? Math.max(0, Math.ceil((LEN - (performance.now() - s.t0)) / 1000)) : 25;
  return (
    <div ref={ref} className="ham-game" onPointerMove={move} onPointerDown={move}>
      <div className="ham-game-hud"><span>🌻 {s.caught}</span><span>⏱ {left}</span></div>
      {s.seeds.map((sd) => <img key={sd.id} className="ham-fall" src={img('food_seed')} alt="" style={{ left: `${sd.x}%`, top: `${sd.y}%` }} />)}
      <img className="ham-catcher" src={img(phase === 'play' ? (Math.floor(performance.now() / 300) % 2 ? 'hamster_walk_2' : 'hamster_walk_1') : 'hamster_walk_1')} alt=""
        style={{ left: `${s.hx}%`, transform: `translate(-50%, -100%)${s.flip ? ' scaleX(-1)' : ''}` }} />
      {phase === 'ready' && <div className="ham-game-msg"><p>左右拖倉鼠，接住掉下來的瓜子</p><button className="btn primary" onClick={() => setPhase('play')}>開始</button></div>}
      {phase === 'done' && <div className="ham-game-msg"><p>接到 {s.caught} 顆！</p><button className="btn primary" onClick={() => onEnd(s.caught)}>收下</button></div>}
    </div>
  );
}
