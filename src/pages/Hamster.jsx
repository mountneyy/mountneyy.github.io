// 養倉鼠
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLedger } from '../store.jsx';
import { Icon, Page, Sheet as BaseSheet, back, go, useUI as useBaseUI } from '../ui/kit.jsx';
import {
  drawPool, FESTIVALS, festivalOf, FEST_PRICE, FEST_SETS, festSet, buyFestPiece, sharesArt, TIERS, MEMO, MYTH_SETS, LEGEND_SETS, EPIC_SETS, RATES, HATS, wearHat, FUR_PAIRS, DECOS, DRAW_COST, FOODS, FURNITURE, PET_DAILY, PITY, RARES, SIGNIN_REWARDS, badgeList, buyFood, buyFurniture, buyLimited, bump, claim,
  applyGift, autoCollect, claimBadge, claimExtra, dayOf, draw, ensure, extraTasks, feed, fullNow, initHamster, limitedOfWeek, moodOf, pet, place, recordDays,
  signIn, signinState, tasksOf, todayTxns, toggleDeco, foundHamster, hideSpotsOf,
  THEMES, THEME_PRICE, themedName, isThemeLamp, isLegendSet, MYTH_PAIRS, choosePair, BIG, isBig, bigHow, grantBig, toggleBig, chooseBig, ownEntries, GEM, GEM_SET, setName, setCount, setDone, focusSet, tierCounts, WANT, wantOf, setWant, layerStep, stamp, seenRev, fromElsewhere, sceneOpen, MYTH_SCENES, mythLeft, chooseScene, placeTheme, fullTheme, setSkin, placeSandbath,
  FOOD_KIND, boredOf, craveOf, BORED_HALF, BORED_REFUSE, CRAVE_SEEDS,
  needsOf, dropsNow, dropIds, poopIds, dropSpot, pickDrop, cleanPoop, refill,
  eatStash, takeStash, runTick, addKm, finishGame, GAMES, GAME_SEEDS_DAILY, gameSeedsLeft, favCheck, questList, claimQuest, SCENES, setScene, newScenes, tellScenes, decoInfo, jarImg, FESTIVAL_ITEMS, buyFestival, farmState, plantSeeds, harvest, note, daysTogether, diaryLine, FARM_COST, FARM_GAIN,
  setFur, LEVEL_TEXT, bringBack, MYTH_PITY, placePrize, toggleLamp, furLeft, chooseFur, BADGE_GROUPS, badgeSeries, claimAllBadges, bestText, KM_PER_TAP, bowlCap, bowlHours, eatBowl, fillBowl, putBowl, runBowl, takeBowl,
} from '../lib/hamster.js';
import { HAM_NAMES, hamImg } from '../ui/hamImg.js';
import { RIDE, Ride, rideImgs, ridePhoto } from '../ui/Ride.jsx';
import { Hat, drawHat, hatParts } from '../ui/Hat.jsx';
import { LiveScene } from '../ui/LiveScene.jsx';
import { useGoals } from './Goals.jsx';
import { FURS, furFile, furTick, furUrl, isReady, subscribeFur, warmFur } from '../lib/fur.js';

/** 新圖到了就把檔名加進來（抽獎的稀有款要有圖才會出現在獎池） */
const ART = new Set(Object.keys(RARES));
/** 裝飾的圖：瓜子罐看瓜子多少；節日、稀有的檔名就是 key */
// ---------- 倉鼠頁共用的外觀：視窗、通知、獎勵 ----------
/** 視窗：奶油底、咖啡框，右上角一個叉 */
const Sheet = (p) => <BaseSheet {...p} className="ham-sheet" closeX={p.onSave ? undefined : <img src={rawImg('icon_close')} alt="" />} />;
/** 獎勵：小圖＋數字（plus：前面加 +） */
function Gain({ g, plus }) {
  return ['seeds', 'stars', 'tickets'].filter((k) => g?.[k] > 0).map((k) => (
    <span key={k} className="ham-gain"><img src={rawImg({ seeds: 'icon_coin', stars: 'icon_star', tickets: 'capsule_gold' }[k])} alt={{ seeds: '瓜子', stars: '星星', tickets: '抽獎券' }[k]} />{plus ? '+' : ''}{g[k]}</span>
  ));
}
/** 通知：toast('標題', { icon: 圖名, sub: 小字, gain: { seeds, stars, tickets } }) */
function useHam() {
  const ui = useBaseUI();
  const { toast: base } = ui;
  const toast = useCallback((title, { icon, sub, gain } = {}) => base(
    <>{icon && <i className="pic"><img src={/^(\.|blob)/.test(icon) ? icon : img(icon)} alt="" /></i>}<span className="tx"><b>{title}</b>{sub && <small>{sub}</small>}</span>{gain && <span className="gs"><Gain g={gain} plus /></span>}</>,
    { look: 'ham' },
  ), [base]);
  return { ...ui, toast };
}
const diffGain = (a, b) => ({ seeds: b.seeds - a.seeds, stars: b.stars - a.stars, tickets: (b.tickets ?? 0) - (a.tickets ?? 0) });

const decoImg = (k, seeds = 0, skins = {}) => (k === 'jar' ? jarImg(seeds) : k === 'sandbath' && skins.sandbath ? `sandbath_${skins.sandbath}` : DECOS[k]?.img ?? (FESTIVAL_ITEMS[k] || RARES[k] || isThemeLamp(k) || isBig(k) ? k : `deco_${k}`));
const decoName = (k) => decoInfo(k).name;
const LIMITED_ICON = { bag_worm: 'food_mealworm', bag_corn: 'food_corn', bag_mix: 'food_apple', ticket2: 'capsule_gold', card: 'icon_signin', bag_fruit: 'food_strawberry' };
const GAME_ICON = { catch: 'food_seed', memory: 'icon_album', sprint: 'wheel_1', peek: 'hamster_peek', stuff: 'hamster_cheeks' };
const isWall = (k) => !!(DECOS[k]?.wall || FESTIVAL_ITEMS[k]?.wall);
const slotImg = (slot, tier) => (tier === 'r' ? `rare_${slot}` : `${slot}_${tier}`);
// 疊在家具上的動作圖層（跑輪、鑽隧道、滾沙）：跟家具同一個框，播 1-2-3-2
const OV_MS = { rest: [480, 370, 820, 340], wheel: [125, 120, 125, 120], hide: [380, 250, 680, 250], peek: [460, 300, 580, 300], sandbath: [310, 260, 300, 240] };
const OV_ORDER = [1, 2, 3, 2];
// 傳說、神話、節日套的版型跟草莓牛奶一樣，倉鼠的動作圖層直接共用（毛色也就不用多做）；位置有差的在這裡調：[左移, 上移, 縮放]（佔圖框的比例）
const OV_FIT = { wheel_galaxy: [0.012, 0, 0.86], tunnel_galaxy: [-0.045, 0.155, 0.95], tunnel_cake: [0.005, 0.035, 1], tunnel_forest: [0, 0.06, 1], tunnel_cloud: [-0.01, 0.045, 1], tunnel_shell: [0, 0.015, 1], sandbath_galaxy: [0, 0.17, 1], bed_galaxy: [0, 0.035, 1], bed_cloud: [0, -0.01, 1],
  tunnel_xmas: [-0.017, 0.093, 0.9], tunnel_cny: [-0.017, 0.087, 0.9], tunnel_mooncake: [-0.008, 0.109, 0.86], tunnel_halloween: [-0.034, 0.11, 0.9], sandbath_xmas: [0, -0.02, 1], sandbath_mooncake: [0, -0.015, 1], sandbath_halloween: [0, -0.012, 1] };
/** 動作圖層：base 是家具圖名。回傳 { src, fit, mask }，mask 是洞口遮罩（隧道只露出洞口那塊） */
const ovLayer = (base, act, n) => {
  const [piece, th] = base.split('_');
  if (!sharesArt(th)) return { src: img(`ov_${base}_${act}_${n}`), name: `ov_${base}_${act}_${n}`, hatMask: act === 'hide' || act === 'peek' ? img(`door_${base}`) : null, fit: [0, 0, 1], mask: null };
  return { src: img(`ov_${piece}_berry_${act}_${n}`), name: `ov_${piece}_berry_${act}_${n}`, fit: OV_FIT[base] ?? [0, 0, 1], mask: piece === 'tunnel' ? img(`door_${base}`) : null };
};
const maskCss = (m) => (m ? { WebkitMaskImage: `url(${m})`, maskImage: `url(${m})`, WebkitMaskSize: '100% 100%', maskSize: '100% 100%' } : null);
// 沙面比別的砂盆低的（便便、尿尿的位置跟著往下）
const SAND_LOW = { galaxy: 0.19 };
/** 場景的底圖；會動的場景上面再疊 LiveScene（關掉動態效果的人只看底圖） */
const bgCss = (sc) => `url(${img(sc.day)})`;
// 小屋門洞在圖裡的位置（x0, y0, x1, y1，0–1）；door_<小屋>.webp 是門洞形狀的遮罩，倉鼠趴在裡面只露出門洞那塊
const DOORS = {'house_xmas': [0.322, 0.57, 0.674, 0.904], 'house_cny': [0.305, 0.617, 0.68, 0.955], 'house_mooncake': [0.299, 0.623, 0.688, 0.959], 'house_halloween': [0.312, 0.631, 0.678, 0.959], 'house_galaxy': [0.275, 0.5, 0.699, 0.854], 'house_cake': [0.311, 0.639, 0.67, 0.936], 'house_shell': [0.318, 0.596, 0.674, 0.906], 'house_sakura': [0.316, 0.545, 0.66, 0.922], 'house_forest': [0.355, 0.613, 0.664, 0.91], 'house_cloud': [0.334, 0.561, 0.658, 0.848], 'house_1': [0.24, 0.521, 0.669, 0.857], 'house_2': [0.258, 0.568, 0.628, 0.885], 'house_3': [0.229, 0.539, 0.589, 0.88], 'rare_house': [0.289, 0.599, 0.599, 0.919], 'house_berry': [0.268, 0.568, 0.669, 0.919], 'house_moon': [0.268, 0.568, 0.648, 0.914], 'house_acorn': [0.268, 0.578, 0.659, 0.922]};
/** 吃東西：每種食物一段逐格（f_<食物>_<格>），照順序和毫秒播一次，最後一格是吃完的待機 */
const FEED = {seed: [[1, 2, 3, 2, 3, 4], [390, 225, 315, 215, 330, 360]], apple: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], carrot: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], corn: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 375, 215, 345, 215, 350, 145, 340]], mealworm: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], strawberry: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], blueberry: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], pear: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], broccoli: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], cucumber: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], pumpkin: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]], walnut: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 375, 215, 345, 215, 350, 145, 340]], peanut: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 375, 215, 345, 215, 350, 145, 340]], oat: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], shrimp: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], egg: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 295, 215, 265, 215, 270, 145, 340]], chicken: [[1, 2, 3, 4, 5, 6, 7, 8, 9], [390, 170, 335, 215, 305, 215, 310, 145, 340]]};
const feedAnim = (key) => { const [order, ms] = FEED[key] ?? FEED.seed; return { anim: order.map((i) => `f_${FEED[key] ? key : 'seed'}_${i}`), animDurs: ms, loops: 1 }; };
/** 睡在床墊上的位置：床圖由下往上約三分之一（床圖是正方形，高度要換算房間比例） */
const bedRest = (sp, ar = 9 / 16) => ({ x: sp.x, y: sp.y - 0.36 * sp.w * ar });
// 食盆裡每份食物的位置（左、底，佔盆圖的 %）
const PILE = [[50, 47], [34, 45], [66, 45], [42, 37], [59, 37], [50, 31]];
const SQUISH = ['hamster_t_idle', 'hamster_t_low', 'hamster_t_flat', 'hamster_t_softer', 'hamster_t_melt'];
/** 捧著吃時，食物在 hold 三格裡的位置（中心 x、中心 y、寬度，佔原圖的比例） */
const HOLD_AT = [[0.53, 0.84, 0.228], [0.53, 0.792, 0.198], [0.527, 0.765, 0.17]];
// 阿山的動作：每個動作 3 格，播 1-2-3-2（a_<動作>_<格>.webp）
const ACT_MS = {
  eat: [360, 210, 360, 190], hold: [250, 160, 230, 150], cheeks: [340, 240, 650, 210], nibble: [250, 140, 220, 150], stuff: [330, 200, 490, 180],
  walk: [155, 125, 155, 125], stand: [340, 240, 630, 230], stretch: [360, 610, 460, 230], sad: [460, 320, 680, 310],
  dig: [320, 180, 320, 180], push: [300, 200, 350, 200], carry: [220, 155, 205, 155], picked_up: [370, 270, 370, 270],
  sit: [900, 420, 700, 420], play: [230, 170, 230, 170], look: [1300, 420, 900, 420], bath: [1100, 480, 900, 480],
  groom: [320, 190, 310, 180], sleep: [610, 420, 1250, 490], idle: [1330, 500, 540, 470], wash: [370, 225, 220, 180],
};
// 程式裡的姿勢名 → 動作（停著的時候是趴著）
const ACT_OF = {
  walk: 'walk', hamster_walk_1: 'idle', hamster_walk_2: 'idle', hamster_idle: 'idle', hamster_sleep: 'sleep', hamster_sad: 'sad',
  hamster_groom: 'groom', hamster_wash: 'wash', hamster_stand: 'stand', hamster_stretch: 'stretch', hamster_push: 'push', hamster_dig: 'dig',
  hamster_carry: 'carry', hamster_eat: 'eat', hamster_hold: 'hold', hamster_cheeks: 'cheeks', hamster_stuff: 'stuff', hamster_nibble: 'nibble', grabbed: 'picked_up',
};
/** 依時間走 1-2-3-2 的循環，回傳現在是第幾步（0–3） */
function useLoop(key) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const ms = OV_MS[key] ?? ACT_MS[key];
    // 睡覺不動：停在中間那格（三格大小不一樣，一直播看起來在抖）
    if (key === 'sleep' || key === 'rest') { setStep(1); return undefined; }
    setStep(0);
    if (!ms) return undefined;
    let i = 0; let t;
    const once = key === 'hide' || key === 'peek'; // 鑽進去、探出頭：播一次停在最後一格，不要一進一出
    const next = () => { if (once && i >= 2) return; t = setTimeout(() => { i = (i + 1) % ms.length; setStep(i); next(); }, ms[i]); };
    next();
    return () => clearTimeout(t);
  }, [key]);
  return step;
}
// 便便、尿尿都在砂盆的沙面上（沒擺砂盆才落在地上）
const messSpot = (s, id, ar) => { // ar：房間寬高比（滿版時隨螢幕）
  if (!s.decos?.sandbath?.placed) return dropSpot('p', id);
  const sp = spotOf(s, 'sandbath');
  // 沙面上分散的 5 個位置（圖上的比例），照編號分，不會疊在一起
  const SLOTS = [[0.32, 0.43], [0.61, 0.41], [0.415, 0.405], [0.705, 0.45], [0.51, 0.46]];
  const [fx, fy] = SLOTS[id % SLOTS.length];
  return { x: sp.x + (fx - 0.5) * sp.w, y: sp.y - (1 - fy - (SAND_LOW[s.skins?.sandbath] ?? 0)) * sp.w * ar };
};

// 瓜子不掉在砂盆上（會跟便便疊在一起）
const offSand = (s, ar) => {
  if (!s.decos?.sandbath?.placed) return undefined;
  const sp = spotOf(s, 'sandbath');
  return (id) => { const p = dropSpot('d', id); return !(Math.abs(p.x - sp.x) < sp.w / 2 + 4 && p.y > sp.y - sp.w * ar && p.y < sp.y + 5); };
};

// 網址帶這張圖的內容指紋（打包時算），圖沒換就一直用快取
const rawImg = hamImg;
// 毛色：倉鼠的圖換成那個毛色的檔案（整組下載好才一次換上）
let activeFur = null;
const img = (n) => furUrl(n, rawImg(n), activeFur);
const imgFur = (n, fur) => furFile(n, fur);
const useFur = (fur) => {
  activeFur = fur ?? null;
  useSyncExternalStore(subscribeFur, furTick, furTick);
  useEffect(() => { warmFur(fur, HAM_NAMES); }, [fur]);
};
const rand = (a, b) => a + Math.random() * (b - a);

// 大型家具：[寬, 圖裡看得到的底部]。都在房間中間前面那格，要同時擺好幾個就自己拖開
const BIG_AT = { big_flowerwheel: [40, 0.94], big_starwheel: [40, 0.94], big_carousel: [40, 0.95], big_moon_swing: [40, 0.88], big_rainbow_swing: [40, 0.87], big_piano: [38, 0.93], big_telescope: [38, 0.96], big_berry_bath: [40, 0.88], big_spring: [40, 0.94], big_aquarium: [38, 0.96], big_candy: [38, 0.96], big_castle: [44, 0.9], big_desk: [35, 0.89], big_fountain: [38, 0.94], big_globe: [33, 0.96], big_piggy: [33, 0.89], big_train: [40, 0.9], big_treasure: [40, 0.92], big_treehouse: [45, 0.91], big_pearl: [40, 0.9], big_acorn: [45, 0.9], big_amber: [45, 0.9], big_anniversary: [42, 0.91], big_hundred: [40, 0.93] };
// 家具的預設位置，對齊成三排三欄：x 是中心（22／50／78），foot 是「看得到的底部」在房間高度的幾 %（53.5／66.5／80），
// w 是圖框寬度（房間寬的 %），b 是圖裡看得到的底部在圖框的哪裡（每張圖下面留白不一樣，不算進去就會高高低低）
const SPOT = {
  rug: { x: 50, foot: 78, w: 56, b: 0.67, z: 1 },
  // 後排（靠牆）
  house: { x: 22, foot: 53.5, w: 30, b: 0.89 },
  bottle: { x: 50, foot: 53.5, w: 16, b: 0.92 },
  wheel: { x: 78, foot: 53.5, w: 30, b: 0.93 },
  lamp: { x: 8, foot: 48, w: 15, b: 0.92 },
  rare_lamp: { x: 8, foot: 48, w: 15, b: 0.92 },
  ...Object.fromEntries(Object.keys(THEMES).map((th) => [`lamp_${th}`, { x: 62, foot: 53.5, w: 14, b: 0.92 }])),
  jar: { x: 39, foot: 53.5, w: 10, b: 0.92 },
  // 中排
  tunnel: { x: 22, foot: 66.5, w: 27, b: 0.82 },
  bowl: { x: 50, foot: 66.5, w: 18, b: 0.8 },
  bed: { x: 78, foot: 66.5, w: 27, b: 0.82 },
  plant: { x: 92, foot: 62, w: 16, b: 0.92 },
  // 中排和前排之間的兩邊
  sofa: { x: 11, foot: 73, w: 18, b: 0.81 },
  swing: { x: 90, foot: 73, w: 16, b: 0.88 },
  seesaw: { x: 50, foot: 74, w: 21, b: 0.82 },
  // 前排
  bedding: { x: 22, foot: 80, w: 23, b: 0.78 },
  sandbath: { x: 78, foot: 80, w: 23, b: 0.79 },
  blocks: { x: 50, foot: 82, w: 13, b: 0.89 },
  ...Object.fromEntries(Object.entries(BIG_AT).map(([k, [w, b]]) => [k, { x: 50, foot: 87, w, b }])),
  // 牆上：左邊掛飾，右邊窗戶下面一排
  garland: { x: 25, foot: 31.5, w: 44, b: 0.68, z: 3 },
  clock: { x: 54, foot: 32.5, w: 12, b: 0.92, z: 3 },
  shelf: { x: 72, foot: 32.5, w: 23, b: 0.78, z: 3 },
  frame: { x: 90, foot: 32.5, w: 12, b: 0.92, z: 3 },
  curtain: { x: 71, foot: 24, w: 54, b: 0.87, z: 2 },
  xmas_wreath: { x: 14, foot: 31.5, w: 14, b: 0.89, z: 3 },
  xmas_stocking: { x: 36, foot: 31.5, w: 12, b: 0.92, z: 3 },
  cny_lantern: { x: 41, foot: 31.5, w: 13, b: 0.92, z: 3 },
  // 節慶（地上）
  xmas_tree: { x: 90, foot: 73, w: 22, b: 0.92 },
  cny_orange: { x: 62, foot: 84, w: 14, b: 0.86 },
  cny_envelope: { x: 38, foot: 84, w: 10, b: 0.92 },
  moon_cake: { x: 62, foot: 84, w: 13, b: 0.91 },
  moon_lantern: { x: 10, foot: 73, w: 15, b: 0.92 },
  halloween_pumpkin: { x: 10, foot: 73, w: 15, b: 0.9 },
};
/** 每張家具圖底下留白多少（圖的不透明部分到哪裡）：前後順序要照「看起來的地面」排，不然倉鼠站在床前面會被床蓋住 */
const FOOT = {'house_xmas': 0.91, 'bowl_xmas': 0.83, 'bottle_xmas': 0.96, 'wheel_xmas': 0.96, 'bed_xmas': 0.88, 'tunnel_xmas': 0.83, 'sandbath_xmas': 0.78, 'lamp_xmas': 0.96, 'house_cny': 0.96, 'bowl_cny': 0.79, 'bottle_cny': 0.96, 'wheel_cny': 0.96, 'bed_cny': 0.86, 'tunnel_cny': 0.84, 'sandbath_cny': 0.77, 'lamp_cny': 0.96, 'house_mooncake': 0.96, 'bowl_mooncake': 0.82, 'bottle_mooncake': 0.96, 'wheel_mooncake': 0.96, 'bed_mooncake': 0.89, 'tunnel_mooncake': 0.83, 'sandbath_mooncake': 0.74, 'lamp_mooncake': 0.96, 'house_halloween': 0.96, 'bowl_halloween': 0.83, 'bottle_halloween': 0.96, 'wheel_halloween': 0.96, 'bed_halloween': 0.84, 'tunnel_halloween': 0.85, 'sandbath_halloween': 0.77, 'lamp_halloween': 0.96, 'big_flowerwheel': 0.94, 'big_starwheel': 0.94, 'big_carousel': 0.95, 'big_moon_swing': 0.88, 'big_rainbow_swing': 0.87, 'big_piano': 0.93, 'big_telescope': 0.96, 'big_berry_bath': 0.88, 'big_spring': 0.94, 'big_aquarium': 0.96, 'big_candy': 0.96, 'big_castle': 0.9, 'big_desk': 0.89, 'big_fountain': 0.94, 'big_globe': 0.96, 'big_piggy': 0.89, 'big_train': 0.9, 'big_treasure': 0.92, 'big_treehouse': 0.91, 'big_pearl': 0.9, 'big_acorn': 0.9, 'big_amber': 0.9, 'big_anniversary': 0.91, 'big_hundred': 0.93, 'house_galaxy': 0.91, 'bowl_galaxy': 0.87, 'bottle_galaxy': 0.95, 'wheel_galaxy': 0.9, 'bed_galaxy': 0.92, 'tunnel_galaxy': 0.91, 'sandbath_galaxy': 0.87, 'lamp_galaxy': 0.95, 'house_cake': 0.94, 'bowl_cake': 0.82, 'bottle_cake': 0.96, 'wheel_cake': 0.95, 'bed_cake': 0.89, 'tunnel_cake': 0.83, 'sandbath_cake': 0.79, 'lamp_cake': 0.96, 'house_shell': 0.93, 'bowl_shell': 0.8, 'bottle_shell': 0.96, 'wheel_shell': 0.95, 'bed_shell': 0.88, 'tunnel_shell': 0.82, 'sandbath_shell': 0.78, 'lamp_shell': 0.96, 'house_sakura': 0.93, 'bowl_sakura': 0.81, 'bottle_sakura': 0.96, 'wheel_sakura': 0.95, 'bed_sakura': 0.85, 'tunnel_sakura': 0.81, 'sandbath_sakura': 0.8, 'lamp_sakura': 0.96, 'house_forest': 0.92, 'bowl_forest': 0.78, 'bottle_forest': 0.96, 'wheel_forest': 0.92, 'bed_forest': 0.88, 'tunnel_forest': 0.86, 'sandbath_forest': 0.79, 'lamp_forest': 0.96, 'house_cloud': 0.88, 'bowl_cloud': 0.77, 'bottle_cloud': 0.96, 'wheel_cloud': 0.95, 'bed_cloud': 0.86, 'tunnel_cloud': 0.84, 'sandbath_cloud': 0.78, 'lamp_cloud': 0.96, 'arrow_left': 0.94, 'arrow_right': 0.94, 'badge_frame': 0.94, 'bed_1': 0.89, 'bed_2': 0.87, 'bed_3': 0.85, 'bed_acorn': 0.84, 'bed_berry': 0.85, 'bed_moon': 0.84, 'bottle_1': 0.99, 'bottle_2': 0.93, 'bottle_3': 0.96, 'bottle_acorn': 0.93, 'bottle_berry': 0.93, 'bottle_moon': 0.93, 'bowl_1': 1.0, 'bowl_2': 0.86, 'bowl_3': 0.91, 'bowl_acorn': 0.81, 'bowl_berry': 0.82, 'bowl_moon': 0.82, 'cny_envelope': 0.93, 'cny_lantern': 0.93, 'cny_orange': 0.86, 'deco_lamp': 0.96, 'deco_plant': 0.92, 'deco_rug': 0.86, 'floor_bedding': 0.78, 'floor_blocks': 0.89, 'floor_sandbath': 0.79, 'floor_seesaw': 0.82, 'floor_sofa': 0.82, 'floor_swing': 0.89, 'gift_closed': 0.94, 'gift_open': 0.89, 'halloween_hat': 0.85, 'halloween_pumpkin': 0.9, 'house_1': 0.95, 'house_2': 0.95, 'house_3': 0.94, 'house_acorn': 0.93, 'house_berry': 0.93, 'house_moon': 0.92, 'jar_1': 0.92, 'jar_2': 0.92, 'jar_3': 0.92, 'lamp_acorn': 0.93, 'lamp_berry': 0.93, 'lamp_moon': 0.93, 'moon_cake': 0.92, 'moon_lantern': 0.93, 'rare_bed': 0.85, 'rare_house': 0.93, 'rare_lamp': 0.93, 'rare_tunnel': 0.86, 'rare_wheel': 0.93, 'sandbath_acorn': 0.8, 'sandbath_berry': 0.8, 'sandbath_moon': 0.81, 'tunnel_1': 0.94, 'tunnel_2': 0.83, 'tunnel_3': 0.83, 'tunnel_acorn': 0.83, 'tunnel_berry': 0.83, 'tunnel_moon': 0.83, 'ui_button': 0.61, 'ui_panel': 0.95, 'ui_tab': 0.64, 'wall_clock': 0.93, 'wall_curtain': 0.88, 'wall_frame': 0.93, 'wall_garland': 0.69, 'wall_shelf': 0.78, 'wheel_1': 0.93, 'wheel_2': 0.99, 'wheel_3': 0.97, 'wheel_acorn': 0.93, 'wheel_berry': 0.93, 'wheel_moon': 0.93, 'xmas_stocking': 0.93, 'xmas_tree': 0.93, 'xmas_wreath': 0.89};
/** 前後順序：照看起來的地面高度（×10 讓差一點點也分得出前後） */
const depth = (y) => Math.round(y * 10);
/** 前後：照地面的位置排，牆上的和地毯固定在最後面（10～30）；再加上手動調的 */
const zOfThing = (name, sp, ar) => Math.max(2, (sp.z ? sp.z * 10 : depth(sp.y - (1 - (FOOT[name] ?? 0.97)) * sp.w * ar)) + (sp.layer ?? 0));
/** 床前緣（倉鼠睡進去後蓋在牠前面的那一截），從床圖的這個高度往下 */
const BED_RIM = { bed_1: 0.53, bed_2: 0.55, bed_3: 0.56, rare_bed: 0.57 };
const AREA = { x0: 9, x1: 91, y0: 52, y1: 84 }; // 倉鼠能走的地板
const DEFAULT_SPOT = { x: 50, foot: 73, w: 26, b: 0.85 };
const AR0 = 0.53; // 房間寬高比：全螢幕約 0.46、Safari 裡約 0.61，取中間（差不到 0.5%）
/** 每樣東西擺在哪：使用者拖過就照他的，不然用預設的格子。y 是圖框底部 */
const spotOf = (s, k) => {
  const { foot, b, ...d } = SPOT[k] ?? SPOT[k.replace('rare_', '')] ?? DEFAULT_SPOT;
  if (k === 'bottle' && !s.placed?.wheel) d.x = 78; // 還沒有跑輪：水瓶擺右邊，不要整排空著半邊
  const w = d.w * (s.size?.[k] ?? 1); // 布置時可以調大小（0.6～1.6 倍）
  return { ...d, w, y: foot + (1 - b) * w * AR0, ...(s.pos?.[k] ?? {}), layer: s.layer?.[k] ?? 0 };
};

/** 倉鼠在房間裡走來走去 */
// 散步：16 格一輪、每格 30ms，位置跟著換格一步一步走（一輪走畫布寬的 2/7）
const GAIT_MS = 30;
const GAIT_STEP = (25 * (360 / 384) * (2 / 7)) / 16; // 每格走幾 %（房間寬）；倉鼠畫布是房間寬 25%，圖佔畫布 360/384
const TURN = [['hamster_turn', 130, 'old'], ['hamster_front', 360, null], ['hamster_turn', 130, 'new']]; // 側面→正面→另一邊側面
/** 走到一半在哪、該放第幾格 */
function gaitAt(w, t = Date.now()) {
  const i = Math.max(0, Math.min(w.n, Math.floor((t - w.t0) / GAIT_MS)));
  const f = i / w.n;
  return { x: w.x0 + (w.x1 - w.x0) * f, y: w.y0 + (w.y1 - w.y0) * f, frame: (i % 16) + 1 };
}

function useHamsterAI(state, mood, onRun, arRef, onFind) {
  const trait = state.trait;
  const sp = (k) => spotOf(state, k);
  const [h, setH] = useState({ x: 50, y: 78, sprite: 'hamster_idle', flip: false, dur: 0 });
  const hNow = useRef(h); hNow.current = h;
  const stateRef = useRef(state); stateRef.current = state;
  const pos = useRef({ x: 50, y: 78 });
  const posRef = () => pos.current;
  const walkT = useRef(null);
  const doneT = useRef(null);
  const busy = useRef(0);
  const slept = useRef(false);
  const sleepSpot = useRef(null); // 這次睡在哪（'house' 小屋門口／'bed' 床），醒來前不換
  const ridden = (p) => (hNow.current.ride && p.ride === undefined ? { ride: null, ...(p.hidden == null ? { hidden: false } : {}) } : {}); // 做別的事就從大型家具下來
  const set = (p) => { if (p.x != null) pos.current = { x: p.x, y: p.y ?? pos.current.y }; setH((o) => ({ ...o, ...p })); };
  const walking = useRef(null); // 正在走的那一段（被打斷時用來算停在哪）
  const turnT = useRef([]);
  const flipNow = useRef(false);
  const stopWalk = () => {
    clearInterval(walkT.current); clearTimeout(doneT.current); turnT.current.forEach(clearTimeout); turnT.current = []; walkT.current = null;
    if (walking.current) { const g = gaitAt(walking.current); walking.current = null; set({ x: g.x, y: g.y, walk: null }); }
  };
  /** 走過去；carry：嘴裡叼木屑走（同一張圖，慢一點） */
  const walkTo = useCallback((x, y, then, { carry = false } = {}) => {
    stopWalk();
    const o = pos.current;
    walkT.current = setInterval(() => {}, 1000); // 走路中的記號
    if (carry) { // 叼木屑：原本的三格，平順移動
      const dur = Math.max(400, Math.hypot(x - o.x, (y - o.y) * 0.6) * 110);
      doneT.current = setTimeout(() => { stopWalk(); then?.(); }, dur);
      flipNow.current = x > o.x;
      set({ ...ridden({}), x, y, dur, flip: x > o.x, sprite: 'hamster_carry', walk: null });
      return;
    }
    const ar = arRef?.current || 9 / 16;
    const flip = Math.abs(x - o.x) < 2 ? flipNow.current : x > o.x;
    const n = Math.max(1, Math.round(Math.hypot(x - o.x, (y - o.y) / ar) / GAIT_STEP));
    // 要換方向：先側面停一下、轉正面、再轉到另一邊
    let t = 0;
    if (flip !== flipNow.current) {
      const was = flipNow.current;
      for (const [sprite, ms, side] of TURN) {
        turnT.current.push(setTimeout(() => set({ sprite, dur: 0, anim: null, inBed: false, flip: side === 'old' ? was : side === 'new' ? flip : false }), t));
        t += ms;
      }
    }
    flipNow.current = flip;
    turnT.current.push(setTimeout(() => {
      const w = { x0: o.x, y0: o.y, x1: x, y1: y, n, t0: Date.now() };
      walking.current = w;
      set({ ...ridden({}), walk: w, sprite: 'walk', dur: 0, flip, anim: null, inBed: false });
      doneT.current = setTimeout(() => {
        walking.current = null; clearInterval(walkT.current); walkT.current = null;
        set({ x, y, walk: null, sprite: 'hamster_walk_1' });
        then?.();
      }, n * GAIT_MS);
    }, t));
  }, []);
  const act = useCallback((sprite, ms, extra = {}) => {
    busy.current = Date.now() + ms;
    if (extra.flip != null) flipNow.current = extra.flip;
    // 沒指定逐格動畫就清掉上一段（吃東西、被摸的動畫不會黏著）；起來做別的事就離開床
    // 在床上被摸、醒來也還在床上（前後順序維持在床前面）；走開或被抓起來才離開床
    const moved = extra.x != null && (Math.abs(extra.x - pos.current.x) > 1.5 || Math.abs((extra.y ?? pos.current.y) - pos.current.y) > 1.5); // 換了地方（躲貓貓、丟到別處）
    set({ ...ridden(extra), sprite, dur: 0, anim: null, animDurs: null, ...(moved && extra.inBed == null ? { inBed: false } : {}), ...extra, ...(extra.anim && !extra.animDurs ? { animDurs: null } : {}) });
  }, []);

  /** 走過去玩大型家具，玩完自己下來 */
  const rideT = useRef(null);
  const ride = useCallback((k) => {
    const at = spotOf(stateRef.current, k); const y = Math.min(AREA.y1, at.y); const x = Math.max(AREA.x0, Math.min(AREA.x1, at.x));
    clearTimeout(rideT.current);
    walkTo(x, y, () => {
      const ms = RIDE[k.slice(4)].ms;
      act('hamster_idle', ms, { x, y, hidden: true, ride: k, inHouse: false, inTunnel: null, inSand: false, onWheel: false, flip: false });
      rideT.current = setTimeout(() => { if (hNow.current.ride === k) act('hamster_walk_1', 3000, { ride: null, hidden: false, x: Math.min(AREA.x1, x + 14), y }); }, ms);
    });
  }, [walkTo, act]);

  useEffect(() => {
    if (mood === 'sleep') {
      // 沒人理就睡：大多鑽進小屋、從門口探出頭趴著睡，偶爾睡床；剛打開頁面時直接在那裡睡
      if (!sleepSpot.current) sleepSpot.current = state.placed.house && (!state.placed.bed || Math.random() < 0.8) ? 'house' : state.placed.bed ? 'bed' : 'floor';
      const where = sleepSpot.current === 'house' && !state.placed.house ? (state.placed.bed ? 'bed' : 'floor') : sleepSpot.current;
      const spot = where === 'bed' ? sp('bed') : sp('house');
      const there = { x: spot.x, y: Math.min(AREA.y1 + 3, spot.y + (where === 'house' ? 1 : 2)) }; // 走到床前／門口
      const onBed = where === 'bed' ? bedRest(spot, arRef?.current) : there; // 再爬上床墊
      const sleep = () => set({ ...onBed, inBed: where === 'bed', sprite: 'hamster_sleep', dur: 0, flip: false, inTunnel: null, ride: null, inHouse: where === 'house', inSand: false, hidden: where === 'house', onWheel: false, anim: null });
      // 剛打開頁面、或已經睡著只是家具被移動：直接換到新位置，不要爬起來走過去再睡（移動家具時會一直抽）
      if (!slept.current || hNow.current.sprite === 'hamster_sleep') { slept.current = true; stopWalk(); sleep(); return undefined; }
      const t = setTimeout(() => { busy.current = 0; walkTo(there.x, there.y, sleep); }, Math.max(0, busy.current - Date.now()));
      return () => clearTimeout(t);
    }
    slept.current = true;
    // 從小屋裡醒來：先爬出來
    if (sleepSpot.current) {
      if (hNow.current?.inHouse && state.placed.house) { const hs0 = sp('house'); set({ hidden: false, inHouse: false, x: hs0.x, y: Math.min(AREA.y1, hs0.y + 3), sprite: 'hamster_walk_1', dur: 0 }); }
      sleepSpot.current = null;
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
      const tun = state.placed.tunnel && mood !== 'sad' ? sp('tunnel') : null;
      const bd = state.decos?.bedding?.placed ? sp('bedding') : null;
      const sb = state.decos?.sandbath?.placed && mood !== 'sad' ? sp('sandbath') : null;
      const hs = state.placed.house ? sp('house') : null;
      const bigs = mood === 'sad' ? [] : Object.keys(state.decos ?? {}).filter((k) => isBig(k) && state.decos[k].placed);
      const plan = mood === 'sad'
        ? [[55, () => act('hamster_sad', rand(4000, 7000))], [30, () => walkTo(near(p.x, 10, AREA.x0, AREA.x1), near(p.y, 5, AREA.y0, AREA.y1), back)], [15, () => act('hamster_wash', 4000)]]
        : [
          [55, () => walkTo(near(p.x, 20, AREA.x0, AREA.x1), near(p.y, 9, AREA.y0, AREA.y1), back)],
          [12, () => walkTo(rand(AREA.x0, AREA.x1), rand(AREA.y0, AREA.y1), back)],
          [7, () => act('hamster_wash', rand(3500, 5000))],
          [trait === '好奇' ? 12 : 5, () => act('hamster_stand', 3000)],
          [4, () => act('hamster_idle', 4000)],
          // 走到小屋門口鑽進去，身體在屋裡、從門口探出頭趴著發呆
          [hs ? 8 : 0, () => walkTo(hs.x, Math.min(AREA.y1, hs.y + 1), () => {
            const t = rand(8000, 14000);
            act('hamster_idle', t, { hidden: true, inHouse: true });
            setTimeout(() => act(rest, 3000, { hidden: false, inHouse: false, x: hs.x, y: Math.min(AREA.y1, hs.y + 3) }), t);
          })],
          [bigs.length ? 22 : 0, () => ride(bigs[Math.floor(Math.random() * bigs.length)])],
          [bd ? 12 : 0, () => walkTo(bd.x + rand(-7, 7), Math.min(AREA.y1, bd.y - 1), () => act(Math.random() < 0.5 ? 'hamster_push' : 'hamster_dig', rand(3500, 5000)))],
          [bd ? 5 : 0, () => walkTo(bd.x, Math.min(AREA.y1, bd.y - 1), () => walkTo(rand(AREA.x0, AREA.x1), rand(AREA.y0, AREA.y1), () => act('hamster_push', 2500), { carry: true }))],
          [sb ? 5 : 0, () => walkTo(sb.x, Math.min(AREA.y1, sb.y - 1), () => { act('hamster_idle', 5000, { x: sb.x, y: sb.y - 1, hidden: true, inSand: true }); setTimeout(() => act('hamster_wash', 3000, { hidden: false, inSand: false, x: Math.min(AREA.x1, sb.x + 10), y: Math.min(AREA.y1, sb.y) }), 5000); })],
          [w ? (trait === '愛跑' ? 22 : 10) : 0, () => walkTo(w.x - 4, w.y + 4, () => { act('hamster_walk_1', 8000, { onWheel: true }); onRun?.(0.03); setTimeout(() => { if (hNow.current.onWheel) { act(rest, 3000, { onWheel: false, x: w.x - 4, y: w.y + 6 }); onFind?.('wheel'); } }, 8000); })],
          [tun ? (trait === '膽小' ? 10 : 5) : 0, () => walkTo(tun.x + 4, tun.y - 1, () => {
            act('hamster_idle', 6200, { inTunnel: 'hamster_hide', hidden: true });
            setTimeout(() => set({ inTunnel: 'hamster_peek' }), 3800);
            setTimeout(() => { const inside = !!hNow.current.inTunnel; act(rest, 3000, { inTunnel: null, inHouse: false, hidden: false, x: tun.x + 12, y: Math.min(AREA.y1, tun.y + 3) }); if (inside) onFind?.('tunnel'); }, 6200);
          })],
        ];
      const total = plan.reduce((a, [wt]) => a + wt, 0);
      let x = r * total;
      (plan.find(([wt]) => (x -= wt) < 0) ?? plan[plan.length - 1])[1]();
      setTimeout(tick, 1000);
    };
    if (Date.now() >= busy.current) set({ sprite: mood === 'sad' ? 'hamster_sad' : 'hamster_walk_1', onWheel: false });
    const t = setTimeout(tick, 1200);
    return () => { alive = false; clearTimeout(t); stopWalk(); };
  }, [mood, state.placed.wheel, state.placed.bed, Object.keys(state.decos ?? {}).filter((k) => isBig(k) && state.decos[k].placed).join(), JSON.stringify(state.pos), walkTo, act]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 指定等一下睡哪裡（抱到床上就睡床，不要再抽一次小屋） */
  const napAt = useCallback((where) => { sleepSpot.current = where; }, []);
  return { h, walkTo, act, set, ride, stop: stopWalk, napAt };
}

// 秒開時畫面先用上次存在手機的資料，那份可能是舊的；拿舊的存檔寫回去會把之後買的東西蓋掉，
// 所以要等這次從伺服器讀到最新的才打開房間
export default function Hamster() {
  const { status, data } = useLedger();
  // 手機裡有上次的存檔就先把房間畫出來（只能看、不能動），讀到最新的再換成真的
  if (status.synced || data.settings.hamster) return <HamsterRoom key={status.synced ? 'live' : 'snap'} live={!!status.synced} />;
  return (
    <div className="ham-full ham-wait">
      <button type="button" className="ham-pill ham-back" aria-label="返回" onClick={() => back('more')}><Icon name="back" /></button>
      <p className="center muted">{status.offline ? '沒有網路，倉鼠要連上線才能玩' : status.error ? `讀取失敗：${status.error}` : '倉鼠同步中…'}</p>
    </div>
  );
}

function HamsterRoom({ live = true }) {
  const { data, actions, backend, status } = useLedger();
  const { toast, confirm } = useHam();
  const [s, setS] = useState(() => { seenRev(data.settings.hamster); return ensure(data.settings.hamster ?? initHamster()); });
  useFur(s.fur);
  const [now, setNow] = useState(Date.now());
  const [sheet, setSheet] = useState(null);
  const [bowlFood, setBowlFood] = useState(null);
  const [moving, setMoving] = useState(false);
  const [game, setGame] = useState(null); // 躲貓貓
  const [game2, setGame2] = useState(null); // 小遊戲 id
  const [holding, setHolding] = useState(null); // 拿著食物
  useEffect(() => { if (holding?.key) for (const f of feedAnim(holding.key).anim) { const im = new Image(); im.src = img(f); } }, [holding?.key]); // 拿起食物就先載好吃的動畫
  const holdDrag = useRef(false);
  const roomRef = useRef(null);
  // 滿版：房間跟著螢幕比例，高度換算要用實際寬高比
  const [ar, setAr] = useState(9 / 16);
  const arRef = useRef(9 / 16);
  useEffect(() => {
    const el = roomRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.height > 0) { arRef.current = r.width / r.height; setAr(r.width / r.height); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const saveT = useRef(null);
  const latest = useRef(s);

  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60e3); return () => clearInterval(t); }, []);
  const stale = useRef(false); // 剛切回來、還沒讀到最新的：先不要存，不然會把別台裝置玩的蓋掉
  const send = () => {
    clearTimeout(saveT.current); saveT.current = null;
    latest.current = stamp(latest.current);
    return actions.updateSettings({ hamster: latest.current });
  };
  const later = (ms) => { clearTimeout(saveT.current); saveT.current = setTimeout(() => { stale.current = false; send().catch((e) => toast(`倉鼠存檔失敗：${e.message}`)); }, ms); };
  const save = (next) => {
    latest.current = next; setS(next);
    if (live) later(stale.current ? 8000 : 800); // 快照畫面不存；等太久（沒網路）就照存
  };
  useEffect(() => () => { if (saveT.current) send().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 別台裝置存的比較新：換成那一份
  useEffect(() => {
    if (!live || !fromElsewhere(data.settings.hamster)) return;
    clearTimeout(saveT.current); saveT.current = null; stale.current = false;
    seenRev(data.settings.hamster);
    latest.current = ensure(data.settings.hamster); setS(latest.current);
  }, [data.settings.hamster]); // eslint-disable-line react-hooks/exhaustive-deps
  const readAt = useRef(0); readAt.current = status.at ?? 0;
  useEffect(() => { if (stale.current) { stale.current = false; if (saveT.current) later(800); } }, [status.at]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const on = () => {
      if (document.visibilityState === 'hidden') { if (saveT.current && !stale.current) send().catch(() => {}); } // 要關掉了：還沒存的馬上存
      else if (backend.kind === 'supabase' && Date.now() - readAt.current > 115e3) stale.current = true; // 超過 2 分鐘，store 會整份重讀
    };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (live && !data.settings.hamster?.fav) save(s); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live) return undefined;
    const t = setTimeout(() => takeGifts(backend, async (apply) => {
      const [n, got] = apply(latest.current);
      latest.current = n; setS(n);
      await send();
      toast('收到禮物', { icon: 'gift_open', sub: got.join('、') });
    }), 800);
    return () => clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const today = dayOf(now);
  const days = useMemo(() => recordDays(data.transactions), [data.transactions]);
  const txnsToday = useMemo(() => todayTxns(data.transactions, today), [data.transactions, today]);
  const tasks = tasksOf(s, days, today, txnsToday.length);
  const recordedToday = days.has(today);
  // 記帳的獎勵自動入帳（不用按領取，忘記也不會不見）
  useEffect(() => {
    const r = dailyAuto(latest.current, days, data.transactions, today, data.pending.length);
    if (r.note) { save(r.s); toast(r.note.text, r.note); }
  }, [days, data.transactions.length, data.pending.length, today]); // eslint-disable-line react-hooks/exhaustive-deps
  // 收齊一套、記帳滿幾天……就送大型家具
  const goalsDone = useGoals().filter((g) => g.p.done).length;
  const entriesAll = useMemo(() => ownEntries(data.transactions), [data.transactions]);
  useEffect(() => {
    if (!live) return;
    const g = grantBig(latest.current, { days: days.size, entries: entriesAll, goals: goalsDone, together: daysTogether(latest.current, today) });
    if (!g.got.length) return;
    save(g.s);
    const t = setTimeout(() => toast(g.got.length > 1 ? `收到 ${g.got.length} 件大型家具` : `收到${BIG[g.got[0]].name}`, { icon: `big_${g.got[0]}`, sub: '在布置的「大型」裡' }), 2600);
    return () => clearTimeout(t); // eslint-disable-line consistent-return
  }, [s.themed, s.rares, s.decos.rare_lamp, days.size, entriesAll, goalsDone, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const extras = extraTasks(s, txnsToday, today, data.pending.length);
  const badges = badgeList(s, days);
  // 剛達成的成就跳一下提醒（進來時就已經達成的不跳，看成就上的紅點）
  const doneIds = badges.filter((b) => b.done).map((b) => b.id).join();
  const seenDone = useRef(null);
  useEffect(() => {
    const ids = new Set(doneIds.split(','));
    const fresh = seenDone.current ? badges.filter((b) => b.done && !b.claimed && !seenDone.current.has(b.id)) : [];
    seenDone.current = ids;
    if (fresh.length) setTimeout(() => toast(fresh.map((b) => b.title).join('、'), { icon: 'icon_trophy', sub: '成就達成，可以領獎了' }), 1900);
  }, [doneIds]); // eslint-disable-line react-hooks/exhaustive-deps
  // 新場景：手邊沒在做別的事才跳出來（抽獎、小遊戲、擺家具時等做完）
  const [found, setFound] = useState([]);
  const fresh = newScenes(s).join(); const idle = s.intro && !sheet && !game && !game2 && !holding && !moving && !found.length;
  useEffect(() => {
    if (!live || !fresh || !idle) return undefined;
    const t = setTimeout(() => { const n = newScenes(latest.current).filter((k) => k !== latest.current.scene); save(tellScenes(latest.current)); setFound(n); }, 900);
    return () => clearTimeout(t);
  }, [fresh, idle]); // eslint-disable-line react-hooks/exhaustive-deps
  const sign = signinState(s, today);
  const dots = {
    games: farmState(s, now).ready, // 只有種的瓜子可以收成才亮；遊戲本身隨時能玩，不提醒
    limited: false,
    quests: questList(s).some((q) => q.done && !q.claimed),
    tasks: questList(s).some((q) => q.done && !q.claimed),
    signin: false,
    badges: badges.some((b) => b.done && !b.claimed),
    decorate: s.fresh.some((k) => !k.startsWith('hat_')), profile: s.fresh.some((k) => k.startsWith('hat_')),
    gacha: s.furPicks > 0, scene: s.sceneFresh.length > 0,
  };
  const full = fullNow(s, now);
  // 沒人理牠就睡；摸、抓、餵、玩會把牠吵醒，醒著 2.5 分鐘沒人理又睡回去
  const [awakeUntil, setAwakeUntil] = useState(0);
  const [, rerender] = useState(0);
  useEffect(() => { const ms = awakeUntil - Date.now(); if (ms <= 0) return undefined; const t = setTimeout(() => rerender((x) => x + 1), ms + 50); return () => clearTimeout(t); }, [awakeUntil]);
  const asleep = Date.now() > awakeUntil;
  const wake = () => {
    if (asleep) setTimeout(() => bring('bed'), 4200); // 睡飽了：等被摸、起來的動作做完再送
    setAwakeUntil(Date.now() + 150000);
  };
  /** 升級過的床、跑輪、隧道：一天一次帶東西回來 */
  const bring = (slot) => {
    if (!live) return;
    const b = bringBack(latest.current, slot, dayOf(Date.now()));
    if (!b.got) return;
    save(b.s);
    const now0 = latestH.current;
    if (!now0.grabbed && !now0.hidden && !game && !game2) act('hamster_carry', 2400);
    toast({ bed: '睡飽了，給你一份小禮物', wheel: '跑完步撿到的', tunnel: `在隧道裡找到${b.got.food ? FOODS[b.got.food].name : '東西'}` }[slot],
      b.got.food ? { icon: `food_${b.got.food}`, sub: '放進背包了' } : { icon: 'hamster_carry', gain: b.got });
  };
  const mood = asleep ? 'sleep' : moodOf(s, now);
  const hour = new Date(now).getHours();
  const dark = hour >= 19 || hour < 6; // 只影響背景
  const night = false;
  const { h, walkTo, act, set, ride, stop, napAt } = useHamsterAI(s, mood, (km) => save(note(addKm(latest.current, km), dayOf(Date.now()), { km })), arRef, (slot) => bring(slot));
  const meRef = useRef(null);
  const petT = useRef([]);
  const petHist = useRef([]);
  const [picked, setPicked] = useState(null); // 布置模式：剛點到的那件，可以調大小
  const [sideOpen, setSideOpen] = useState(false);
  const latestH = useRef(h);
  latestH.current = h;
  // 多格動畫（被摸、被抓）：h.anim 是圖片清單
  const [animFrame, setAnimFrame] = useState(0);
  useEffect(() => {
    if (!h.anim) return undefined;
    setAnimFrame(0);
    if (h.animDurs) { // 每格不同毫秒（吃東西）
      let i = 0; let t;
      const next = () => { t = setTimeout(() => { i += 1; setAnimFrame(i); if (i < h.animDurs.length - 1) next(); }, h.animDurs[i]); };
      next();
      return () => clearTimeout(t);
    }
    const t = setInterval(() => setAnimFrame((f) => f + 1), h.animMs ?? 220);
    return () => clearInterval(t);
  }, [h.anim, h.animMs, h.animDurs]);
  // 在跑輪上：原地快速踩步
  const ovAct = h.grabbed ? null : h.inBed && h.sprite === 'hamster_sleep' && THEMES[s.placed.bed] ? 'rest' : h.onWheel ? 'wheel' : h.inSand ? 'sandbath' : h.inTunnel === 'hamster_hide' ? 'hide' : h.inTunnel === 'hamster_peek' ? 'peek' : null;
  const ovStep = useLoop(ovAct);
  const meAct = h.grabbed ? 'picked_up' : h.anim ? null : ACT_OF[h.sprite] ?? null;
  const meStep = useLoop(meAct);
  useEffect(() => { // 先載好這個動作的三格，第一輪才不會閃
    for (const k of new Set([meAct, 'walk', 'idle'])) if (k) for (const n of [1, 2, 3]) { const im = new Image(); im.src = img(`a_${k}_${n}`); }
  }, [meAct]);
  useEffect(() => { for (let n = 1; n <= 16; n++) { const im = new Image(); im.src = img(`w_${n}`); } for (const k of ['hamster_turn', 'hamster_front']) { const im = new Image(); im.src = img(k); } }, []);
  // 走路時每一格直接改畫面（位置跟著換格跳一步），不必整頁重畫
  useEffect(() => {
    if (!h.walk || h.grabbed) return undefined;
    let raf; let last = -1;
    const loop = () => {
      const g = gaitAt(h.walk); const el = meRef.current;
      if (el) {
        el.style.left = `${g.x}%`; el.style.top = `${g.y}%`; el.style.zIndex = String(depth(g.y));
        if (g.frame !== last) { last = g.frame; const im = el.querySelector('img'); if (im) im.src = img(`w_${g.frame}`); }
      }
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => cancelAnimationFrame(raf);
  }, [h.walk, h.grabbed]);
  const meName = (sprite = h.sprite) => (h.walk && !h.grabbed ? `w_${gaitAt(h.walk).frame}` : meAct ? `a_${meAct}_${OV_ORDER[meStep]}` : sprite);
  const meSrc = (sprite) => img(meName(sprite));

  // ok：字串，或 { text, icon, sub, gain: true（自動算拿到多少） }
  const tryDo = (fn, ok) => {
    const a = latest.current;
    try {
      save(fn(a));
      if (typeof ok === 'string') toast(ok);
      else if (ok) toast(ok.text, { ...ok, gain: ok.gain === true ? diffGain(a, latest.current) : ok.gain });
      return true;
    } catch (e) { toast(e.message, { icon: /瓜子/.test(e.message) ? 'icon_coin' : /星星/.test(e.message) ? 'icon_star' : 'hamster_t_look' }); return false; }
  };

  const onPet = (ev) => {
    if (moving || game || holding) return;
    const n = latest.current.pet.day === today ? latest.current.pet.n : 0;
    save(note(bump(pet(latest.current, today), 'pets', today), today, { pets: 1 }));
    wake();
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
    const wasAsleep = asleep;
    // 摸哪裡、摸多快，反應不一樣
    const now = Date.now();
    petHist.current = [...petHist.current.filter((t) => now - t < 8000), now];
    const hist = petHist.current;
    const fast = hist.filter((t) => now - t < 2500).length >= 4; // 連點太快
    const stroke = hist.length >= 3 && now - hist[hist.length - 3] > 1500; // 慢慢連摸三下以上
    let rx = 0.5; let ry = 0.3;
    if (ev && meRef.current) { const m = meRef.current.getBoundingClientRect(); rx = (ev.clientX - m.left) / m.width; ry = (ev.clientY - m.top) / m.height; }
    const dx = Math.abs(rx - 0.5);
    const playSeq = (frames, step, tail) => {
      const total = step * frames.length;
      act(frames[0], 8000, { x, y, dur: 0, anim: frames, animMs: step, loops: 1, flip: false });
      petT.current = [
        setTimeout(() => act(frames[frames.length - 1], 4000, { anim: null }), total),
        setTimeout(() => act('hamster_walk_1', 2500, { anim: null }), total + tail),
        setTimeout(() => walkTo(Math.max(AREA.x0, Math.min(AREA.x1, x + away)), y, () => act('hamster_walk_1', 3000)), total + tail + 1800),
      ];
    };
    if (fast) { playSeq(['hamster_t_back', 'hamster_t_back', 'hamster_t_look'], 900, 800); return; }
    if (stroke && ry < 0.55) { petHist.current = []; playSeq(['hamster_t_low', 'hamster_t_flat', 'hamster_t_melt'], 900, 2600); return; }
    if (ry < 0.45 && dx > 0.18) { playSeq(['hamster_t_ear', 'hamster_t_scratch', 'hamster_t_scratch'], 700, 600); return; }
    if (ry >= 0.45 && dx > 0.2) { playSeq(['hamster_t_cheek', 'hamster_t_cheek'], 900, 700); return; }
    if (ry >= 0.45) { playSeq(Math.random() < 0.7 ? ['hamster_t_nose', 'hamster_t_nose'] : ['hamster_t_cover', 'hamster_t_cover'], 800, 600); return; }
    // 摸頭：三格（耳朵一格一格往後壓）
    act('hamster_t_low', 6000, { x, y, dur: 0, anim: ['hamster_t_idle', 'hamster_t_low', 'hamster_t_flat'], animMs: 300, loops: 1, flip: false });
    petT.current = [
      setTimeout(() => act('hamster_t_low', 3500, { anim: null }), 900),
      setTimeout(() => act('hamster_walk_1', 2500, { anim: null }), 1800),
      setTimeout(() => walkTo(Math.max(AREA.x0, Math.min(AREA.x1, x + away)), y, () => act('hamster_walk_1', 3000)), 3600),
    ];
  };
  // 太飽還餵：塞頰囊，叼去小屋旁邊藏起來
  const afterFeed = (key) => {
    const st = latest.current.stashed;
    let n = note(latest.current, today, st ? { stashed: 1 } : { ate: [key] });
    if (!st) {
      const f = favCheck(n, key);
      n = f.s;
      if (f.found) setTimeout(() => toast(`最愛是${FOODS[key].name}！`, { icon: `food_${key}`, sub: '以後吃到都會特別開心', gain: { stars: 3 } }), 1200);
    }
    save(n);
    const info = n.fedInfo;
    if (!st && info?.crave) setTimeout(() => toast('正好想吃這個', { icon: `food_${key}`, gain: { seeds: CRAVE_SEEDS } }), 600);
    else if (!st && info?.half) setTimeout(() => toast('有點吃膩了', { icon: `food_${key}`, sub: '飽足減半，換換口味吧' }), 600);
    const go2 = () => {
      if (st) {
        act('hamster_stuff', 2000);
        const hs = spotOf(latest.current, 'house');
        setTimeout(() => { setBowlFood(null); walkTo(hs.x + 14, Math.min(AREA.y1, hs.y + 6), () => act('hamster_push', 2500), { carry: true }); }, 2000);
        toast('先藏起來', { icon: 'hamster_cheeks', sub: '太飽了，塞進頰囊帶走' });
        return;
      }
      const fa = feedAnim(key); const total = fa.animDurs.reduce((a, b) => a + b, 0);
      stop(); // 正在走或轉身的話先停下來，不然走路會蓋掉吃東西的動畫
      act(fa.anim[fa.anim.length - 1], total + 2500, { ...fa, food: key, flip: false });
      petT.current.push(setTimeout(() => { setBowlFood(null); act('hamster_cheeks', 2500); }, total + 400)); // 吃完鼓著腮幫子
    };
    go2();
  };
  const refuse = (key) => { // 吃膩了：轉過去用屁股對著你
    if (boredOf(latest.current, key) < BORED_REFUSE) return false;
    setHolding(null); setSheet(null);
    act('hamster_t_back', 2600, { anim: ['hamster_t_back', 'hamster_t_back', 'hamster_t_look'], animMs: 900, loops: 1, flip: false });
    toast('不想再吃這個了', { icon: `food_${key}`, sub: '換點別的試試' });
    return true;
  };
  const eatHere = (key) => {
    wake();
    if (refuse(key)) return;
    if (!tryDo((x) => bump(feed(x, key), 'feeds', today))) return;
    setHolding(null);
    afterFeed(key);
  };
  // 走到食盆前，把這幾份一份一份吃掉（存檔已經先算好，這裡只播動畫）
  const eatAtBowl = (keys) => {
    const bw = spotOf(latest.current, 'bowl');
    const one = (i) => {
      const key = keys[i]; const fa = feedAnim(key); const total = fa.animDurs.reduce((a, b) => a + b, 0);
      setBowlFood(key);
      act(fa.anim[fa.anim.length - 1], total + 2500, { ...fa, food: key, flip: false });
      petT.current.push(setTimeout(() => { if (i + 1 < keys.length) { one(i + 1); return; } setBowlFood(null); act('hamster_cheeks', 2500); }, total + 400));
    };
    stop(); set({ hidden: false, inHouse: false, inTunnel: null, inSand: false, onWheel: false });
    walkTo(bw.x + 10, bw.y - 1, () => { stop(); set({ flip: false }); one(0); });
  };
  const bowlGot = (before, n) => { // 吃到今天想吃的、發現最愛
    if (n.craveDay !== before.craveDay) toast('正好想吃這個', { icon: `food_${n.recent?.[n.recent.length - 1] ?? 'seed'}`, gain: { seeds: CRAVE_SEEDS } });
    else if (n.favKnown && !before.favKnown) toast(`最愛是${FOODS[n.fav].name}！`, { icon: `food_${n.fav}`, sub: '以後吃到都會特別開心', gain: { stars: 3 } });
  };
  // 餓了自己去食盆吃。剛進來時把不在的這段一次補算
  const seen = useRef(false);
  const bowlBusy = moving || !!game || !!game2 || !!holding || h.grabbed || h.onWheel || (h.hidden && !h.inHouse);
  useEffect(() => {
    if (!live || (seen.current && bowlBusy)) return;
    const before = latest.current;
    const r = runBowl(before, Date.now());
    const away = !seen.current; seen.current = true;
    if (!r.ate.length) return;
    save(r.s);
    if (away && Date.now() - r.at > 120e3) {
      const names = [...new Set(r.ate)].map((k) => FOODS[k].name);
      toast(`你不在時吃了 ${r.ate.length} 份`, { icon: 'icon_feed', sub: `${names.slice(0, 4).join('、')}${names.length > 4 ? '…' : ''}` });
      return;
    }
    bowlGot(before, r.s);
    wake();
    setTimeout(() => eatAtBowl(r.ate.slice(-3)), 600); // 等牠醒來、從屋裡出來
  }, [now, s.bowl, bowlBusy]); // eslint-disable-line react-hooks/exhaustive-deps

  // 每分鐘：跑輪里程、餓了自己吃存糧
  useEffect(() => {
    // 里程累積到 0.05 公里以上才存，不要每分鐘都寫一次
    const before = latest.current.run?.km ?? 0;
    let n = latest.current; let dirty = false;
    const r = runTick(n, now);
    const delta = r.run.km - before;
    if (delta >= 0.05) { n = note(r, today, { km: delta }); dirty = true; }
    const e = n.bowl.length && n.placed.bowl ? { ate: null } : eatStash(n, now); // 盆裡有就先吃盆裡的
    if (e.ate) { n = note(e.s, today, { ate: [e.ate] }); dirty = true; toast('翻出之前藏的點心', { icon: `food_${e.ate}`, sub: '餓了，自己找東西吃' }); }
    if (dirty) save(n);
  }, [now]); // eslint-disable-line react-hooks/exhaustive-deps

  // 擺放模式：拖家具
  const drag = useRef(null);
  const onDown = (key) => (e) => {
    if (!moving) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = key; setPicked(key);
  };
  const pctOf = (e) => { const r = roomRef.current.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }; };
  /** 把倉鼠放在某個東西上：回傳 true 表示有對應的行為 */
  // 抓著時畫在手指上方，放手會往下掉一點：從腳到掉下去那一段，碰到東西就算（看起來在床上就是在床上）
  const dropOn = (px, feet) => {
    const py = feet + 12;
    const cur = latest.current;
    const cands = [];
    const add = (key, ok) => {
      if (!ok) return;
      const sp = spotOf(cur, key); const hgt = sp.w * arRef.current;
      const mid = sp.y - hgt / 2;
      if (Math.abs(px - sp.x) <= sp.w / 2 + 2 && feet <= sp.y + 4 && py >= sp.y - hgt - 2) cands.push({ key, sp, d: Math.hypot(px - sp.x, Math.max(feet, Math.min(py, mid)) - mid) });
    };
    add('sandbath', cur.decos.sandbath?.placed); add('bedding', cur.decos.bedding?.placed);
    add('wheel', cur.placed.wheel); add('tunnel', cur.placed.tunnel); add('house', cur.placed.house);
    add('bed', cur.placed.bed); add('bowl', cur.placed.bowl); add('bottle', cur.placed.bottle);
    for (const k of Object.keys(cur.decos)) if (isBig(k)) add(k, cur.decos[k].placed);
    if (!cands.length) return false;
    const { key, sp } = cands.sort((a, b) => a.d - b.d)[0];
    const done = (x, y) => act('hamster_walk_1', 2500, { x, y, dur: 0, anim: null, hidden: false, inTunnel: null, inHouse: false, inSand: false, onWheel: false });
    const base = { dur: 0, grabbed: false, anim: null, flip: false };
    const later = (fn, ms) => petT.current.push(setTimeout(fn, ms));
    // 先落在放下的地方愣一下，再自己慢慢爬過去做那件事
    const pause = rand(1400, 2400);
    if (key === 'bed') { // 直接放到床上：就趴在床上，過一下睡著
      act('hamster_walk_1', pause + 300, { ...base, ...bedRest(sp, arRef.current), dur: 200, inBed: true, hidden: false });
      later(() => { napAt('bed'); setAwakeUntil(0); act('hamster_sleep', 1500, { ...bedRest(sp, arRef.current), inBed: true, flip: false }); }, pause);
      return true;
    }
    act('hamster_walk_1', pause + 300, { ...base, x: Math.max(AREA.x0, Math.min(AREA.x1, px)), y: Math.max(AREA.y0, Math.min(AREA.y1, py, sp.y + 4)) });
    const go = (tx, ty, fn) => later(() => walkTo(Math.max(5, Math.min(95, tx)), ty, fn), pause);
    switch (key) {
      case 'sandbath':
        go(sp.x, Math.min(AREA.y1, sp.y - 1), () => {
          act('hamster_idle', 5000, { x: sp.x, y: sp.y - 1, hidden: true, inSand: true });
          later(() => act('hamster_wash', 2500, { hidden: false, inSand: false, x: Math.min(AREA.x1, sp.x + 10), y: Math.min(AREA.y1, sp.y) }), 5000);
        });
        return true;
      case 'bedding':
        go(sp.x, Math.min(AREA.y1, sp.y - 1), () => { act('hamster_dig', 3500); later(() => act('hamster_push', 3000), 3500); });
        return true;
      case 'wheel':
        go(sp.x - 4, sp.y + 4, () => {
          act('hamster_walk_1', 8000, { onWheel: true });
          save(note(addKm(latest.current, 0.05), today, { km: 0.05 }));
          later(() => { done(sp.x - 4, Math.min(AREA.y1, sp.y + 6)); bring('wheel'); }, 8000);
        });
        return true;
      case 'tunnel':
        go(sp.x + 4, sp.y - 1, () => {
          act('hamster_idle', 5600, { hidden: true, inTunnel: 'hamster_hide' });
          later(() => set({ inTunnel: 'hamster_peek' }), 3200);
          later(() => { done(sp.x + 12, Math.min(AREA.y1, sp.y + 3)); bring('tunnel'); }, 5600);
        });
        return true;
      case 'house':
        // 丟到小屋：鑽進去，從門口探出頭趴一下再出來
        go(sp.x, Math.min(AREA.y1, sp.y + 1), () => { act('hamster_idle', 8000, { hidden: true, inHouse: true }); later(() => done(sp.x + 4, Math.min(AREA.y1, sp.y + 4)), 8000); });
        return true;
      case 'bowl': {
        go(sp.x + 10, sp.y - 1, () => {
          const before = latest.current; const r = eatBowl(before); // 抱到盆邊：不管餓不餓都吃一份
          if (!r.ate) { act('hamster_stand', 2500); toast('食盆空空的', { icon: slotImg('bowl', latest.current.placed.bowl), sub: '點食盆放點東西進去' }); return; }
          wake(); save(r.s); bowlGot(before, r.s); eatAtBowl([r.ate]);
        });
        return true;
      }
      case 'bottle':
        go(sp.x + 4, Math.min(AREA.y1, sp.y + 4), () => { act('hamster_stand', 3000); save(refill(latest.current)); }); // 喝水順便加滿
        return true;
      default:
        if (!isBig(key)) return false;
        later(() => ride(key), pause);
        return true;
    }
  };

  // 被抓著的擺動（像鐘擺）：a 是角度，順時針為正
  const swing = useRef({ a: 0, v: 0, lastX: null });
  const [tilt, setTilt] = useState(0);
  useEffect(() => {
    if (!h.grabbed) { setTilt(0); return undefined; }
    let raf;
    const loop = () => {
      const sw = swing.current;
      sw.v += -sw.a * 0.06; sw.v *= 0.55; sw.a = Math.max(-6, Math.min(6, sw.a + sw.v)); // 被抱著：只輕輕偏一點，很快就穩住
      setTilt(sw.a);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [h.grabbed]);

  // 抓倉鼠：按住拖超過一點點就是抓起來，沒拖就是摸摸
  const grab = useRef(null);
  const startGrab = (e, force = false) => {
    if (moving || game || holding || h.hidden || (h.onWheel && !force)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const g = { sx: e.clientX, sy: e.clientY, moved: false };
    grab.current = g;
    swing.current = { a: 0, v: 0, lastX: null };
    // 按著不放：慢慢被壓扁，手指一直按著就停在最扁；放開再慢慢回來
    g.t = setTimeout(() => {
      if (grab.current !== g || g.moved) return;
      g.squish = true;
      stop(); petT.current.forEach(clearTimeout); wake();
      save(note(bump(pet(latest.current, today), 'pets', today), today, { pets: 1 }));
      let x = h.x; let y = h.y;
      if (meRef.current && roomRef.current) {
        const r = roomRef.current.getBoundingClientRect(); const m = meRef.current.getBoundingClientRect();
        x = ((m.left + m.width / 2 - r.left) / r.width) * 100; y = ((m.bottom - r.top) / r.height) * 100;
      }
      act('hamster_t_idle', 600000, { x, y, dur: 0, flip: false, anim: SQUISH, animMs: 190, loops: 1 });
    }, 320);
  };
  const onMove = (e) => {
    if (grab.current && roomRef.current) {
      const g = grab.current;
      if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 8) return;
      const p = pctOf(e);
      if (!g.moved) { g.moved = true; clearTimeout(g.t); stop(); petT.current.forEach(clearTimeout); wake(); }
      // 拖著走：往右拉身體被甩向左、往左拉甩向右，停下來會晃幾下再靜止
      const sw = swing.current;
      if (sw.lastX != null) sw.v += (e.clientX - sw.lastX) * 0.04;
      sw.lastX = e.clientX;
      act('hamster_held_2', 600000, { x: Math.max(5, Math.min(95, p.x)), y: Math.max(14, Math.min(94, p.y - 4)), dur: 0, grabbed: true, anim: null, flip: false, inBed: false });
      return;
    }
    if (holdDrag.current && roomRef.current) { const p = pctOf(e); setHolding((o) => (o ? { ...o, x: p.x, y: p.y } : o)); return; }
    if (!drag.current || !roomRef.current) return;
    const r = roomRef.current.getBoundingClientRect();
    const sp0 = spotOf(latest.current, drag.current);
    const x = Math.max(5, Math.min(95, ((e.clientX - r.left) / r.width) * 100));
    const raw = ((e.clientY - r.top) / r.height) * 100 + sp0.w * 0.25;
    const y = isWall(drag.current) ? Math.max(10, Math.min(42, raw)) : Math.max(22, Math.min(97, raw)); // 地上的東西可以往上擺到牆邊（櫃子、窗台那一帶）
    const cur = latest.current;
    latest.current = { ...cur, pos: { ...cur.pos, [drag.current]: { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 } } };
    setS(latest.current);
  };
  const onUp = (e) => {
    if (grab.current) {
      const g = grab.current; grab.current = null;
      clearTimeout(g.t);
      if (g.squish && !g.moved) {
        act('hamster_t_melt', 2600, { anim: [...SQUISH].reverse(), animMs: 170, loops: 1 });
        petT.current = [setTimeout(() => act('hamster_walk_1', 2500, { anim: null }), 1100)];
        return;
      }
      if (!g.moved) { onPet(e); return; }
      save(note(latest.current, today, { grabbed: 1 }));
      // 放到東西上：做那個東西的事（沙浴盆就滾沙、跑輪就跑、床就睡…）
      if (dropOn(latestH.current.x, latestH.current.y)) return;
      // 放在空地：落回地板，愣一下再爬走
      const x = Math.max(AREA.x0, Math.min(AREA.x1, latestH.current.x));
      const y = Math.max(AREA.y0, Math.min(AREA.y1, latestH.current.y + 16));
      act('hamster_walk_1', 2500, { x, y, dur: 250, grabbed: false, anim: null });
      return;
    }
    if (holdDrag.current) {
      holdDrag.current = false;
      const p = holding;
      if (!p) return;
      const hx = h.x; const hy = h.y - 8;
      const bw = spotOf(latest.current, 'bowl');
      if (Math.abs(p.x - hx) < 12 && Math.abs(p.y - hy) < 12) eatHere(p.key);
      else if (s.placed.bowl && Math.abs(p.x - bw.x) < 12 && Math.abs(p.y - (bw.y - 5)) < 10) {
        // 放進食盆：還有同一種、盆還沒滿就繼續拿著，可以一直放
        if (tryDo((x) => putBowl(x, p.key)) && latest.current.food[p.key] > 0 && latest.current.bowl.length < bowlCap(latest.current)) setHolding({ key: p.key, x: 50, y: 82 });
        else setHolding(null);
      }
      return;
    }
    if (drag.current) { drag.current = null; save(latest.current); }
  };

  // 躲貓貓
  const startHide = () => {
    wake();
    const spots = hideSpotsOf(latest.current);
    if (spots.length < 2) { toast('沒有地方躲', { icon: 'tunnel_1', sub: '小屋、隧道、床、木屑堆，至少擺兩個' }); return; }
    const spot = spots[Math.floor(Math.random() * spots.length)];
    setSheet(null);
    setGame({ phase: 'hiding', spot, tries: 0 });
    act('hamster_idle', 120000, { hidden: true, inTunnel: null, inHouse: false, onWheel: false });
    setTimeout(() => setGame((g) => (g ? { ...g, phase: 'seek' } : g)), 1600);
  };
  const reveal = (spot) => {
    const sp0 = spotOf(latest.current, spot);
    setGame(null);
    if (spot === 'tunnel') {
      act('hamster_idle', 1700, { inTunnel: 'hamster_peek', hidden: true });
      setTimeout(() => act('hamster_walk_1', 3000, { inTunnel: null, inHouse: false, hidden: false, x: sp0.x + 12, y: Math.min(95, sp0.y + 3), dur: 0 }), 1600);
      return;
    }
    if (spot === 'bedding') { act('hamster_dig', 2500, { hidden: false, x: sp0.x, y: Math.min(95, sp0.y + 1), dur: 0 }); return; } // 從木屑堆鑽出來
    act('hamster_stand', 2500, { hidden: false, x: sp0.x + 6, y: Math.min(95, sp0.y + 3), dur: 0 });
  };
  const guess = (key) => {
    if (game?.phase !== 'seek') return;
    if (key === game.spot) {
      const r = foundHamster(latest.current, today);
      save(note(r.s, today, { found: 1 }));
      toast('找到你了！', { icon: 'hamster_t_idle', gain: r.reward });
      reveal(key);
    } else if (game.tries >= 1) { toast('其實在這裡', { icon: 'hamster_t_idle', sub: '下次再找' }); reveal(game.spot); }
    else { setGame({ ...game, tries: game.tries + 1, wrong: key }); toast('撲空了', { icon: 'tunnel_1', sub: '再猜一次' }); }
  };

  // 拍照：把房間畫成一張圖
  const photo = async () => {
    const W = 720; const H = 1280;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    const load = (src) => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = src; });
    try {
      g.drawImage(await load(img(sc.day)), 0, 0, W, H);
      const list = [...things.map((t) => ({ ...t, z: t.z ?? Math.round(t.y) }))];
      if (riding) list.push(ridePhoto(h.ride.slice(4), riding, ar, img));
      else if (overlay) list.push(overlay);
      else if (!h.hidden) list.push({ src: meSrc(), hatOn: meName(), x: h.x, y: h.y, w: h.inBed ? 21 : 25, z: depth(h.y), flip: h.flip });
      list.sort((a, b) => a.z - b.z);
      for (const t of list) {
        let im = await load(t.src); const w = (t.w / 100) * W;
        if (t.mask) { // 隧道：只留洞口那塊
          const m = await load(t.mask); const c2 = document.createElement('canvas'); c2.width = c2.height = 384; const g2 = c2.getContext('2d');
          g2.drawImage(im, 0, 0, 384, 384); g2.globalCompositeOperation = 'destination-in'; g2.drawImage(m, 0, 0, 384, 384); im = c2;
        }
        const x = (t.x / 100) * W; const y = (t.y / 100) * H;
        g.save(); g.translate(x, y - w);
        if (t.flip) g.scale(-1, 1);
        g.translate(-w / 2, 0);
        const cap = s.hat && t.hatOn ? hatParts(t.hatOn, s.hat) : []; const capIm = {}; for (const b of cap) capIm[b.img] ??= await load(img(b.img));
        drawHat(g, capIm, cap.filter((b) => b.back), w);
        g.drawImage(im, 0, 0, w, w);
        drawHat(g, capIm, cap.filter((b) => !b.back), w);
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
    if (!tier) continue;
    const name = slotImg(slot, tier); const sp = spotOf(s, slot);
    things.push({ key: slot, name, src: img(name), ...sp, z: zOfThing(name, sp, ar) });
  }
  for (const k of Object.keys(s.decos)) if (s.decos[k]?.placed) { const name = decoImg(k, s.seeds, s.skins); const sp = spotOf(s, k); things.push({ key: k, name, src: img(name), ...sp, z: zOfThing(name, sp, ar) }); }
  const bigs = things.filter((t) => isBig(t.key));
  const riding = h.ride && h.hidden && !h.grabbed ? bigs.find((t) => t.key === h.ride) : null;
  const rideStep = useLoop(riding ? RIDE[h.ride.slice(4)].pose : null);
  const bigKeys = bigs.map((t) => t.key).join();
  useEffect(() => { for (const k of bigKeys.split(',').filter(Boolean)) for (const n of rideImgs(k.slice(4))) { const im = new Image(); im.src = img(n); } }, [bigKeys]);
  const callRide = (k) => {
    if (h.ride === k) { act('hamster_walk_1', 2500, { ride: null, hidden: false, x: Math.min(AREA.x1, h.x + 14), y: h.y }); return; }
    const late = asleep; wake(); petT.current.forEach(clearTimeout);
    setTimeout(() => ride(k), late ? 500 : 0);
  };
  const wheel = spotOf(s, 'wheel');
  const bowl = spotOf(s, 'bowl');
  const bedThing = things.find((t) => t.key === 'bed');
  const bedZ = bedThing?.z ?? 0;
  const bedRim = h.inBed && bedThing && BED_RIM[bedThing.name] && !h.grabbed && !h.walk ? bedThing : null; // 睡在原木床、雲朵床時，床前緣蓋在倉鼠前面
  const ovOn = { wheel: s.placed.wheel && ['wheel', slotImg('wheel', s.placed.wheel)], hide: s.placed.tunnel && ['tunnel', slotImg('tunnel', s.placed.tunnel)], sandbath: s.decos.sandbath?.placed && ['sandbath', s.skins?.sandbath ? `sandbath_${s.skins.sandbath}` : 'floor_sandbath'], rest: THEMES[s.placed.bed] && ['bed', `bed_${s.placed.bed}`] };
  ovOn.peek = ovOn.hide;
  const ovKey = Object.values(ovOn).filter(Boolean).map(([, b]) => b).join();
  useEffect(() => { // 先載好，第一次播才不會閃
    for (const [act, [, base]] of Object.entries(ovOn).filter(([, v]) => v)) for (const n of [1, 2, 3]) { const l = ovLayer(base, act, n); for (const u of [l.src, l.mask]) if (u) { const im = new Image(); im.src = u; } }
  }, [ovKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const houseThing = h.inHouse && !h.grabbed ? things.find((t) => t.key === 'house') : null;
  const houseDoor = houseThing && DOORS[houseThing.name] ? { ...houseThing, d: DOORS[houseThing.name] } : null;
  useEffect(() => { if (s.placed.house) { const n = slotImg('house', s.placed.house); if (DOORS[n]) { const im = new Image(); im.src = img(`door_${n}`); } } }, [s.placed.house]); // eslint-disable-line react-hooks/exhaustive-deps
  const overlay = ovAct && ovOn[ovAct] ? (() => { const [k, base] = ovOn[ovAct]; const sp = spotOf(s, k); const { src, mask, name: hatOn, hatMask, fit: [dx, dy, k1] } = ovLayer(base, ovAct, OV_ORDER[ovStep]);
    return { src, mask, hatOn, hatMask: mask ?? hatMask, x: sp.x + (dx + k1 / 2 - 0.5) * sp.w, y: sp.y - (1 - dy - k1) * sp.w * ar, w: sp.w * k1, z: zOfThing(base, sp, ar) + 1 }; })() : null;

  const sc = SCENES[s.scene] ?? SCENES.room;
  const dim = false;
  const sceneKeys = Object.keys(SCENES).filter((k) => sceneOpen(s, k)); // 箭頭只在去得了的場景之間切換
  const shiftScene = (d) => {
    const i = sceneKeys.indexOf(s.scene);
    const k = sceneKeys[(i + d + sceneKeys.length) % sceneKeys.length];
    tryDo((x) => setScene(x, k), { text: SCENES[k].name, icon: 'icon_camera' });
  };

  return (
    <div className={`ham-full${live ? '' : ' ham-snap'}`}>
      {!live && <div className="ham-syncing">同步中…</div>}
      <div ref={roomRef} className={`ham-room${moving ? ' moving' : ''}${holding ? ' holding' : ''}${dim ? ' dim' : ''}`} style={{ backgroundImage: bgCss(sc) }}
        onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <LiveScene scene={s.scene} img={img} />
        {!moving && <ThemeFx theme={fullTheme(s)} />}
        <div className="ham-top">
        <div className="ham-hud">
          <button type="button" className="ham-pill ham-back" aria-label="返回" onClick={() => back('more')}><Icon name="back" /></button>
          <button type="button" className="ham-pill ham-name" aria-label="改名" onClick={() => setSheet('profile')}>{s.name}</button>
          <div className="ham-pill"><img src={img('icon_coin')} alt="" />{s.seeds.toLocaleString()}</div>
          <div className="ham-pill"><img src={img('icon_star')} alt="" />{s.stars}</div>
          {s.tickets > 0 && <div className="ham-pill"><img src={img('capsule_gold')} alt="抽獎券" />{s.tickets}</div>}
          <div className="ham-needs">
            {needsOf(s, now).map((n) => (
              <button key={n.key} type="button" className={`ham-need ${n.key}${n.bad ? ' bad' : ''}`} style={{ '--p': `${Math.round(n.value)}%` }} aria-label={`${NEED_NAME[n.key]} ${Math.round(n.value)}%`}
                onClick={() => toast(`${NEED_NAME[n.key]} ${Math.round(n.value)}%`)}><span>{NEED_ICON[n.key]}</span></button>
            ))}
          </div>
        </div>
        {!moving && !game && !holding && (
          <div className={`ham-side${sideOpen ? '' : ' shut'}`}>
            <button type="button" className="ham-fold" aria-label={sideOpen ? '收起' : '展開'} aria-expanded={sideOpen} onClick={() => setSideOpen((o) => !o)}>
              <img src={img(sideOpen ? 'icon_close' : 'icon_menu')} alt="" />
              {!sideOpen && Object.values(dots).some(Boolean) && <em />}
            </button>
            {sideOpen && <div className="ham-menu">{[['signin', 'icon_signin', '簽到'], ['gacha', 'icon_gacha', '抽獎'], ['limited', 'icon_limited', '限定'], ['games', 'icon_games', '遊戲'], ['album', 'icon_album', '圖鑑'], ['badges', 'icon_trophy', '成就'], ['profile', 'icon_pet', s.name.length > 3 ? '資料' : s.name], ['photo', 'icon_camera', '拍照'], ['scene', 'icon_scene', '場景']].map(([k, ic, l]) => (
              <button key={k} type="button" onClick={() => { setSideOpen(false); if (k === 'photo') photo(); else setSheet(k); }}><img src={img(ic)} alt="" /><span>{l}</span>{dots[k] && <em />}</button>
            ))}</div>}
          </div>
        )}
        </div>
        {!moving && !game && !holding && (
          <>
            <button type="button" className="ham-arrow left" aria-label="上一個場景" onClick={() => shiftScene(-1)}><img src={img('arrow_left')} alt="" /></button>
            <button type="button" className="ham-arrow right" aria-label="下一個場景" onClick={() => shiftScene(1)}><img src={img('arrow_right')} alt="" /></button>
          </>
        )}

        {things.map((t) => (t === riding ? null : <img key={t.key} className={`ham-thing${game?.phase === 'seek' && hideSpotsOf(s).includes(t.key) ? ' seek' : ''}${game?.wrong === t.key ? ' wrong' : ''}${moving && picked === t.key ? ' picked' : ''}`} src={t.src} alt="" draggable="false"
            onPointerDown={onDown(t.key)} onClick={() => guess(t.key)}
            style={{ left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, zIndex: t.z }} />
        ))}
        {riding && <Ride k={h.ride.slice(4)} img={img} frame={OV_ORDER[rideStep]} hat={s.hat} style={{ left: `${riding.x}%`, top: `${riding.y}%`, width: `${riding.w}%`, zIndex: riding.z }} />}
        {!moving && !game && !holding && bigs.map((t) => (
          <button key={`t-${t.key}`} type="button" className="ham-bottle" aria-label={h.ride === t.key ? '叫牠下來' : `叫牠去玩${BIG[t.key.slice(4)].name}`} onClick={() => callRide(t.key)}
            style={{ left: `${t.x}%`, top: `${t.y - (1 - BIG_AT[t.key][1]) * t.w * ar}%`, width: `${t.w * 0.8}%`, height: `${t.w * ar * 0.8}%`, zIndex: t.z + 1 }} />
        ))}
        {bedRim && <img className="ham-thing" src={bedRim.src} alt="" draggable="false" style={{ left: `${bedRim.x}%`, top: `${bedRim.y}%`, width: `${bedRim.w}%`, zIndex: bedZ + 2, clipPath: `inset(${BED_RIM[bedRim.name] * 100}% 0 0 0)`, pointerEvents: 'none' }} />}
        {overlay && s.hat && ['back', 'front'].map((only) => ( // 帽子跟著家具上的動作圖層；翅膀有一部分在身體後面，所以分兩層
          <div key={`ovhat-${only}`} className="ham-thing ham-hatbox" style={{ left: `${overlay.x}%`, top: `${overlay.y}%`, width: `${overlay.w}%`, zIndex: overlay.z + (only === 'back' ? 0 : 1), ...maskCss(overlay.hatMask) }}><Hat name={overlay.hatOn} hat={s.hat} img={img} only={only} /></div>
        ))}
        {overlay && <img className={`ham-thing${ovAct === 'wheel' ? ' ham-ov-tap' : ''}`} src={overlay.src} alt="" decoding="sync" draggable="false" style={{ left: `${overlay.x}%`, top: `${overlay.y}%`, width: `${overlay.w}%`, zIndex: overlay.z, ...maskCss(overlay.mask) }}
          onPointerDown={ovAct === 'wheel' ? (e) => { // 跑輪上也能摸、能抓：先從跑輪下來，再照平常的摸摸／拖著走
            if (moving || game || holding) return;
            act('hamster_walk_1', 2500, { onWheel: false, x: wheel.x - 4, y: Math.min(AREA.y1, wheel.y + 4) });
            startGrab(e, true);
          } : undefined} />}
        {houseDoor && (
          <div className="ham-thing ham-door" role="button" aria-label="叫牠出來" onClick={() => { if (!moving && !game) wake(); }} style={{ left: `${houseDoor.x}%`, top: `${houseDoor.y}%`, width: `${houseDoor.w}%`, zIndex: houseDoor.z + 1, WebkitMaskImage: `url(${img(`door_${houseDoor.name}`)})`, maskImage: `url(${img(`door_${houseDoor.name}`)})` }}>
            <span className="in" style={{ left: `${(houseDoor.d[0] + houseDoor.d[2]) * 50}%`, top: `${houseDoor.d[3] * 100}%`, width: `${(houseDoor.d[2] - houseDoor.d[0]) * 105}%` }}><img src={img(h.sprite === 'hamster_sleep' ? 'a_sleep_2' : 'a_idle_1')} alt="" draggable="false" /><Hat name={h.sprite === 'hamster_sleep' ? 'a_sleep_2' : 'a_idle_1'} hat={s.hat} img={img} /></span>
          </div>
        )}
        {!moving && dropIds(s, now, offSand(s, ar)).map((id) => { const p = dropSpot('d', id); return (
          <button key={`d${id}`} type="button" className="ham-drop" style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 1501 }}
            onClick={() => { const before = latest.current.seeds; if (tryDo((x) => pickDrop(x, now, undefined, id, offSand(x, ar)))) toast('撿到瓜子', { icon: 'food_seed', gain: { seeds: latest.current.seeds - before } }); }}>
            <img src={img('food_seed')} alt="瓜子" draggable="false" />
          </button>
        ); })}
        {!moving && poopIds(s, now).map((id) => { const p = messSpot(s, id, ar); const pee = id % 3 === 1; return (
          <button key={`p${id}`} type="button" className={pee ? 'ham-pee' : 'ham-poop'} aria-label={pee ? '清尿尿' : '清便便'} style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 1500 }}
            onClick={() => tryDo((x) => note(cleanPoop(x, now, id), today, { poops: 1 }), { text: '清乾淨了', icon: 'floor_sandbath', gain: true })}>{pee ? null : <><i /><i /></>}</button>
        ); })}
        {!moving && !!s.placed.bottle && (() => { const b = spotOf(s, 'bottle'); const low = needsOf(s, now)[1].value < 40; return (
          <button type="button" className={`ham-bottle${low ? ' low' : ''}`} aria-label="加水"
            style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.w}%`, height: `${b.w * ar}%` }}
            onClick={() => tryDo((x) => refill(x), { text: '水裝滿了', icon: slotImg('bottle', s.placed.bottle) })}>{low && <i className="ham-drop-icon" />}</button>
        ); })()}
        {!moving && s.stash.length > 0 && (() => { const hs = spotOf(s, 'house'); return (
          <button type="button" className="ham-stash" style={{ left: `${hs.x + 14}%`, top: `${Math.min(AREA.y1, hs.y + 6)}%`, zIndex: 1400 }}
            onClick={async () => { if (await confirm(`${s.name}藏了 ${s.stash.length} 份點心，拿回背包？`, { ok: '拿回來', cancel: '留給牠' })) tryDo((x) => takeStash(x), { text: '放回背包了', icon: 'icon_feed' }); }}>
            {s.stash.slice(0, 3).map((k, i) => <img key={i} src={img(`food_${k}`)} alt="" style={{ marginLeft: i ? '-40%' : 0 }} />)}
          </button>
        ); })()}
        {!moving && s.decos.plant?.placed && (() => { const pl = spotOf(s, 'plant'); const f = farmState(s, now); return (
          <button type="button" className={`ham-farm${f.ready ? ' ready' : ''}`} style={{ left: `${Math.max(13, Math.min(86, pl.x))}%`, top: `${pl.y - pl.w * ar - 1}%` }}
            onClick={() => (f.ready ? tryDo((x) => harvest(x), { text: '收成了', icon: 'deco_plant', gain: true }) : f.growing ? toast('還在長', { icon: 'deco_plant', sub: f.left > 3600e3 ? `再 ${Math.floor(f.left / 3600e3)} 小時 ${Math.ceil((f.left % 3600e3) / 60e3)} 分` : `再 ${Math.ceil(f.left / 60e3)} 分` }) : tryDo((x) => plantSeeds(x), { text: '種下去了', icon: 'deco_plant', sub: '6 小時後回來收' }))}>
            {f.ready ? '收成！' : f.growing ? `🌱 ${Math.floor(f.left / 3600e3)}:${String(Math.ceil((f.left % 3600e3) / 60e3) % 60).padStart(2, '0')}` : `種瓜子 ${FARM_COST}`}
          </button>
        ); })()}
        {game2 && (() => {
          const G = { catch: CatchGame, memory: MemoryGame, sprint: SprintGame, peek: PeekGame, stuff: StuffGame }[game2];
          const end = (score) => {
            const id = game2; setGame2(null);
            let got = 0; const leftBefore = gameSeedsLeft(latest.current, today);
            tryDo((x) => {
              let n = finishGame(x, score, today, id, recordedToday); got = n.lastReward;
              if (id === 'catch') n = note(n, today, { caught: score });
              if (id === 'sprint') n = note(addKm(n, score * KM_PER_TAP), today, { km: score * KM_PER_TAP });
              return n;
            });
            const over = leftBefore > 0 && gameSeedsLeft(latest.current, today) === 0; // 剛好這局開始減半，說一次就好
            const best = latest.current.newBest; const icon = GAME_ICON[id];
            const sub = !recordedToday ? '今天記一筆帳，玩遊戲就有瓜子' : over ? `今天已滿 ${GAME_SEEDS_DAILY} 顆，接下來瓜子減半` : undefined;
            toast(best ? `新紀錄 ${bestText(latest.current, id)}` : got > 0 ? '玩得不錯' : '玩得開心', { icon, sub, gain: { seeds: got } });
          };
          return <G onEnd={end} onQuit={() => setGame2(null)} s={s} />;
        })()}
        {!!s.placed.bowl && (s.bowl.length > 0 || bowlFood) && (() => { // 盆裡的食物堆：最多畫 6 份
          const list = [...(bowlFood ? [bowlFood] : []), ...s.bowl].slice(0, 6);
          return (
            <div className="ham-thing ham-pile" style={{ left: `${bowl.x}%`, top: `${bowl.y}%`, width: `${bowl.w}%`, zIndex: zOfThing(slotImg('bowl', s.placed.bowl), bowl, ar) + 1 }}>
              {list.map((k, n) => [n, k]).sort((a, b) => PILE[a[0]][1] - PILE[b[0]][1]).map(([n, k]) => <img key={n} src={img(`food_${k}`)} alt="" style={{ left: `${PILE[n][0]}%`, top: `${PILE[n][1]}%` }} />)}
            </div>
          );
        })()}
        {!moving && !game && !holding && !!s.placed.bowl && (
          <button type="button" className="ham-bowl-tap" aria-label={`食盆，${s.bowl.length} 份`} onClick={() => setSheet('bowl')}
            style={{ left: `${bowl.x}%`, top: `${bowl.y}%`, width: `${bowl.w}%`, height: `${bowl.w * ar * 0.75}%`, zIndex: zOfThing(slotImg('bowl', s.placed.bowl), bowl, ar) + 2 }} />
        )}
        {!moving && !game && !h.hidden && !h.grabbed && !h.onWheel && !h.walk && s.craveDay !== today && !asleep && (
          <span className="ham-crave" style={{ left: `${h.walk ? gaitAt(h.walk).x : h.x}%`, top: `${(h.walk ? gaitAt(h.walk).y : h.y) - 9}%` }}><img src={img(`food_${craveOf(s, today)}`)} alt="" /></span>
        )}
        <button ref={meRef} type="button" className={`ham-me${h.grabbed ? ' grabbed' : ''}`} onPointerDown={startGrab} aria-label="摸摸倉鼠，或按住拖著走"
          style={{
            left: `${h.onWheel ? wheel.x - 1 : h.walk ? gaitAt(h.walk).x : h.x}%`, top: `${h.onWheel ? wheel.y - wheel.w * ar * 0.2 : h.walk ? gaitAt(h.walk).y : h.y}%`, width: h.onWheel ? `${wheel.w * 0.5}%` : h.inBed ? '21%' : '25%',
            zIndex: h.grabbed ? 2600 : h.onWheel ? zOfThing(slotImg('wheel', s.placed.wheel), wheel, ar) + 1 : h.inBed && s.placed.bed ? bedZ + 1 : depth(h.y), transition: `left ${h.dur}ms linear, top ${h.dur}ms linear`, opacity: moving ? 0.4 : ovAct === 'rest' ? 0 : 1, visibility: h.hidden || h.onWheel ? 'hidden' : 'visible',
          }}>
          {(() => { const n = h.anim && !h.grabbed ? h.anim[Math.min(animFrame, h.anim.length * (h.loops ?? 99) - 1) % h.anim.length] : meName(); return (
            <span className="ham-body" style={{ transform: h.grabbed ? `rotate(${tilt}deg)` : h.flip && !h.onWheel ? 'scaleX(-1)' : 'none' }}>
              <img src={img(n)} alt="" decoding="sync" draggable="false" /><Hat name={n} hat={s.hat} img={img} />
            </span>
          ); })()}
          {meAct === 'hold' && h.food && h.food !== 'seed' && !h.anim && (() => { // 兩手捧著吃：食物跟著每一格的手
            const [cx, cy, fw] = HOLD_AT[OV_ORDER[meStep] - 1]; const x = (12 + cx * 360) / 3.84; const w = (fw * 360) / 3.84;
            return <img className="ham-held-food" src={img(`food_${h.food}`)} alt="" style={{ left: `${h.flip ? 100 - x : x}%`, top: `${(46 + cy * 360) / 3.84}%`, width: `${w}%` }} />;
          })()}
        </button>
        {!s.intro && <Intro s={s} onDone={(name) => save({ ...latest.current, intro: true, name })} />}
        {game?.phase === 'hiding' && <div className="ham-cover"><img src={img('hamster_hide')} alt="" style={{ width: '30%' }} /></div>}
        {game?.phase === 'seek' && <button type="button" className="ham-x" aria-label="不玩了" onClick={() => reveal(game.spot)}><img src={img('icon_close')} alt="" /></button>}
        {holding && (
          <>
            <img className="ham-held" src={img(`food_${holding.key}`)} alt="" draggable="false"
              style={{ left: `${holding.x}%`, top: `${holding.y}%` }}
              onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); holdDrag.current = true; }} />
            <button type="button" className="ham-x" aria-label="不餵了" onClick={() => setHolding(null)}><img src={img('icon_close')} alt="" /></button>
          </>
        )}

        {!moving && !game && !holding && !h.grabbed && !h.hidden && (() => { const bad = needsOf(s, now).find((n) => n.bad && n.key !== 'clean')?.key; return bad && (
          <span className="ham-bubble" style={{ left: `${h.x + 6}%`, top: `${h.y - 16}%` }}><img src={img(bad === 'full' ? 'food_seed' : 'bottle_1')} alt="" /></span>
        ); })()}

        <div className={`ham-bar${moving && picked ? ' edit' : ''}`}>
          {moving ? (
            <>
              {picked ? (() => {
                const k = picked; const cur = s.size?.[k] ?? 1;
                const setSize = (v) => save({ ...latest.current, size: { ...(latest.current.size ?? {}), [k]: Math.round(Math.max(0.6, Math.min(1.6, v)) * 10) / 10 } });
                const boxes = things.map((t) => ({ key: t.key, z: t.z, x: t.x, y: t.y, w: t.w, h: t.w * ar }));
                const shift = (dir) => { const z = layerStep(boxes, k, dir); const me = things.find((t) => t.key === k); return z == null || z === me.z ? null : () => save({ ...latest.current, layer: { ...latest.current.layer, [k]: (latest.current.layer?.[k] ?? 0) + z - me.z } }); };
                const back = shift(-1); const front = shift(1);
                return (<>
                  <button type="button" aria-label="往後一層" disabled={!back} onClick={back ?? undefined}><span className="ham-txtbtn">往後</span></button>
                  <button type="button" aria-label="往前一層" disabled={!front} onClick={front ?? undefined}><span className="ham-txtbtn">往前</span></button>
                  <button type="button" aria-label="縮小" disabled={cur <= 0.6} onClick={() => setSize(cur - 0.1)}><span className="ham-txtbtn">－</span></button>
                  <button type="button" aria-label="放大" disabled={cur >= 1.6} onClick={() => setSize(cur + 0.1)}><span className="ham-txtbtn">＋</span></button>
                </>);
              })() : <button type="button" style={{ gridColumn: 'span 2' }} onClick={async () => { if (await confirm('全部家具回到預設的位置、大小和前後？', { ok: '歸位' })) save({ ...latest.current, pos: {}, size: {}, layer: {} }); }}><span className="ham-txtbtn">全部歸位</span></button>}
              <button type="button" style={picked ? undefined : { gridColumn: 'span 2' }} onClick={() => { setMoving(false); setPicked(null); }}><span className="ham-txtbtn primary">完成</span></button>
            </>
          ) : [['feed', '餵食'], ['shop', '商店'], ['decorate', '布置'], ['tasks', '任務']].map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSheet(k)}>
              <img src={img(`icon_${k}`)} alt="" />{l}{dots[k] && <em />}
            </button>
          ))}
        </div>
      </div>

      {sheet === 'feed' && (
        <Sheet title="餵食" onClose={() => setSheet(null)}>
          {!!s.placed.bowl && <button type="button" className="ham-linkrow" onClick={() => setSheet('bowl')}><img src={img(slotImg('bowl', s.placed.bowl))} alt="" /><span><b>放進食盆</b><small>餓了會自己去吃</small></span><em>{s.bowl.length}／{bowlCap(s)}</em></button>}
          <div className="ham-grid three">
            {Object.entries(FOODS).filter(([k]) => s.food[k] > 0).map(([k, f]) => {
              const bored = boredOf(s, k); const crave = k === craveOf(s, today) && s.craveDay !== today;
              return (
                <button key={k} type="button" className={crave ? 'ham-crave-item' : ''} style={{ opacity: bored >= BORED_REFUSE ? 0.45 : 1 }} onClick={() => { setSheet(null); setHolding({ key: k, x: 50, y: 82 }); }}>
                  {crave && <span className="ham-crave-tag"><img src={img('icon_coin')} alt="" />+{CRAVE_SEEDS}</span>}
                  <img src={img(`food_${k}`)} alt="" /><b>{f.name}</b>
                  <i className="ham-own-n">{s.food[k]}</i>
                  <span className="ham-kind">{bored >= BORED_REFUSE ? '吃膩了' : <FoodInfo k={k} full={bored >= BORED_HALF ? Math.round(f.full / 2) : f.full} />}</span>
                </button>
              );
            })}
          </div>
          {Object.values(s.food).every((n) => !n) && <HamEmpty pose="hamster_sad" text="背包空空的" btn="去商店" onClick={() => setSheet('shop')} />}
        </Sheet>
      )}
      {sheet === 'bowl' && <BowlSheet s={s} now={now} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'shop' && <Shop s={s} tryDo={tryDo} go={(k) => setSheet(k)} onClose={() => setSheet(null)} />}
      {sheet === 'decorate' && <Decorate s={s} tryDo={tryDo} onClose={() => setSheet(null)} onMove={() => { setSheet(null); setMoving(true); }} />}
      {sheet === 'tasks' && (
        <Sheet title="任務" onClose={() => setSheet(null)}>
          {questList(s).some((q) => !q.claimed) && (
            <section className="ham-ach-group">
              <h3>認識{s.name}<span>{questList(s).filter((q) => q.claimed).length}／{questList(s).length}</span></h3>
              {questList(s).filter((q) => !q.claimed).sort((a, b) => b.done - a.done).slice(0, 3).map((q) => (
                <Row key={q.id} icon={QUEST_ICON[q.id]} name={q.title} gain={q.reward} ready={q.done}
                  onClaim={q.done ? () => tryDo((x) => claimQuest(x, q.id), { text: q.title, icon: QUEST_ICON[q.id], gain: q.reward }) : null} />
              ))}
            </section>
          )}
          <section className="ham-ach-group">
            <h3>今天<span>達成就自動入帳</span></h3>
            {[...tasks.filter((t) => t.id === 'daily'), ...extras].map((t) => <Row key={t.id} icon={TASK_ICON[t.key ?? t.id]} name={t.title} text={t.id === 'daily' && t.sub ? `連續 ${t.sub.replace(/\D/g, '')} 天` : ''} gain={{ seeds: t.reward, stars: t.stars, tickets: t.tickets }} got={t.claimed} />)}
          </section>
          <section className="ham-ach-group">
            <h3>長期</h3>
            {tasks.filter((t) => t.id !== 'daily' && !t.claimed).slice(0, 5).map((t) => { const [v, g] = (t.sub || '').split('/').map(Number); return <Row key={t.id} icon={TASK_ICON[t.id.split(':')[0]]} name={t.title} text={t.sub ? `${v}／${g} 天` : ''} pct={g ? v / g : null} gain={{ seeds: t.reward, stars: t.stars, tickets: t.tickets }} />; })}
          </section>
        </Sheet>
      )}
      {sheet === 'signin' && <SignInSheet s={s} today={today} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'gacha' && <GachaSheet s={s} save={save} latest={latest} tryDo={tryDo} go={(k) => setSheet(k)} onClose={() => setSheet(null)} />}
      {sheet === 'album' && <Album s={s} today={today} prog={{ days: days.size, entries: entriesAll, goals: goalsDone, together: daysTogether(s, today) }} tryDo={tryDo} go={(k) => setSheet(k)} onClose={() => setSheet(null)} />}
      {sheet === 'limited' && <LimitedSheet s={s} today={today} tryDo={tryDo} onClose={() => setSheet(null)} />}
      {sheet === 'games' && (
        <Sheet title="遊戲" onClose={() => setSheet(null)}>
          <div className="ham-sec"><span className="ham-timer">{recordedToday && !gameSeedsLeft(s, today) ? '今天瓜子減半' : recordedToday ? <>減半前還有 <img src={img('icon_coin')} alt="" style={{ width: 16, verticalAlign: -3 }} /> {gameSeedsLeft(s, today)}</> : '今天記一筆帳就有瓜子'}</span></div>
          <div className="ham-grid">
            <button type="button" disabled={hideSpotsOf(s).length < 2} onClick={() => startHide()}>
              <img src={img('hamster_hide')} alt="" /><b>躲貓貓</b>
            </button>
            {Object.entries(GAMES).map(([id, g]) => (
              <button key={id} type="button" onClick={() => { setSheet(null); setGame2(id); wake(); }}>
                <img src={img(GAME_ICON[id])} alt="" /><b>{g.name}</b><span className="small muted">{bestText(s, id) ? `最佳 ${bestText(s, id)}` : ' '}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
      {found.length > 0 && (
        <Sheet title="解鎖新場景" onClose={() => setFound([])}>
          <div className={found.length > 1 ? 'ham-grid three' : 'ham-found'}>
            {found.map((k) => (
              <button key={k} type="button" onClick={() => { if (tryDo((x) => setScene(x, k), { text: `來到${SCENES[k].name}`, icon: 'icon_scene' })) setFound([]); }}>
                <div className="ham-scene" style={{ backgroundImage: bgCss(SCENES[k]) }} /><b>{SCENES[k].name}</b>
              </button>
            ))}
          </div>
          {found.length === 1 && <button type="button" className="btn primary block" onClick={() => { if (tryDo((x) => setScene(x, found[0]), { text: `來到${SCENES[found[0]].name}`, icon: 'icon_scene' })) setFound([]); }}>去看看</button>}
        </Sheet>
      )}
      {sheet === 'scene' && (
        <Sheet title="場景" onClose={() => { if (s.sceneFresh.length) save({ ...latest.current, sceneFresh: [] }); setSheet(null); }}>
          {(() => { const st = Object.values(SCENES).filter((v) => v.stars != null); const nx = st.filter((v) => v.stars > s.stars).sort((a, b) => a.stars - b.stars)[0]; const from = Math.max(...st.filter((v) => v.stars <= s.stars).map((v) => v.stars));
            return nx ? <><div className="ham-bowl-head"><b>下一個：{nx.name}</b><span>再 <Star /> {nx.stars - s.stars}</span></div><div className="ham-meter-line"><i style={{ width: `${((s.stars - from) / (nx.stars - from)) * 100}%` }} /></div></> : null; })()}
          {[['用星星解鎖', (v) => v.stars != null], ['收齊整套家具', (v) => v.set], ['神話自選', (v) => v.myth]].map(([label, is]) => (
            <section key={label}>
              <h4 className="ham-h4">{label}</h4>
              <div className="ham-grid three">
                {Object.entries(SCENES).filter(([, v]) => is(v)).map(([k, v]) => {
                  const locked = !sceneOpen(s, k);
                  return (
                    <button key={k} type="button" className={s.scene === k ? 'own' : ''} onClick={() => { if (tryDo((x) => setScene(x, k))) setSheet(null); }}>
                      <div className="ham-scene" style={{ backgroundImage: `url(${img(v.day)})`, opacity: locked ? 0.45 : 1 }} />
                      {s.sceneFresh.includes(k) && <i className="ham-new">NEW</i>}
                      <b>{v.name}</b>{!locked ? <span>{s.scene === k ? '現在' : ' '}</span> : v.stars != null ? <span className="ham-price"><Star />{v.stars}</span> : <span>{v.set ? THEMES[v.set].name : '抽獎'}</span>}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </Sheet>
      )}
      {sheet === 'profile' && <ProfileSheet s={s} today={today} tryDo={tryDo} go={(k) => setSheet(k)} onClose={() => setSheet(null)} />}
      {sheet === 'badges' && (
        <BadgeSheet s={s} days={days} tryDo={tryDo} save={save} latest={latest} onClose={() => setSheet(null)} />
      )}
    </div>
  );
}

function BadgeSheet({ s, days, tryDo, save, latest, onClose }) {
  const { toast } = useHam();
  const list = badgeSeries(s, days);
  const got = list.reduce((a, b) => a + b.steps.filter((x) => x.claimed).length, 0);
  const all = list.reduce((a, b) => a + b.steps.length, 0);
  const ready = list.reduce((a, b) => a + b.ready, 0);
  const claimAll = () => { try { const r = claimAllBadges(latest.current, days); save(r.s); toast(`領了 ${r.n} 個成就`, { icon: 'icon_trophy', gain: r.reward }); } catch (e) { toast(e.message); } };
  const num = (n) => (Number.isInteger(n) ? n : Number(n.toFixed(2)));
  return (
    <Sheet title="成就" onClose={onClose}>
      <div className="ham-ach-top">
        <img src={img('icon_trophy')} alt="" />
        <div><b>{got}<small>／{all}</small></b><div className="ham-meter-line"><i style={{ width: `${(got / all) * 100}%` }} /></div></div>
        <button type="button" className="btn primary" disabled={!ready} onClick={claimAll}>{ready ? `全部領取（${ready}）` : '全部領取'}</button>
      </div>
      {Object.entries(BADGE_GROUPS).map(([g, name]) => {
        const rows = list.filter((b) => b.group === g).sort((a, b) => (b.ready > 0) - (a.ready > 0) || a.finished - b.finished);
        return (
          <section key={g} className="ham-ach-group">
            <h3>{name}<span>{rows.reduce((a, b) => a + b.steps.filter((x) => x.claimed).length, 0)}／{rows.reduce((a, b) => a + b.steps.length, 0)}</span></h3>
            {g === 'food' && (
              <div className="ham-dex">
                {Object.keys(FOODS).map((k) => <img key={k} src={img(`food_${k}`)} alt={FOODS[k].name} title={FOODS[k].name} className={s.ate?.[k] ? '' : 'no'} />)}
              </div>
            )}
            {rows.map((b) => (
              <div key={b.key} className={`ham-ach${b.finished ? ' fin' : ''}${b.ready ? ' ready' : ''}`}>
                <div className="pic"><img src={b.key === 'fur' ? imgFur('a_idle_1', 'peach') : img(b.icon)} alt="" /></div>
                <div className="mid">
                  <div className="nm"><b>{b.name}</b><span className="dots">{b.steps.map((x) => <i key={x.id} className={x.claimed ? 'on' : x.done ? 'half' : ''} />)}</span></div>
                  <div className="tx">{b.text}　{b.low ? <>{b.value || '—'}{b.finished ? ` ${b.unit}` : `／${b.cur.goal} ${b.unit}內`}</> : <>{num(b.value)}{b.finished ? '' : `／${b.cur.goal}`} {b.unit}</>}</div>
                  <div className="ham-meter-line"><i style={{ width: `${b.finished ? 100 : Math.min(100, (b.low ? (b.value ? b.cur.goal / b.value : 0) : b.value / b.cur.goal) * 100)}%` }} /></div>
                </div>
                {b.finished ? <span className="ok">完成</span> : (
                  <div className="end">
                    <span className="rw"><Gain g={b.cur.reward} /></span>
                    {b.cur.done && <button type="button" className="btn small primary" onClick={() => tryDo((x) => claimBadge(x, b.cur.id, days), { text: b.cur.title, icon: 'icon_trophy', gain: b.cur.reward })}>領取</button>}
                  </div>
                )}
              </div>
            ))}
          </section>
        );
      })}
    </Sheet>
  );
}

/** 神話：自己選月光星河的兩件家具、場景或毛色。先點來看，按確定才算數 */
function MythPicker({ s, tryDo }) {
  const left = mythLeft(s);
  const [k0, setK] = useState(null);
  const cur = left.find((x) => x.kind + x.key === k0) ?? left[0];
  if (!cur) return null;
  const infoOf = (x) => ({ scene: SCENES, fur: FUR_PAIRS, pair: MYTH_PAIRS, big: BIG }[x.kind][x.key]);
  const name = infoOf(cur).name;
  const newFur = cur.kind === 'fur' ? FUR_PAIRS[cur.key].keys.find((k) => !s.furs?.[k]) : null;
  const Pic = ({ x, big }) => (x.kind === 'pair' ? <span className={`duo${big ? ' big' : ''}`}>{MYTH_PAIRS[x.key].keys.map((k) => <img key={k} src={img(k)} alt="" />)}</span> : x.kind === 'fur' ? <span className={`duo${big ? ' big' : ''}`}>{FUR_PAIRS[x.key].keys.map((k) => <img key={k} src={imgFur('a_idle_1', k)} alt="" />)}</span> : x.kind === 'big' ? <img className={big ? 'big' : ''} src={img(`big_${x.key}`)} alt="" /> : x.kind === 'scene' ? <i className={`sc${big ? ' big' : ''}`} style={{ backgroundImage: bgCss(SCENES[x.key]) }}>{big && <LiveScene scene={x.key} img={img} py={0} />}</i> : <img className={big ? 'big' : ''} src={imgFur('a_idle_1', x.key)} alt="" />);
  const pick = () => (cur.kind === 'pair' ? tryDo((x) => choosePair(x, cur.key), { text: '收進布置了', icon: MYTH_PAIRS[cur.key].keys[0], sub: left.filter((x) => x.kind === 'pair').length === 1 ? `收齊月光星河！場景多了「${SCENES.galaxy.name}」` : name })
    : cur.kind === 'big' ? tryDo((x) => chooseBig(x, cur.key), { text: name, icon: `big_${cur.key}`, sub: '收在布置的「大型」裡' })
    : cur.kind === 'scene'
    ? tryDo((x) => chooseScene(x, cur.key), { text: `來到${name}`, icon: 'icon_scene' })
    : tryDo((x) => chooseFur(x, cur.key), { text: `拿到${name}`, icon: furFile('a_idle_1', newFur), sub: isReady(newFur) ? '點名字可以換' : '正在準備，好了自動換上' }));
  return (
    <div className="ham-furpick" style={{ '--tier': TIERS.myth.color }}>
      <span className="ham-tier-tag">神話</span>
      <b>{cur.kind === 'pair' ? '月光星河，一次選兩件' : cur.kind === 'fur' ? '毛色，一次選兩種' : name}{s.furPicks > 1 ? `（可以選 ${s.furPicks} 次）` : ''}</b>
      {Pic({ x: cur, big: true })}
      <button type="button" className="btn primary block" onClick={pick}>{cur.kind === 'pair' ? '就選這兩件' : cur.kind === 'fur' ? '就選這兩種' : `就選${name}`}</button>
      {[['pair', '月光星河'], ['big', '大型家具'], ['scene', '場景'], ['fur', '毛色']].map(([kind, label]) => { const list = left.filter((x) => x.kind === kind); return list.length > 0 && (
        <section key={kind}>
          <h4 className="ham-h4">{label}</h4>
          <div className="row">
            {list.map((x) => <button key={x.key} type="button" className={x === cur ? 'on' : ''} onClick={(e) => { setK(x.kind + x.key); e.currentTarget.closest('.ham-furpick').scrollIntoView({ block: 'start', behavior: 'smooth' }); }}>{Pic({ x })}<span>{infoOf(x).short ?? infoOf(x).name}</span></button>)}
          </div>
        </section>
      ); })}
    </div>
  );
}

/** 左上角三個狀態：圓圈是剩多少，低了變紅 */
const NEED_NAME = { full: '飽足', water: '水', clean: '乾淨' };
const NEED_ICON = {
  full: <img src={img('food_strawberry')} alt="" />,
  water: <svg viewBox="0 0 24 24"><path d="M12 2.5c3.6 4.6 6.5 7.9 6.5 11.9a6.5 6.5 0 0 1-13 0c0-4 2.900-7.300 6.500-11.900Z" fill="#8fd0f5" stroke="#6b4a3a" strokeWidth="1.8" strokeLinejoin="round" /><path d="M8.600 14.600a3.600 3.600 0 0 0 2.600 3.300" fill="none" stroke="#fff" strokeWidth="1.700" strokeLinecap="round" /></svg>,
  clean: <svg viewBox="0 0 24 24"><path d="M10 4c1 5 2.800 6.800 7.800 7.800-5 1-6.800 2.800-7.800 7.800-1-5-2.800-6.800-7.800-7.800C7.200 10.800 9 9 10 4Z" fill="#ffe08a" stroke="#6b4a3a" strokeWidth="1.700" strokeLinejoin="round" /><path d="M18.500 2.500c.4 2 1.100 2.700 3 3.100-1.900.4-2.600 1.100-3 3.100-.4-2-1.100-2.700-3-3.100 1.900-.4 2.600-1.100 3-3.100Z" fill="#fff6d6" stroke="#6b4a3a" strokeWidth="1.300" strokeLinejoin="round" /></svg>,
};

/** 整套擺齊的特效（說明文字在 THEMES.fx）。位置固定寫死，不用每次重算 */
const FX_SHAPE = {
  berry: <><path d="M10 1C15 4 18 9 15 14c-2 4-8 4-10 0C2 9 5 4 10 1Z" fill="#ffc4d1" stroke="#e58fa4" strokeWidth="1" /><path d="M10 5v7" stroke="#f2a3b5" strokeWidth="1" strokeLinecap="round" /></>,
  moon: <path d="M10 1c1 6 3 8 9 9-6 1-8 3-9 9-1-6-3-8-9-9 6-1 8-3 9-9Z" fill="#fffbe0" stroke="#e0a23a" strokeWidth="1.4" strokeLinejoin="round" />,
  acorn: <><path d="M10 1c5 3 7 7 5 12-1 2-3 3-5 3s-4-1-5-3C3 8 5 4 10 1Z" fill="#e39a4b" stroke="#a8622a" strokeWidth="1" /><path d="M10 5v14M10 9l3-2M10 12l-3-2" stroke="#a8622a" strokeWidth="1" strokeLinecap="round" fill="none" /></>,
  gem: <path d="M10 1c.8 5.600 3.400 8.200 9 9-5.600.8-8.200 3.400-9 9-.8-5.600-3.400-8.200-9-9 5.600-.8 8.200-3.400 9-9Z" fill="#ffd95e" stroke="#b07a1e" strokeWidth="1.300" strokeLinejoin="round" />,
  galaxy: <path d="M10 1.500 12.400 7l5.900.5-4.500 3.900 1.400 5.800L10 14.100l-5.200 3.100 1.400-5.800L1.700 7.500 7.600 7Z" fill="#ffe08a" stroke="#8fa6cf" strokeWidth="1.300" strokeLinejoin="round" />,
  cake: <><path d="M10 18.500C5.500 16 3 11.500 3.700 8.300 4.300 5.800 7.200 5.300 10 6.500c2.800-1.200 5.700-.7 6.300 1.800.7 3.200-1.800 7.700-6.300 10.200Z" fill="#f2697c" stroke="#a8404f" strokeWidth="1" /><path d="M10 6.800 6.300 5l2.300-1L10 1.800 11.400 4l2.300 1Z" fill="#a5bf6d" stroke="#6f8a3f" strokeWidth=".9" strokeLinejoin="round" /><path d="M7.500 10v1M12.500 10v1M10 13v1" stroke="#fff3c9" strokeWidth="1.200" strokeLinecap="round" /></>,
  shell: <><circle cx="10" cy="10" r="7.500" fill="#dff4fb" fillOpacity=".55" stroke="#7fc0d8" strokeWidth="1.200" /><path d="M6.200 8.800A4.500 4.500 0 0 1 9 6" stroke="#fff" strokeWidth="1.700" strokeLinecap="round" fill="none" /></>,
  sakura: <path d="M10 18.500C5.500 15.500 3.500 11 5 6.500 5.800 4 7.500 2.500 8.800 1.800L10 4l1.200-2.200C12.500 2.500 14.200 4 15 6.500c1.500 4.500-.5 9-5 12Z" fill="#ffd3df" stroke="#e892aa" strokeWidth="1" strokeLinejoin="round" />,
  forest: <><circle cx="10" cy="10" r="8.500" fill="#fff2a0" fillOpacity=".35" /><circle cx="10" cy="10" r="4" fill="#fff6bf" stroke="#d9b63e" strokeWidth="1" /></>,
  cloud: <path d="M5 15.500a3.700 3.700 0 0 1-.3-7.400A5 5 0 0 1 14 6.700a4.500 4.500 0 0 1 1.200 8.800Z" fill="#fff" stroke="#9fbfe4" strokeWidth="1.200" strokeLinejoin="round" />,
};
Object.assign(FX_SHAPE, {
  xmas: <g fill="none" stroke="#fff" strokeWidth="1.900" strokeLinecap="round"><g stroke="#8fb9dc" strokeWidth="3.200"><path d="M10 2v16M3.100 6l13.800 8M16.900 6 3.100 14" /></g><path d="M10 2v16M3.100 6l13.800 8M16.900 6 3.100 14M8 3.600l2 1.800 2-1.800M8 16.400l2-1.800 2 1.800" /></g>,
  cny: <path d="M4 5.500 13 2l4 8.500L8 18Z" fill="#ffd257" stroke="#c4841d" strokeWidth="1.200" strokeLinejoin="round" />,
  mooncake: <><g fill="#ffcf4a" stroke="#cf8f1f" strokeWidth="1"><ellipse cx="10" cy="5.200" rx="2.900" ry="3.700" /><ellipse cx="10" cy="14.800" rx="2.900" ry="3.700" /><ellipse cx="5.200" cy="10" rx="3.700" ry="2.900" /><ellipse cx="14.800" cy="10" rx="3.700" ry="2.900" /></g><circle cx="10" cy="10" r="2" fill="#fff0b3" stroke="#cf8f1f" strokeWidth=".8" /></>,
  halloween: <path d="M10 7.200c.5-1 .8-1.600 1.200-2.200l.9 1.500c2.500-1.700 5-1.700 7.400.2-1.500.6-2.200 1.900-2.200 3.700-1.500-.7-2.900-.4-3.900.8-1-.6-2.400.1-3.400 2.500-1-2.400-2.400-3.100-3.400-2.500-1-1.200-2.400-1.500-3.900-.8 0-1.800-.7-3.100-2.200-3.700 2.400-1.900 4.900-1.900 7.400-.2L8.800 5c.4.600.7 1.200 1.200 2.200Z" fill="#7a5a9e" stroke="#4a3566" strokeWidth=".9" strokeLinejoin="round" />,
});
const FX_TWINKLE = new Set(['moon', 'galaxy', 'forest', 'gem']); // 原地一閃一閃，其他的往下飄（泡泡往上）
const FX_AT = [[6, 0, 13], [18, 5.5, 16], [29, 9, 14], [41, 2.5, 17], [52, 11, 15], [63, 7, 13], [74, 1.2, 16], [85, 8.2, 14], [94, 4, 17]];
const FX_STAR = [[8, 22], [22, 31], [35, 16], [50, 27], [64, 36], [90, 19], [14, 58], [46, 50], [83, 62], [60, 74]];
function ThemeFx({ theme }) {
  if (!theme) return null;
  return (
    <div className={`ham-fx ${theme}`} aria-hidden="true">
      {FX_TWINKLE.has(theme)
        ? FX_STAR.map(([x, y], i) => <svg key={i} viewBox="0 0 20 20" style={{ left: `${x}%`, top: `${y}%`, width: `${4.5 + (i % 3) * 1.2}%`, animationDelay: `${-(i * 1.7)}s`, animationDuration: `${4 + (i % 4)}s` }}>{FX_SHAPE[theme]}</svg>)
        : FX_AT.map(([x, d, t], i) => <div key={i} style={{ left: `${x}%`, width: `${4.4 + (i % 3) * 0.8}%`, animationDelay: `${-d}s`, animationDuration: `${t}s` }}><svg viewBox="0 0 20 20" style={{ animationDuration: `${3 + (i % 3)}s` }}>{FX_SHAPE[theme]}</svg></div>)}
    </div>
  );
}

const Star = () => <img className="ham-ico" src={rawImg('icon_star')} alt="星星" />;
const QUEST_ICON = { name: 'hamster_front', feed: 'icon_feed', pet: 'hamster_t_idle', clean: 'floor_sandbath', wheel: 'wheel_1', game: 'floor_blocks', hide: 'tunnel_1', fav: 'food_strawberry', sign3: 'icon_signin' };
const TASK_ICON = { daily: 'icon_tasks', three: 'icon_album', cats: 'icon_shop', confirm: 'icon_feed', morning: 'icon_star', clear: 'icon_signin', week: 'icon_signin', month: 'icon_album', streak: 'stamp_paw', total: 'icon_trophy' };
/** 一列：圖、名字、進度、獎勵（任務用，樣子跟成就一樣） */
function Row({ icon, name, text, pct, gain, got, ready, onClaim }) {
  return (
    <div className={`ham-ach${got ? ' fin' : ''}${ready ? ' ready' : ''}`}>
      <div className="pic"><img src={img(icon)} alt="" /></div>
      <div className="mid">
        <div className="nm"><b>{name}</b></div>
        {text && <div className="tx">{text}</div>}
        {pct != null && <div className="ham-meter-line"><i style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>}
      </div>
      <div className="end"><span className="rw row"><Gain g={gain} /></span>{got ? <span className="ham-check" aria-label="已入帳">✓</span> : onClaim && <button type="button" className="btn small primary" onClick={onClaim}>領取</button>}</div>
    </div>
  );
}
/** 食物的效果：飽足＋特性（補水、耐餓） */
const FoodInfo = ({ k, full = FOODS[k].full }) => <>飽 {full}{FOOD_KIND[k] === 'veg' ? ' · 補水' : FOOD_KIND[k] === 'meat' ? ' · 耐餓' : ''}</>;
const HamEmpty = ({ pose, text, btn, onClick }) => <div className="ham-empty"><img src={img(pose)} alt="" /><b>{text}</b>{btn && <button type="button" className="btn primary" onClick={onClick}>{btn}</button>}</div>;

/** 點名字：倉鼠的資料。改名、換毛色、個性、日記都在這 */
function ProfileSheet({ s, today, tryDo, go: open, onClose }) {
  const [name, setName] = useState(s.name);
  const fresh = useRef(new Set(s.fresh)).current;
  useEffect(() => () => { if ([...fresh].some((k) => k.startsWith('hat_'))) tryDo((x) => ({ ...x, fresh: x.fresh.filter((k) => !k.startsWith('hat_')) })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const rename = () => { const n = name.trim().slice(0, 12); if (n && n !== s.name) tryDo((x) => ({ ...x, name: n }), { text: `以後就叫${n}`, icon: 'hamster_front' }); else setName(s.name); };
  const dates = Object.keys(s.diary).sort().reverse().slice(0, 30);
  return (
    <Sheet title={`${s.name}的資料`} onClose={() => { rename(); onClose(); }}>
      <div className="ham-id">
        <span className="ham-body"><img src={s.fur ? imgFur('a_idle_1', s.fur) : rawImg('a_idle_1')} alt="" /><Hat name="a_idle_1" hat={s.hat} img={img} /></span>
        <div>
          <input className="ham-rename" aria-label="名字" maxLength={12} value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <p><span>{s.trait}</span><span>最愛 {s.favKnown ? FOODS[s.fav].name : '？'}</span></p>
        </div>
      </div>
      <div className="ham-diary-top">
        <div><b>{daysTogether(s, today)}</b><span>在一起（天）</span></div>
        <div><b>{(s.run.day === today ? s.run.today : 0).toFixed(1)}</b><span>今天跑（公里）</span></div>
        <div><b>{s.run.km.toFixed(1)}</b><span>總共跑（公里）</span></div>
      </div>
      <section className="ham-ach-group">
        <h3>頭飾<span>{Object.values(s.hats).filter(Boolean).length}／{Object.keys(HATS).length}</span></h3>
        <div className="ham-furs">
          {[null, ...Object.keys(HATS).sort((a, b) => !!s.hats[b] - !!s.hats[a])].map((k) => {
            const own = !k || s.hats[k]; const on = s.hat === k;
            return (
              <button key={k ?? 'none'} type="button" className={`${on ? 'on' : ''}${own ? '' : ' lock'}`} aria-pressed={on}
                onClick={() => (own ? !on && tryDo((x) => wearHat(x, k), { text: k ? `戴上${HATS[k].name}` : '拿下來了', icon: k ? `hat_${k}` : 'hamster_front' }) : open('gacha'))}>
                {k ? <img src={img(`hat_${k}`)} alt="" /> : <span className="ham-nohat">✕</span>}<span>{k ? HATS[k].name : '不戴'}</span>{!own && <em style={{ background: TIERS[HATS[k].tier].color }}>{TIERS[HATS[k].tier].name}</em>}
                {fresh.has(`hat_${k}`) && <i className="ham-new">NEW</i>}
              </button>
            );
          })}
        </div>
      </section>
      <section className="ham-ach-group">
        <h3>毛色<span>{Object.values(s.furs ?? {}).filter(Boolean).length}／{Object.keys(FURS).length}</span></h3>
        {s.furPicks > 0 && <MythPicker s={s} tryDo={tryDo} />}
        <div className="ham-furs">
          {[null, ...Object.keys(FURS)].map((k) => {
            const own = !k || s.furs?.[k]; const on = (s.fur ?? null) === k;
            return (
              <button key={k ?? 'base'} type="button" className={`${on ? 'on' : ''}${own ? '' : ' lock'}`} aria-pressed={on}
                onClick={() => (own ? !on && tryDo((x) => setFur(x, k), { text: k ? FURS[k].name : '銀狐', icon: k ? furFile('a_idle_1', k) : rawImg('a_idle_1'), sub: k && !isReady(k) ? '正在準備，好了自動換上' : undefined }) : open('gacha'))}>
                <img src={k ? imgFur('a_idle_1', k) : rawImg('a_idle_1')} alt="" /><span>{k ? FURS[k].name : '銀狐'}</span>{!own && <em style={{ background: TIERS.myth.color }}>神話</em>}
              </button>
            );
          })}
        </div>
      </section>
      <section className="ham-ach-group">
        <h3>日記</h3>
        {dates.map((d) => <div key={d} className="ham-diary-row"><b>{d === today ? '今天' : `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`}</b><span>{diaryLine(s.diary[d])}</span></div>)}
        {!dates.length && <div className="ham-diary-row"><span>第一篇還沒寫</span></div>}
      </section>
    </Sheet>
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
              <img src={img(d === 7 ? (got ? 'gift_open' : 'gift_closed') : 'icon_coin')} alt="" />
              <div className="small"><b>{r.seeds}</b>{r.tickets || r.food ? <span className="plus">{r.tickets ? <img src={img('capsule_gold')} alt="抽獎券" /> : null}{r.food ? <img src={img(`food_${r.food[0]}`)} alt="點心" /> : null}</span> : null}</div>
              {got && d !== 7 && <img className="ham-paw" src={img('stamp_paw')} alt="" />}
            </div>
          );
        })}
      </div>
      <div className="ham-sign-foot"><span>累積簽到 <b>{s.signin.total}</b> 天</span><span>補簽卡 <b>{s.signin.cards}</b> 張</span></div>
      <p className="ham-tip">打開 app 就會自動簽到，漏一天會用補簽卡接上</p>
    </Sheet>
  );
}

const SHOWN = 5; // 每一級先露出幾件
function GachaSheet({ s: live, save, latest, tryDo, go: open, onClose }) {
  const { toast } = useHam();
  const [prize, setPrize] = useState(null);
  const [before, setBefore] = useState(null); const s = before ?? live; const spin = !!before; // 抽的當下就存好；轉的時候畫面先停在抽之前
  const [put, setPut] = useState(false);
  const [ball, setBall] = useState('secret'); // 先是看不出來的鎖球，再變成那一級的扭蛋
  const poolNow = useMemo(() => drawPool(s, ART), [s]);
  const want = wantOf(s); const counts = tierCounts(s);
  const [more, setMore] = useState(null); const [at, setAt] = useState(null); // 展開哪一級、點了哪一件
  const missing = useMemo(() => { // 每一級還沒有的，正在收的那套排前面
    const c = catalogOf(s); const groups = [...c.set.sort((a, b) => (b.th === want) - (a.th === want)), ...c.big, ...c.scene, ...c.look, ...c.deco];
    return Object.fromEntries(['myth', 'legend', 'epic', 'rare'].map((t) => [t, groups.map((g) => ({ ...g, list: g.list.filter((x) => x.draw === t && !x.own) })).filter((g) => g.list.length)]));
  }, [s, want]);
  const picked = at && Object.values(missing).flat().flatMap((g) => g.list).find((x) => x.kind === at.kind && x.k === at.k);
  const series = useMemo(() => { const c = catalogOf(s); return [...c.set, ...c.look].map((g) => ({ ...g, title: g.id === 'hat' ? '傳說頭飾' : g.title, list: g.list.filter((x) => x.draw === 'legend') })).filter((g) => g.list.length); }, [s]); // 可以指定的系列
  const wanted = series.find((g) => g.id === want); const got = (g) => g.list.filter((x) => x.own).length;
  const [choose, setChoose] = useState(false);
  const go1 = (useTicket) => {
    try {
      const r = draw(latest.current, { useTicket, availableArt: ART });
      setBall('secret'); setTimeout(() => setBall(r.prize.tier), 650);
      setBefore(latest.current); save(r.s); setPrize(null); setPut(false);
      setTimeout(() => { setPrize(r.prize); setBefore(null); }, 1350);
    } catch (e) { toast(e.message); }
  };
  return (
    <Sheet title="抽獎" onClose={onClose}>
      <div className={`ham-gacha${spin ? ' spin' : ''}`}>
        {spin ? <img key={ball} className={`ham-cap${ball === 'secret' ? '' : ' open'}`} src={img(`ball_${ball}`)} alt="" /> : s.furPicks > 0 && (!prize || prize.kind === 'fur') ? <MythPicker s={s} tryDo={tryDo} /> : prize && prize.kind !== 'fur' ? (
          <div className={`ham-prize tier-${prize.tier}`} style={{ '--tier': TIERS[prize.tier]?.color }}>
            <span className="ham-tier-tag">{TIERS[prize.tier]?.name}</span>
            <span className="ham-fr big" style={{ '--fr': `url(${img(`frame_${prize.tier}`)})` }}><img src={img(prize.kind === 'seeds' ? 'icon_coin' : prize.kind === 'food' ? `food_${prize.key}` : prize.kind === 'card' ? 'icon_signin' : prize.kind === 'hat' ? `hat_${prize.key}` : prize.kind === 'deco' ? decoImg(prize.key) : prize.key)} alt="" /></span>
            <b>{prize.label}</b>
            {prize.kind === 'rare' && setDone(s, GEM) && <span className="ham-setdone">收齊{GEM_SET.name}！</span>}
            {isLegendSet(prize.theme) && setDone(s, prize.theme) && <span className="ham-setdone">收齊{THEMES[prize.theme].name}！場景多了「{SCENES[THEMES[prize.theme].scene].name}」</span>}
            {['deco', 'rare', 'themed', 'hat'].includes(prize.kind) && (put
              ? <span className="ham-owned">{prize.kind === 'hat' ? '✓ 戴上了' : '✓ 擺進房間了'}</span>
              : <><span className="small muted">{prize.kind === 'hat' ? '點名字可以換' : '收進布置了'}</span><button type="button" className="btn small" onClick={() => { if (tryDo((x) => placePrize(x, prize))) setPut(true); }}>{prize.kind === 'hat' ? '戴上' : '擺出來'}</button></>)}
          </div>
        ) : <img className="ham-machine" src={img('gacha_machine')} alt="" />}
      </div>
      <div className="grid2" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginTop: 12 }}>
        <button className="btn primary" disabled={spin} onClick={() => go1(false)}><img className="ham-ico" src={img('icon_coin')} alt="瓜子" />{DRAW_COST} 抽一次</button>
        <button className="btn" disabled={spin || s.tickets < 1} onClick={() => go1(true)}><img className="ham-ico" src={img('capsule_gold')} alt="抽獎券" />用券抽（{s.tickets}）</button>
      </div>
      <div className="ham-pities">
        {[
          poolNow.some((p) => p.kind === 'fur') && ['myth', (() => { const x = mythLeft(s)[0]; return x.kind === 'pair' ? img(MYTH_PAIRS[x.key].keys[0]) : x.kind === 'scene' ? img('icon_scene') : x.kind === 'big' ? img(`big_${x.key}`) : imgFur('a_idle_1', FUR_PAIRS[x.key].keys[0]); })(), s.stats.sinceMyth ?? 0, MYTH_PITY],
          missing.legend.length > 0 && ['legend', (wanted?.list.find((x) => !x.own) ?? missing.legend[0].list[0]).src, s.stats.sinceRare, PITY],
        ].filter(Boolean).map(([t, icon, n, max]) => (
          <div key={t} className="ham-pity" style={{ '--tier': TIERS[t].color, '--p': `${Math.max(2, (n / max) * 100)}%` }}>
            <span className="ring"><img src={icon} alt="" /></span>
            <span><b>{TIERS[t].name}</b><small>{max - n > 1 ? <>再 <em>{max - n}</em> 抽必出</> : '下一抽必出'}</small></span>
          </div>
        ))}
      </div>
      {missing.legend.length > 0 && (
        <button type="button" className="ham-want" disabled={spin} onClick={() => setChoose(true)}>
          <i>{wanted ? <img src={wanted.list[0].src} alt="" /> : '？'}</i><span><small>指定的傳說系列</small><b>{wanted ? <>{wanted.title}<u>{got(wanted)}／{wanted.list.length}</u></> : '選一個想收的系列'}</b><small>抽到傳說，{WANT * 10} 成是這個系列</small></span><em>{wanted ? '換系列' : '去選'}</em>
        </button>
      )}
      <div className="ham-odds">
        {Object.entries(TIERS).map(([tier, t]) => {
          const [n, all] = counts[tier] ?? []; const miss = missing[tier] ?? []; const flat = miss.flatMap((g) => g.list); const on = more === tier;
          return (
            <div key={tier} className={on ? 'on' : ''} style={{ '--tier': t.color }}>
              <button type="button" className="head" disabled={!flat.length} aria-expanded={flat.length ? on : undefined} onClick={() => setMore(on ? null : tier)}>
                <img className="ball" src={img(`ball_${tier}`)} alt="" />
                <span className="mid">
                  <span className="top"><b>{t.name}</b>{all && <em>{n}／{all}{flat.length > 0 && `，還缺 ${all - n}`}</em>}<strong>{RATES[tier]}%</strong></span>
                  {flat.length > 0 ? <span className="miss">{flat.slice(0, SHOWN).map((x) => <i key={x.kind + x.k} className={x.sc ? 'sc' : ''}><img src={x.src} alt="" /></i>)}{flat.length > SHOWN && <u>+{flat.length - SHOWN}</u>}<s>{on ? '收起' : '看全部'}</s></span>
                    : <small>{t.plus ? `收齊了，還會出${t.plus}` : all ? `收齊了，改給${poolNow.find((p) => p.tier === tier)?.label ?? '瓜子福袋'}` : t.has}</small>}
                </span>
              </button>
              {on && t.plus && <p className="ham-tip" style={{ margin: '0 12px 8px', textAlign: 'left' }}>這一級還會出{t.plus}</p>}
              {on && miss.map((g) => <section key={g.id}><h4 className="ham-h4"><span>{g.title}<span className="n">還缺 {g.list.length} 件</span></span></h4><Tiles list={g.list} shade={false} onPick={setAt} /></section>)}
            </div>
          );
        })}
      </div>
      <p className="ham-tip" style={{ margin: '8px 4px 0', textAlign: 'left' }}>機率固定，收藏品不會重複。神話抽到自己選</p>
      <button type="button" className="ham-linkrow" style={{ marginTop: 10 }} onClick={() => open('album')}><img src={img('icon_album')} alt="" /><span><b>圖鑑</b><small>全部收藏和收集方法</small></span><em>›</em></button>
      {choose && (
        <Sheet title="指定傳說系列" onClose={() => setChoose(false)}>
          <p className="ham-tip" style={{ margin: '0 4px 10px', textAlign: 'left' }}>抽到傳說時，{WANT * 10} 成是你指定的系列，隨時可以換</p>
          {series.map((g) => { const on = g.id === want; const n = got(g); const done = n === g.list.length; return (
            <button key={g.id} type="button" className={`ham-series${on ? ' on' : ''}`} disabled={done} aria-pressed={on} onClick={() => { if (tryDo((y) => setWant(y, g.id), { text: `指定${g.title}`, icon: idOf(g.list[0]), sub: `抽到傳說，${WANT * 10} 成是這個系列` })) setChoose(false); }}>
              <span className="top"><b>{g.title}</b><small>{n}／{g.list.length}</small><em>{done ? '收齊了' : on ? '✓ 指定中' : '指定'}</em></span>
              <span className="pics">{g.list.map((x) => <img key={x.k} className={x.own ? '' : 'no'} loading="lazy" src={x.src} alt={x.name} />)}</span>
              {g.th && <small className="gift">收齊送{setGifts(g.th).join('、')}</small>}
            </button>
          ); })}
        </Sheet>
      )}
      {picked && <ItemSheet x={picked} s={s} tryDo={tryDo} onDraw={() => { setAt(null); setMore(null); setTimeout(() => document.querySelector('.ham-gacha')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60); }} onClose={() => setAt(null)} />}
    </Sheet>
  );
}

const daysLeft = (today, end) => Math.max(1, Math.round((Date.parse(`${end}T12:00:00`) - Date.parse(`${today}T12:00:00`)) / 864e5) + 1);
function LimitedSheet({ s, today, tryDo, onClose }) {
  const { ends, items, week, festival, festEnds } = limitedOfWeek(today); const set = festSet(festival);
  const bought = s.limited.week === week ? s.limited.bought : [];
  return (
    <Sheet title="限定商店" onClose={onClose}>
      {festival ? (
        <>
          <div className="ham-sec">{festival.name}<span className="ham-timer">還有 {daysLeft(today, festEnds)} 天</span></div>
          {set && (
            <div className="ham-festset">
              <div className="top"><b>{THEMES[set].name}</b><span>{setCount(s, set)}／{Object.keys(FEST_PRICE).length} 件，擺齊會{THEMES[set].fx}</span></div>
              <div className="ham-grid four">
                {Object.entries(FEST_PRICE).map(([p, price]) => { const k = `${p}_${set}`; const own = !!s.themed?.[k]; const name = themedName(p, set); return (
                  <button key={k} type="button" className={own ? 'own' : ''} disabled={own} onClick={() => tryDo((x) => buyFestPiece(x, p, today), { text: name, icon: k, sub: setCount(s, set) === 7 ? '整套收齊了！到「布置 › 整套」換上' : '收進布置了' })}>
                    <img src={img(k)} alt="" /><b>{name.replace(THEMES[set].name, '')}</b>
                    {own ? <span className="ham-owned">✓ 有了</span> : <span className="ham-price"><img src={img('icon_coin')} alt="" />{price}</span>}
                  </button>
                ); })}
              </div>
            </div>
          )}
          <div className="ham-grid three" style={{ marginBottom: 14 }}>
            {Object.entries(festival.items).map(([k, it]) => {
              const own = !!s.decos[k];
              return (
                <button key={k} type="button" className={own ? 'own' : ''} disabled={own} onClick={() => tryDo((x) => buyFestival(x, k, today), { text: it.name, icon: k, sub: '擺進房間了' })}>
                  <img src={img(k)} alt="" /><b>{it.name}</b>
                  {own ? <span className="ham-owned">✓ 有了</span> : <span className="ham-price"><img src={img('icon_coin')} alt="" />{it.price}</span>}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      <div className="ham-sec">本週<span className="ham-timer">還有 {daysLeft(today, ends)} 天</span></div>
      <div className="list">
        {items.map((it) => (
          <div key={it.id} className="item">
            <img src={img(LIMITED_ICON[it.id] ?? 'gift_closed')} alt="" style={{ width: 44, height: 44, marginRight: 10 }} />
            <div className="main"><div className="title">{it.name}</div><div className="sub">{it.desc}</div></div>
            <button className="btn small primary" disabled={bought.includes(it.id)} onClick={() => tryDo((x) => buyLimited(x, it.id, today), { text: it.name, icon: LIMITED_ICON[it.id] ?? 'gift_open', sub: '放進背包了' })}>
              {bought.includes(it.id) ? '已買' : <span className="ham-price" style={{ color: 'inherit' }}><img src={img('icon_coin')} alt="" />{it.price}</span>}
            </button>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/** 首頁小卡：倉鼠現在怎樣，有東西可以領就提醒 */
/** 還沒養倉鼠的人：首頁直接推薦（可以關掉，關了就不再出現） */
export function HamsterInvite({ pink = false }) {
  const { data, user, actions } = useLedger();
  if (user.device && !data.settings.promoSeen) return null; // 第一次打開會跳出來介紹，不用講兩次
  if (data.settings.hamster || data.settings.hamsterInviteOff || data.settings.homeShowHamster === false) return null;
  return (
    <div className={`ham-invite${pink ? ' pink' : ''}`}>
      <button type="button" className="ham-invite-main" onClick={() => go('hamster')}>
        <img src={img('a_idle_1')} alt="" />
        <span><b>養一隻倉鼠</b><small>每天記帳就能幫牠換瓜子、買家具</small></span>
        <em>去領養</em>
      </button>
      <button type="button" className="ham-invite-x" aria-label="不要" onClick={() => actions.updateSettings({ hamsterInviteOff: true }).catch(() => {})}>✕</button>
    </div>
  );
}

const HOME_ACTS = [['idle', 4], ['sleep', 3], ['wash', 1], ['dig', 1], ['stand', 1], ['cheeks', 1], ['eat', 1]];
const pickHomeAct = (not) => {
  const list = HOME_ACTS.filter(([k]) => k !== not);
  let r = Math.random() * list.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of list) { r -= w; if (r < 0) return k; }
  return 'idle';
};
export function HomeHamster() {
  const { data } = useLedger();
  const raw = data.settings.hamster;
  // 首頁的倉鼠：隨機做點事（趴著、睡、洗臉、挖木屑、站高高…），十來秒換一次
  const [homeAct, setHomeAct] = useState(() => pickHomeAct());
  useEffect(() => {
    const t = setTimeout(() => setHomeAct((a) => pickHomeAct(a)), homeAct === 'sleep' ? 20000 + Math.random() * 20000 : 8000 + Math.random() * 10000);
    return () => clearTimeout(t);
  }, [homeAct]);
  const step = useLoop(homeAct);
  useFur(raw?.fur);
  if (!raw || data.settings.homeShowHamster === false) return null;
  const s = runBowl(ensure(raw)).s; // 食盆有東西就會自己吃，首頁不要顯示成餓了
  const now = Date.now();
  const sad = moodOf(s, now) === 'sad';
  const bad = needsOf(s, now).find((n) => n.bad && n.key !== 'clean')?.key;
  // 餓了、沒水冒泡泡；有東西可以領亮紅點
  const todo = dropsNow(s, now) > 0 || sad || newScenes(s).length > 0 || s.sceneFresh.length > 0;
  return (
    <button type="button" className="ham-pet" aria-label={s.name} onClick={() => go('hamster')}>
      <img src={img(`a_${sad ? 'sad' : homeAct}_${OV_ORDER[step]}`)} alt="" /><Hat name={`a_${sad ? 'sad' : homeAct}_${OV_ORDER[step]}`} hat={s.hat} img={img} />
      {bad && <span className="ham-pet-bubble"><img src={img(bad === 'full' ? 'food_seed' : 'bottle_1')} alt="" /></span>}
      {todo && <em />}
    </button>
  );
}

function BowlSheet({ s, now, tryDo, onClose }) {
  const cap = bowlCap(s); const n = s.bowl.length; const hrs = bowlHours(s, now);
  const inBowl = [...new Set(s.bowl)].map((k) => [k, s.bowl.filter((x) => x === k).length]);
  const mine = Object.keys(FOODS).filter((k) => s.food[k] > 0);
  return (
    <Sheet title="食盆" onClose={onClose}>
      <div className="ham-bowl-head"><b>{n}／{cap} 份</b><span>{n ? `大約夠吃 ${hrs >= 48 ? `${Math.floor(hrs / 24)} 天` : `${Math.max(1, Math.round(hrs))} 小時`}` : '空的'}</span></div>
      <div className="ham-meter-line"><i style={{ width: `${Math.min(100, cap ? (n / cap) * 100 : 0)}%` }} /></div>
      {n > 0 && (
        <div className="ham-grid three" style={{ marginBottom: 12 }}>
          {inBowl.map(([k, c]) => <button key={k} type="button" aria-label={`拿回${FOODS[k].name}`} onClick={() => tryDo((x) => takeBowl(x, k))}><img src={img(`food_${k}`)} alt="" /><b>{FOODS[k].name} ×{c}</b><span>點一下拿回</span></button>)}
        </div>
      )}
      <div className="ham-bowl-btns">
        <button type="button" className="btn primary" disabled={n >= cap || !mine.length} onClick={() => tryDo((x) => fillBowl(x))}>自動放滿</button>
        <button type="button" className="btn" disabled={!n} onClick={() => tryDo((x) => takeBowl(x))}>全部拿回</button>
      </div>
      <div className="small muted" style={{ margin: '12px 4px 6px' }}>背包（點一下放一份）</div>
      <div className="ham-grid three">
        {mine.map((k) => <button key={k} type="button" disabled={n >= cap} onClick={() => tryDo((x) => putBowl(x, k))}><img src={img(`food_${k}`)} alt="" /><b>{FOODS[k].name}</b><i className="ham-own-n">{s.food[k]}</i><span className="ham-kind"><FoodInfo k={k} /></span></button>)}
      </div>
      {!mine.length && <HamEmpty pose="hamster_sad" text="背包空空的" />}
    </Sheet>
  );
}

function Shop({ s, tryDo, go: open, onClose }) {
  const [tab, setTab] = useState('food');
  return (
    <Sheet title="商店" onClose={onClose}>
      <Tabs value={tab} onChange={setTab} options={[['food', '食物', 'food_strawberry'], ['up', '升級', 'house_1']]}
        end={<><Gain g={{ seeds: s.seeds }} /><Gain g={{ stars: s.stars }} /></>} />
      {tab === 'food' && (
        <div className="ham-grid three">
          {Object.entries(FOODS).map(([k, f]) => (
            <button key={k} type="button" className={s.seeds < f.price ? 'poor' : ''} onClick={() => tryDo((x) => buyFood(x, k), { text: `${f.name} ×${(s.food[k] ?? 0) + 1}`, icon: `food_${k}` })}>
              <img src={img(`food_${k}`)} alt="" /><b>{f.name}</b><span className="ham-price"><img src={img('icon_coin')} alt="" />{f.price}</span>
              <span className="ham-kind"><FoodInfo k={k} /></span>{s.food[k] > 0 && <i className="ham-own-n">{s.food[k]}</i>}
            </button>
          ))}
        </div>
      )}
      {tab === 'up' && (
        <>
          {Object.entries(FURNITURE).map(([slot, f]) => {
            const lv = s.owned[slot] ?? 0; const next = f.tiers[lv]; const tx = LEVEL_TEXT[slot];
            const [price, stars] = next ?? []; const locked = next && s.stars < stars;
            return (
              <div key={slot} className="ham-up">
                <img src={img(slotImg(slot, s.placed[slot] || lv || 1))} alt="" />
                <div>
                  <b>{f.name}<span className="lv" aria-label={`${lv} 級`}>{[1, 2, 3].map((n) => <i key={n} className={n <= lv ? 'on' : ''} />)}</span></b>
                  {lv > 0 && <small>{tx[lv - 1]}</small>}
                  {next && <small className="nx">{lv > 0 ? '→ ' : ''}{tx[lv]}</small>}
                </div>
                {next ? (
                  <button type="button" className={`btn small${locked || s.seeds < price ? '' : ' primary'}`} onClick={() => tryDo((x) => buyFurniture(x, slot, lv + 1), { text: lv ? `${f.name}升到 ${lv + 1} 級` : `有${f.name}了`, icon: slotImg(slot, s.placed[slot] && typeof s.placed[slot] !== 'number' ? s.placed[slot] : lv + 1), sub: tx[lv] })}>
                    {locked ? <><Star />{stars}</> : <><img className="ham-ico" src={img('icon_coin')} alt="瓜子" />{price}</>}
                  </button>
                ) : <span className="ham-owned">滿級</span>}
              </div>
            );
          })}
          <p className="ham-tip">換外觀，等級都還在。帶東西回來一天各一次</p>
          <button type="button" className="ham-linkrow" onClick={() => open('gacha')}><img src={img('gacha_machine')} alt="" /><span><b>外觀在抽獎</b><small>裝飾、主題家具、傳說家具</small></span><em>›</em></button>
        </>
      )}
    </Sheet>
  );
}

/** 一排可以左右滑的選項：現在擺的那個有框和勾，再點一次收起來 */
function PickRow({ title, items, onOff }) {
  const on = items.some((x) => x.on);
  return (
    <section className="ham-pickrow">
      <h4 className="ham-h4">{title}{onOff && on && <button type="button" onClick={onOff}>收起來</button>}</h4>
      <div>
        {items.map((x) => (
          <button key={x.key} type="button" className={x.on ? 'on' : ''} aria-pressed={x.on} onClick={x.pick}>
            <img src={img(x.src)} alt="" /><span>{x.name}</span>{x.fresh && <em>NEW</em>}
          </button>
        ))}
      </div>
    </section>
  );
}
const bigOf = (set) => Object.values(BIG).find((b) => b.set === set).name;
const TIER_NAME = { 1: '木頭', 2: '花園', 3: '花園豪華' };
function Tabs({ value, onChange, options, end }) {
  return <div className="ham-tabs">{options.map(([k, l, ic, n]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)}><img src={img(ic)} alt="" />{l}{n > 0 && <em />}</button>)}{end && <span className="end">{end}</span>}</div>;
}
/** 阿山會拿它做什麼：標在圖上，點開可以看動作（沒列的就是擺著看） */
const PLAY = {
  wheel: '跑步', tunnel: '鑽隧道', bed: '睡覺', sandbath: '滾沙子', house: '探頭',
  flowerwheel: '搭摩天輪', starwheel: '搭摩天輪', carousel: '騎木馬', train: '搭火車', piano: '彈鋼琴', berry_bath: '泡泡浴', telescope: '看星星', aquarium: '看魚', rainbow_swing: '盪鞦韆', moon_swing: '盪鞦韆',
  candy: '等棉花糖', castle: '當城主', spring: '泡湯', pearl: '睡貝殼', treehouse: '坐樹屋', acorn: '坐樹屋', amber: '坐樹屋', piggy: '坐豬豬', hundred: '看家', anniversary: '看家', desk: '記帳', fountain: '許願', treasure: '坐寶箱', globe: '看雪花',
};
const ONE_OF = ['look', 'set', 'big', 'deco', 'scene'];
/** 全部收藏品。draw＝抽獎哪一級會出（null＝不是抽的）；tier＝框的樣子；kind、k 給預覽和說明用 */
function catalogOf(s) {
  const pcs = Object.keys(THEME_PRICE);
  const setTier = (th) => (th === GEM || THEMES[th].legend ? 'legend' : THEMES[th].myth ? 'myth' : THEMES[th].fest ? 'secret' : 'epic'); const festOf = (th) => FESTIVALS.find((f) => f.id === THEMES[th]?.fest);
  const slotOn = (slot, v) => (slot === 'lamp' ? !!s.decos[v === 'r' ? 'rare_lamp' : `lamp_${v}`]?.placed : slot === 'sandbath' ? !!s.decos.sandbath?.placed && s.skins?.sandbath === v : s.placed[slot] === v);
  return {
    look: [
      { id: 'hat', title: '頭飾', list: Object.keys(HATS).map((k) => ({ kind: 'hat', k, tier: HATS[k].tier, draw: HATS[k].tier, src: img(`hat_${k}`), name: HATS[k].name, own: !!s.hats[k], on: s.hat === k })) },
      { id: 'fur', title: '毛色', list: Object.keys(FURS).map((k) => ({ kind: 'fur', k, tier: 'myth', draw: 'myth', src: imgFur('a_idle_1', k), name: FURS[k].name, own: !!s.furs?.[k], on: s.fur === k })) },
    ],
    set: [...MYTH_SETS, GEM, ...LEGEND_SETS, ...EPIC_SETS, ...FEST_SETS].map((th) => ({ id: th, th, title: setName(th), list: th === GEM
      ? Object.keys(RARES).map((k) => ({ kind: 'piece', k, th, slot: k.slice(5), tier: 'legend', draw: 'legend', src: img(k), name: RARES[k].name, own: !!(RARES[k].slot ? s.rares?.[RARES[k].slot] : s.decos[k]), on: slotOn(k.slice(5), 'r'), play: PLAY[k.slice(5)] }))
      : pcs.map((pc) => ({ kind: 'piece', k: `${pc}_${th}`, th, slot: pc, tier: setTier(th), draw: festOf(th) ? null : setTier(th), fest: festOf(th), how: festOf(th)?.name, src: img(`${pc}_${th}`), name: themedName(pc, th).replace(THEMES[th].name, ''), full: themedName(pc, th), own: !!s.themed?.[`${pc}_${th}`], on: slotOn(pc, th), play: PLAY[pc] })) })),
    big: [{ id: 'big', title: '大型家具', list: Object.keys(BIG).map((k) => ({ kind: 'big', k, tier: BIG[k].myth ? 'myth' : BIG[k].set ? setTier(BIG[k].set) : 'secret', draw: BIG[k].myth ? 'myth' : null, src: img(`big_${k}`), name: BIG[k].name, own: !!s.decos[`big_${k}`], on: !!s.decos[`big_${k}`]?.placed, play: PLAY[k], how: BIG[k].myth ? null : bigHow(k) })) }],
    deco: [
      { id: 'deco', title: '裝飾', list: Object.keys(DECOS).filter((k) => !DECOS[k].basic).map((k) => ({ kind: 'deco', k, tier: 'rare', draw: 'rare', src: img(decoImg(k, s.seeds)), name: DECOS[k].name, own: !!s.decos[k], on: !!s.decos[k]?.placed })) },
      { id: 'fest', title: '節日限定', list: FESTIVALS.flatMap((f) => Object.keys(f.items).map((k) => ({ kind: 'deco', k, fest: f, tier: 'secret', draw: null, src: img(k), name: f.items[k].name, own: !!s.decos[k], on: !!s.decos[k]?.placed, how: f.name }))) },
    ],
    scene: [{ id: 'scene', title: '場景', list: Object.keys(SCENES).map((k) => ({ kind: 'scene', k, sc: true, tier: SCENES[k].myth ? 'myth' : SCENES[k].set ? setTier(SCENES[k].set) : 'secret', draw: SCENES[k].myth ? 'myth' : null, src: img(SCENES[k].day), name: SCENES[k].name, own: sceneOpen(s, k), on: s.scene === k, play: SCENES[k].live ? '會動' : null, how: SCENES[k].myth ? null : SCENES[k].set ? `收齊${setName(SCENES[k].set)}` : `${SCENES[k].stars} 顆星星` })) }],
  };
}
/** 收藏品的檔名 */
const idOf = (x) => (x.kind === 'hat' ? `hat_${x.k}` : x.k);
const tierOf = (k) => (k === 'secret' ? MEMO : TIERS[k]);
const Paw = () => <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 8.200c2.300 0 4.300 2.100 4.300 3.900 0 1.300-1 1.900-2.100 1.900-.9 0-1.400-.4-2.200-.4s-1.300.4-2.200.4c-1.100 0-2.100-.6-2.100-1.900 0-1.800 2-3.900 4.300-3.900Z" /><circle cx="2.900" cy="7.100" r="1.500" /><circle cx="6" cy="3.700" r="1.700" /><circle cx="10" cy="3.700" r="1.700" /><circle cx="13.100" cy="7.100" r="1.500" /></svg>;
/** 收藏品的格子。shade＝還沒有的畫成影子 */
function Tiles({ list, onPick, shade = true }) {
  return (
    <div className="ham-alb">
      {list.map((x) => (
        <button key={x.k} type="button" className={x.own || !shade ? '' : 'no'} style={{ '--tier': tierOf(x.tier).color }} onClick={() => onPick(x)}>
          <span className="ham-fr" style={{ '--fr': `url(${img(`frame_${x.tier}`)})` }}><img loading="lazy" className={x.sc ? 'sc' : x.kind === 'fur' ? 'fur' : undefined} src={x.src} alt="" />{x.play && <em className="ham-play"><Paw />{x.play}</em>}</span>
          <b>{x.name}</b>{shade && <small>{x.own ? (x.on ? '使用中' : tierOf(x.tier).name) : x.how ?? (x.draw === 'myth' ? '神話自選' : '抽獎')}</small>}
        </button>
      ))}
    </div>
  );
}

/** 播一串動作（戴帽子、換毛色的預覽） */
const SHOW = ['idle', 'wash', 'stand', 'cheeks'];
function useShow(ms = 3000) {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
  return i;
}
function LookDemo({ hat, src = img }) {
  const act = SHOW[useShow() % SHOW.length]; const n = `a_${act}_${OV_ORDER[useLoop(act)]}`;
  return <span className="ham-body look"><img src={src(n)} alt="" decoding="sync" />{hat && <Hat name={n} hat={hat} img={img} />}</span>;
}
/** 一件家具：阿山在上面做牠平常會做的事 */
function PieceDemo({ name, slot, hat }) {
  const i = useShow(slot === 'tunnel' ? 2600 : 60000);
  const act = slot === 'wheel' ? 'wheel' : slot === 'sandbath' ? 'sandbath' : slot === 'tunnel' ? ['hide', 'peek', null][i % 3] : slot === 'bed' && !name.startsWith('rare') ? 'rest' : null;
  const step = useLoop(act);
  const d = DOORS[name]; const base = <img className="it" src={img(name)} alt="" />;
  useEffect(() => { for (const a of { wheel: ['wheel'], sandbath: ['sandbath'], tunnel: ['hide', 'peek'], bed: ['rest'] }[slot] ?? []) if (!name.startsWith('rare_bed')) for (const n of [1, 2, 3]) { const im = new Image(); im.src = ovLayer(name, a, n).src; } }, [name, slot]);
  if (slot === 'house' && d) return (
    <>{base}<div className="ham-door" style={maskCss(img(`door_${name}`))}><span className="in" style={{ left: `${(d[0] + d[2]) * 50}%`, top: `${d[3] * 100}%`, width: `${(d[2] - d[0]) * 105}%` }}><span className="pop"><img src={img('a_idle_1')} alt="" /><Hat name="a_idle_1" hat={hat} img={img} /></span></span></div></>
  );
  if (name === 'rare_bed') return <>{base}<span className="ham-body onbed"><img src={img('a_sleep_2')} alt="" /><Hat name="a_sleep_2" hat={hat} img={img} /></span><img className="it rim" src={img(name)} alt="" style={{ clipPath: `inset(${BED_RIM[name] * 100}% 0 0 0)` }} /></>;
  if (!act) return base;
  const l = ovLayer(name, act, OV_ORDER[step]); const at = { left: `${l.fit[0] * 100}%`, top: `${l.fit[1] * 100}%`, width: `${l.fit[2] * 100}%` };
  const cap = (only) => hat && <div key={only} className="ov" style={{ ...at, ...maskCss(l.mask ?? l.hatMask) }}><Hat name={l.name} hat={hat} img={img} only={only} /></div>;
  return <>{base}{cap('back')}<img className="ov" src={l.src} alt="" decoding="sync" style={{ ...at, ...maskCss(l.mask) }} />{cap('front')}</>;
}
function RideDemo({ k, hat, style }) {
  const step = useLoop(RIDE[k].pose);
  useEffect(() => { for (const n of rideImgs(k)) { const im = new Image(); im.src = img(n); } }, [k]);
  return <Ride k={k} img={img} frame={OV_ORDER[step]} hat={hat} style={style} />;
}
/** 收齊一套會有的：場景、特效、大型家具，一次看到 */
const bigKeyOf = (th) => Object.keys(BIG).find((k) => BIG[k].set === th);
const setGifts = (th) => [bigKeyOf(th) && BIG[bigKeyOf(th)].name, THEMES[th]?.scene && `場景「${SCENES[THEMES[th].scene].name}」`, `${(th === GEM ? GEM_SET : THEMES[th]).fx}特效`].filter(Boolean);
function Demo({ x, s, still }) {
  if (still) return x.kind === 'scene' ? <i className="view" style={{ backgroundImage: bgCss(SCENES[x.k]) }} /> : <img className="it" src={x.src} alt="" />;
  if (x.kind === 'hat') return <LookDemo hat={x.k} />;
  if (x.kind === 'fur') return <LookDemo src={(n) => imgFur(n, x.k)} hat={s.hat} />;
  if (x.kind === 'piece') return <PieceDemo name={x.k} slot={x.slot} hat={s.hat} />;
  if (x.kind === 'big') return <RideDemo k={x.k} hat={s.hat} />;
  if (x.kind === 'scene') return <i className="view" style={{ backgroundImage: bgCss(SCENES[x.k]) }}><LiveScene scene={x.k} img={img} py={9} /></i>;
  if (x.kind === 'set') { const b = bigKeyOf(x.th); return <><i className="view" style={{ backgroundImage: bgCss(SCENES[THEMES[x.th]?.scene ?? THEMES[x.th]?.view] ?? SCENES.room) }} />{b ? <div className="ride"><RideDemo k={b} hat={s.hat} /></div> : <div className="trio">{['bed', 'house', 'wheel'].map((p) => <img key={p} className="l" src={img(`${p}_${x.th}`)} alt="" />)}</div>}<ThemeFx theme={x.th} /></>; }
  return <img className="it" src={x.src} alt="" />;
}
const md = (d) => d.split('-').map(Number).join('/');
const pctText = (w) => `${w >= 1 ? +w.toFixed(1) : +w.toFixed(2)}%`;
/** 怎麼拿：{ text, sub, bar: [現在, 目標] } */
function howTo(x, s, prog) {
  const left = (n, max) => (max - n > 1 ? `再 ${max - n} 抽必出` : '下一抽必出');
  if (x.kind === 'set') return { text: `收齊 ${x.list.length} 件`, sub: `會有${setGifts(x.th).join('、')}${THEMES[x.th]?.fest ? `。${FESTIVALS.find((f) => f.id === THEMES[x.th].fest).name}的限定商店買得到` : ''}`, bar: [x.list.filter((y) => y.own).length, x.list.length] };
  if (x.draw === 'myth') {
    const pair = x.kind === 'piece' ? Object.values(MYTH_PAIRS).find((p) => p.keys.includes(x.k)) : x.kind === 'fur' ? Object.values(FUR_PAIRS).find((p) => p.keys.includes(x.k)) : null;
    const mate = pair?.keys.find((k) => k !== x.k);
    return { text: '抽獎抽到「神話」，自己選', sub: x.own ? null : [s.furPicks > 0 ? `現在可以選 ${s.furPicks} 次` : `每抽 ${RATES.myth}%，${left(s.stats.sinceMyth ?? 0, MYTH_PITY)}`, mate && `和${x.kind === 'fur' ? FURS[mate].name : themedName(...mate.split('_')).replace(THEMES[x.th].name, '')}一起拿`].filter(Boolean).join('。') };
  }
  if (x.draw) {
    const p = x.own ? null : drawPool(s, ART).find((y) => y.tier === x.draw && y.key === x.k);
    return { text: `抽獎抽到「${TIERS[x.draw].name}」`, sub: [p && `現在每抽 ${pctText(p.w)} 會是它`, x.draw === 'legend' && !x.own && `傳說${left(s.stats.sinceRare, PITY)}一件`].filter(Boolean).join('，') };
  }
  if (x.fest) return { text: `${x.fest.name}的「限定」商店`, sub: `每年 ${md(x.fest.from)}–${md(x.fest.to)}，${x.kind === 'piece' ? FEST_PRICE[x.slot] : x.fest.items[x.k].price} 瓜子` };
  const c = x.kind === 'big' ? BIG[x.k] : SCENES[x.k];
  if (c.set) return { text: `收齊「${setName(c.set)}」就送`, bar: [setCount(s, c.set), c.set === GEM ? Object.keys(RARES).length : Object.keys(THEME_PRICE).length] };
  if (x.kind === 'scene') return c.stars ? { text: `集滿 ${c.stars} 顆星星`, sub: '每天記帳就有星星', bar: [s.stars, c.stars] } : { text: '一開始就有' };
  const f = ['days', 'entries', 'goals', 'together'].find((k) => c[k]);
  return { text: `${bigHow(x.k)}就送`, bar: [prog[f] ?? 0, c[f]] };
}
/** 點一件收藏品：怎麼拿、直接用。圖鑑（shade）看得到動作，還沒有的是影子；抽獎那邊只看圖 */
function ItemSheet({ x, s, prog = {}, tryDo, shade, onDraw, onLimited, onClose, today }) {
  const how = howTo(x, s, prog); const own = x.kind === 'set' ? how.bar[0] >= how.bar[1] : x.own; const dark = shade && !own;
  const t = x.kind === 'set' ? null : tierOf(x.tier); const legend = !own && x.draw === 'legend'; const setId = x.kind === 'hat' ? 'hat' : x.th; const aimed = legend && wantOf(s) === setId;
  const foot = FOOT[x.kind === 'big' ? `big_${x.k}` : x.k]; const drop = foot ? 0.955 - foot : 0; // 每張圖下面留白不一樣，往下放到地上
  const use = own && {
    hat: [x.on ? '拿下來' : '戴上', (y) => wearHat(y, x.on ? null : x.k)], fur: [x.on ? '換回銀狐' : '換上', (y) => setFur(y, x.on ? null : x.k)],
    scene: !x.on && ['去這裡', (y) => setScene(y, x.k)], big: [x.on ? '收起來' : '擺出來', (y) => toggleBig(y, x.k)], deco: [x.on ? '收起來' : '擺出來', (y) => toggleDeco(y, x.k)],
    piece: !x.on && ['擺出來', (y) => placePrize(y, x.th === GEM ? { kind: 'rare', key: x.k } : { kind: 'themed', piece: x.slot, theme: x.th })],
  }[x.kind];
  return (
    <Sheet title={x.full ?? x.name} onClose={onClose}>
      <div className={`ham-stage ${x.kind}${dark ? ' shade' : ''}`} style={{ '--tier': t?.color ?? '#d99a1c' }}><div className="in" style={drop ? { transform: `translateY(${drop * 100}%)` } : undefined}><Demo x={x} s={s} still={!shade} /></div></div>
      <div className="ham-tags">
        {t && <span style={{ '--tier': t.color }}>{t.name}</span>}
        {x.play && <span className="play"><Paw />{x.kind === 'scene' ? '會動的場景' : `會${x.play}`}</span>}
        {aimed && <span className="own">✓ 指定的系列</span>}
        {own && <span className="own">✓ {x.on ? '使用中' : x.kind === 'set' ? '收齊了' : '有了'}</span>}
      </div>
      <div className="ham-how">
        <small>{x.kind === 'set' ? '整套' : '怎麼拿'}</small><b>{how.text}</b>{how.sub && <p>{how.sub}</p>}
        {how.bar && <div className="prog"><div className="ham-meter-line"><i style={{ width: `${Math.min(100, (how.bar[0] / how.bar[1]) * 100)}%` }} /></div><span>{Math.min(how.bar[0], how.bar[1]).toLocaleString()}／{how.bar[1].toLocaleString()}</span></div>}
      </div>
      {use ? <button type="button" className="btn primary block" onClick={() => { if (tryDo(use[1], { text: `${x.name}：${use[0]}`, icon: x.kind === 'fur' ? furFile('a_idle_1', x.k) : x.kind === 'scene' ? 'icon_scene' : x.kind === 'hat' ? `hat_${x.k}` : x.kind === 'big' ? `big_${x.k}` : x.kind === 'deco' ? decoImg(x.k, s.seeds) : x.k })) onClose(); }}>{use[0]}</button>
        : !own && x.draw ? (
          <div className="ham-two">
            {legend && !aimed && <button type="button" className="btn primary block" onClick={() => { if (tryDo((y) => setWant(y, setId), { text: `指定${setId === 'hat' ? '傳說頭飾' : setName(setId)}`, icon: idOf(x), sub: `抽到傳說，${WANT * 10} 成是這個系列` })) onClose(); }}>指定這個系列</button>}
            <button type="button" className={`btn block${legend && !aimed ? '' : ' primary'}`} onClick={onDraw}>{x.draw === 'myth' && s.furPicks > 0 ? '去選' : '去抽獎'}</button>
          </div>
        )
          : !own && x.fest && festivalOf(today)?.id === x.fest.id ? <button type="button" className="btn primary block" onClick={onLimited}>去限定商店</button> : null}
    </Sheet>
  );
}

/** 圖鑑：全部的收藏品，照品質用不同的框。點一件看動作和怎麼拿 */
function Album({ s, today, prog, tryDo, go: open, onClose }) {
  const [tab, setTab] = useState('look'); const [at, setAt] = useState(null);
  const cat = catalogOf(s); const all = ONE_OF.flatMap((k) => cat[k].flatMap((g) => g.list)); const have = all.filter((x) => x.own).length;
  const x = at && (at.kind === 'set' ? { kind: 'set', th: at.th, name: `${setName(at.th)}整套`, list: cat.set.find((g) => g.th === at.th).list } : all.find((y) => y.kind === at.kind && y.k === at.k));
  return (
    <Sheet title="圖鑑" onClose={onClose}>
      <div className="ham-alb-top"><img src={img('icon_album')} alt="" /><div><b>{have}<small>／{all.length} 件</small></b><div className="ham-meter-line"><i style={{ width: `${(have / all.length) * 100}%` }} /></div></div></div>
      <div className="ham-alb-key">{['myth', 'legend', 'epic', 'rare', 'secret'].map((k) => <span key={k} style={{ '--tier': tierOf(k).color }}>{tierOf(k).name}</span>)}</div>
      <div className="ham-tabs five">{[['look', '造型'], ['set', '家具'], ['big', '大型'], ['deco', '裝飾'], ['scene', '場景']].map(([k, l]) => <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>)}</div>
      {cat[tab].map((g) => (
        <section key={g.id}>
          <h4 className="ham-h4"><span>{g.title}<span className="n">{g.list.filter((y) => y.own).length}／{g.list.length}</span></span>{g.th && <button type="button" onClick={() => setAt({ kind: 'set', th: g.th })}>收齊會有 ›</button>}</h4>
          <Tiles list={g.list} onPick={setAt} />
        </section>
      ))}
      <button type="button" className="ham-linkrow" style={{ marginTop: 14 }} onClick={() => open('gacha')}><img src={img('gacha_machine')} alt="" /><span><b>去抽獎</b><small>券 {s.tickets} 張、瓜子 {s.seeds}</small></span><em>›</em></button>
      {x && <ItemSheet x={x} s={s} today={today} prog={prog} tryDo={tryDo} shade onDraw={() => open('gacha')} onLimited={() => open('limited')} onClose={() => setAt(null)} />}
    </Sheet>
  );
}
function Decorate({ s, tryDo, onClose, onMove }) {
  const [tab, setTab] = useState('furniture');
  const fresh = useRef(new Set(s.fresh)).current; // 這次打開看得到 NEW，關掉就算看過
  useEffect(() => () => { if ([...fresh].some((k) => !k.startsWith('hat_'))) tryDo((x) => ({ ...x, fresh: x.fresh.filter((k) => k.startsWith('hat_')) })); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const themesOf = (piece) => Object.keys(THEMES).filter((th) => s.themed?.[`${piece}_${th}`]);
  const slots = Object.keys(FURNITURE).map((slot) => ({
    slot, title: FURNITURE[slot].name, off: () => tryDo((x) => place(x, slot, 0)),
    items: [
      ...Array.from({ length: s.owned[slot] ?? 0 }, (_, i) => ({ t: i + 1, name: TIER_NAME[i + 1], src: `${slot}_${i + 1}` })),
      ...(s.rares?.[slot] ? [{ t: 'r', name: RARES[`rare_${slot}`].name, src: `rare_${slot}` }] : []),
      ...themesOf(slot).map((th) => ({ t: th, name: THEMES[th].name, src: `${slot}_${th}` })),
    ].map((x) => ({ ...x, key: x.t, on: s.placed[slot] === x.t, fresh: fresh.has(x.src), pick: () => tryDo((y) => place(y, slot, x.t)) })),
  })).filter((x) => x.items.length);
  const sand = s.decos.sandbath?.placed; const skin = s.skins?.sandbath ?? null;
  const lamps = [...['lamp', 'rare_lamp'].filter((k) => s.decos[k]), ...themesOf('lamp').map((th) => `lamp_${th}`)];
  const isLamp = (k) => k === 'lamp' || k === 'rare_lamp' || isThemeLamp(k);
  const decos = Object.keys(s.decos).filter((k) => k !== 'sandbath' && !isLamp(k) && !isBig(k));
  const bigs = Object.keys(BIG).sort((a, b) => !!s.decos[`big_${b}`] - !!s.decos[`big_${a}`]); const nBig = [...fresh].some(isBig);
  const grid = (label, keys) => keys.length > 0 && (
    <section key={label}>
      <h4 className="ham-h4">{label}</h4>
      <div className="ham-grid three">
        {keys.map((k) => {
          const on = !!s.decos[k]?.placed;
          return <button key={k} type="button" className={`tog${on ? ' own' : ''}`} aria-pressed={on} onClick={() => tryDo((x) => (isLamp(k) ? toggleLamp(x, k) : toggleDeco(x, k)))}><img src={img(decoImg(k, s.seeds, s.skins))} alt="" /><b>{decoName(k)}</b><span>{on ? '擺著' : '收著'}</span>{fresh.has(k) && <em className="ham-new">NEW</em>}</button>;
        })}
      </div>
    </section>
  );
  const sets = Object.entries(THEMES).map(([th, t]) => ({ th, t, have: Object.keys(THEME_PRICE).filter((p) => s.themed?.[`${p}_${th}`]) })).sort((a, b) => (b.have.length > 0) - (a.have.length > 0)); // 有收到的排前面
  const gems = Object.keys(RARES); const hasGem = (k) => (RARES[k].slot ? s.rares?.[RARES[k].slot] : s.decos[k]);
  const nFur = slots.some((x) => x.items.some((i) => i.fresh)) || [...fresh].some((k) => k.startsWith('sandbath_'));
  const nDeco = [...lamps, ...decos].some((k) => fresh.has(k));
  return (
    <Sheet title="布置" onClose={onClose}>
      <button type="button" className="ham-linkrow" onClick={onMove}><img src={img('icon_decorate')} alt="" /><span><b>移動和縮放</b><small>拖著擺，點一下調大小和前後</small></span><em>›</em></button>
      <Tabs value={tab} onChange={setTab} options={[['furniture', '家具', 'house_1', nFur], ['deco', '裝飾', 'deco_plant', nDeco], ['big', '大型', 'big_flowerwheel', nBig], ['set', '整套', 'house_berry']]} />
      {tab === 'furniture' && (
        <>
          {slots.map((x) => <PickRow key={x.slot} title={x.title} items={x.items} onOff={x.off} />)}
          <PickRow title="砂盆" onOff={() => tryDo((x) => placeSandbath(x, 0))}
            items={[null, ...themesOf('sandbath')].map((th) => ({ key: th ?? 'base', src: th ? `sandbath_${th}` : 'floor_sandbath', name: th ? THEMES[th].name : '花園', on: !!sand && skin === th, fresh: fresh.has(`sandbath_${th}`), pick: () => tryDo((x) => placeSandbath(x, th)) }))} />
        </>
      )}
      {tab === 'deco' && <>{grid('夜燈', lamps)}{grid('地上', decos.filter((k) => !isWall(k)))}{grid('牆上', decos.filter(isWall))}</>}
      {tab === 'big' && (
        <>
          <p className="ham-tip" style={{ marginBottom: 8 }}>擺出來牠會自己去玩，點一下也會過去</p>
          <div className="ham-grid three">
            {bigs.map((k) => { const id = `big_${k}`; const own = s.decos[id]; const on = !!own?.placed; return (
              <button key={k} type="button" className={`tog${on ? ' own' : ''}${own ? '' : ' ham-lockbig'}`} aria-pressed={on} disabled={!own} onClick={() => tryDo((x) => toggleBig(x, k))}><img loading="lazy" src={img(id)} alt="" /><b>{BIG[k].name}</b><span>{own ? (on ? '擺著' : '收著') : bigHow(k)}</span>{fresh.has(id) && <em className="ham-new">NEW</em>}</button>
            ); })}
          </div>
        </>
      )}
      {tab === 'set' && (() => {
        const row = ({ th, t, have }) => (
        <div key={th} className={`ham-set${have.length ? '' : ' none'}${t.myth ? ' myth' : ''}`}>
          <div className="top"><b>{t.name}{t.myth && <em className="ham-mythtag">神話</em>}{t.fest && <em className="ham-mythtag fest">節日</em>}</b><span>{have.length}／{Object.keys(THEME_PRICE).length} 件<small>擺齊會{t.fx}{t.scene ? `，收齊送「${SCENES[t.scene].name}」和${bigOf(th)}` : ''}</small></span><button type="button" className="btn small primary" disabled={!have.length} onClick={() => tryDo((x) => placeTheme(x, th), { text: `換上${t.name}`, icon: `house_${th}`, sub: `${have.length} 件都擺好了` })}>整套換上</button></div>
          <div className="pcs">{Object.keys(THEME_PRICE).map((p) => <span key={p} className={have.includes(p) ? '' : 'no'}><img loading="lazy" src={img(`${p}_${th}`)} alt={themedName(p, th)} /></span>)}</div>
        </div>
      );
        return <>{sets.filter((x) => x.t.myth).map(row)}
        <div className={`ham-set${setCount(s, GEM) ? '' : ' none'}`}>
          <div className="top"><b>{GEM_SET.name}</b><span>{setCount(s, GEM)}／{gems.length} 件<small>擺齊會{GEM_SET.fx}，收齊送{bigOf(GEM)}</small></span><button type="button" className="btn small primary" disabled={!setCount(s, GEM)} onClick={() => tryDo((x) => placeTheme(x, GEM), { text: `換上${GEM_SET.name}`, icon: 'rare_house', sub: `${setCount(s, GEM)} 件都擺好了` })}>整套換上</button></div>
          <div className="pcs">{gems.map((k) => <span key={k} className={hasGem(k) ? '' : 'no'}><img loading="lazy" src={img(k)} alt={RARES[k].name} /></span>)}</div>
        </div>
        {sets.filter((x) => !x.t.myth).map(row)}</>;
      })()}
    </Sheet>
  );
}


/** 接瓜子：25 秒，左右拖倉鼠接住掉下來的瓜子 */
function CatchGame({ onEnd, onQuit }) {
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
    if (Math.abs(x - st.current.hx) > 0.3) { st.current.flip = x > st.current.hx; st.current.movedAt = performance.now(); }
    st.current.hx = x;
  };
  const s = st.current;
  const left = phase === 'play' ? Math.max(0, Math.ceil((LEN - (performance.now() - s.t0)) / 1000)) : 25;
  return (
    <div ref={ref} className="ham-game" onPointerMove={move} onPointerDown={move}>
      <div className="ham-game-hud"><span>🌻 {s.caught}</span><span>⏱ {left}</span></div>
      {phase === 'play' && <button type="button" className="ham-game-x" aria-label="不玩了" onPointerDown={(e) => e.stopPropagation()} onClick={onQuit}><img src={img('icon_close')} alt="" /></button>}
      {s.seeds.map((sd) => <img key={sd.id} className="ham-fall" src={img('food_seed')} alt="" style={{ left: `${sd.x}%`, top: `${sd.y}%` }} />)}
      <img className="ham-catcher" src={img(phase === 'play' && performance.now() - (s.movedAt ?? 0) < 160 ? `w_${(Math.floor(performance.now() / 30) % 16) + 1}` : 'hamster_idle')} alt=""
        style={{ left: `${s.hx}%`, transform: `translate(-50%, -100%)${s.flip ? ' scaleX(-1)' : ''}` }} />
      {phase === 'ready' && <div className="ham-game-msg"><b>接瓜子</b><button className="btn primary" onClick={() => setPhase('play')}>開始</button><button className="link small" onClick={onQuit}>不玩了</button></div>}
      {phase === 'done' && <div className="ham-game-msg"><p>接到 {s.caught} 顆！</p><button className="btn primary" onClick={() => onEnd(s.caught)}>收下</button></div>}
    </div>
  );
}


/** 小遊戲共用的外框：開始畫面、結束畫面 */
function GameShell({ title, hint, phase, onStart, onQuit, result, onCollect, hud, children }) {
  return (
    <div className="ham-game">
      {hud && <div className="ham-game-hud">{hud}</div>}
      {phase === 'play' && <button type="button" className="ham-game-x" aria-label="不玩了" onClick={onQuit}><img src={img('icon_close')} alt="" /></button>}
      {children}
      {phase === 'ready' && <div className="ham-game-msg"><b>{title}</b>{hint && <p>{hint}</p>}<button className="btn primary" onClick={onStart}>開始</button><button className="link small" onClick={onQuit}>不玩了</button></div>}
      {phase === 'done' && <div className="ham-game-msg"><p>{result}</p><button className="btn primary" onClick={onCollect}>收下</button></div>}
    </div>
  );
}

/** 翻翻看：6 對牌，翻兩張一樣的就配對 */
function MemoryGame({ onEnd, onQuit }) {
  const faces = ['food_seed', 'food_corn', 'food_carrot', 'food_apple', 'food_mealworm', 'bowl_1'];
  const [cards] = useState(() => [...faces, ...faces].map((f, i) => ({ f, i, r: Math.random() })).sort((a, b) => a.r - b.r));
  const [open, setOpen] = useState([]); const [done, setDone] = useState(new Set()); const [moves, setMoves] = useState(0);
  const [phase, setPhase] = useState('ready'); const lock = useRef(false);
  const flip = (c) => {
    if (phase !== 'play' || lock.current || open.includes(c.i) || done.has(c.f)) return;
    const o = [...open, c.i]; setOpen(o);
    if (o.length < 2) return;
    setMoves((m) => m + 1); lock.current = true;
    const [a, b] = o.map((i) => cards.find((x) => x.i === i));
    setTimeout(() => {
      if (a.f === b.f) { const d = new Set(done); d.add(a.f); setDone(d); if (d.size === faces.length) setPhase('done'); }
      setOpen([]); lock.current = false;
    }, a.f === b.f ? 250 : 700);
  };
  return (
    <GameShell title="翻翻看" hint="" phase={phase} onStart={() => setPhase('play')} onQuit={onQuit}
      result={`${moves} 步完成！`} onCollect={() => onEnd(moves)} hud={phase === 'play' && <span>步數 {moves}</span>}>
      <div className="ham-cards">
        {cards.map((c) => {
          const up = open.includes(c.i) || done.has(c.f);
          return <button key={c.i} type="button" className={`ham-card${up ? ' up' : ''}${done.has(c.f) ? ' ok' : ''}`} onClick={() => flip(c)}>{up ? <img src={img(c.f)} alt="" /> : <img src={img('icon_coin')} alt="" className="back" />}</button>;
        })}
      </div>
    </GameShell>
  );
}

/** 跑輪衝刺：10 秒內一直點，點越快跑越快 */
function SprintGame({ onEnd, onQuit, s }) {
  const [phase, setPhase] = useState('ready'); const [taps, setTaps] = useState(0); const [left, setLeft] = useState(10);
  const [frame, setFrame] = useState(0); const recent = useRef([]);
  useEffect(() => {
    if (phase !== 'play') return undefined;
    const t0 = Date.now();
    const t = setInterval(() => { const l = 10 - Math.floor((Date.now() - t0) / 1000); setLeft(Math.max(0, l)); if (l <= 0) setPhase('done'); }, 200);
    return () => clearInterval(t);
  }, [phase]);
  // 步伐速度跟著最近一秒點的次數
  useEffect(() => {
    if (phase !== 'play') return undefined;
    let id; const step = () => {
      const now = Date.now(); recent.current = recent.current.filter((x) => now - x < 1000);
      const rate = recent.current.length;
      if (rate > 0) setFrame((f) => (f + 1) % 4); // 跑輪圖層 1-2-3-2，點越快播越快
      id = setTimeout(step, rate ? Math.max(50, 260 - rate * 22) : 200);
    };
    step(); return () => clearTimeout(id);
  }, [phase]);
  const tier = s.placed.wheel || 1;
  const tap = () => { if (phase !== 'play') return; setTaps((n) => n + 1); recent.current.push(Date.now()); };
  return (
    <GameShell title="跑輪衝刺" hint="一直點！" phase={phase} onStart={() => setPhase('play')} onQuit={onQuit}
      result={`跑了 ${(taps * KM_PER_TAP).toFixed(2)} 公里！`} onCollect={() => onEnd(taps)} hud={phase === 'play' && <><span>⏱ {left}</span><span>{(taps * KM_PER_TAP).toFixed(2)} km</span></>}>
      <div className="ham-sprint" onPointerDown={tap}>
        <div className="ham-sprint-wheel">
          <img src={img(slotImg('wheel', tier))} alt="" />
          {(() => { const { src, fit: [dx, dy, k] } = ovLayer(slotImg('wheel', tier), 'wheel', OV_ORDER[frame]); return <img src={src} alt="" style={k === 1 && !dx && !dy ? undefined : { transformOrigin: '0 0', transform: `translate(${dx * 100}%, ${dy * 100}%) scale(${k})` }} />; })()}
        </div>
      </div>
    </GameShell>
  );
}

/** 哪個洞：牠從三個隧道之一探頭，看到就點 */
function PeekGame({ onEnd, onQuit }) {
  const [phase, setPhase] = useState('ready'); const [at, setAt] = useState(-1); const [hits, setHits] = useState(0); const [left, setLeft] = useState(20);
  const [flash, setFlash] = useState(null);
  useEffect(() => {
    if (phase !== 'play') return undefined;
    const t0 = Date.now(); let alive = true; let tid;
    const next = () => {
      if (!alive) return;
      const el = Date.now() - t0;
      if (el > 20000) { setAt(-1); setPhase('done'); return; }
      setLeft(Math.ceil((20000 - el) / 1000));
      const hole = Math.floor(Math.random() * 3);
      const stay = Math.max(450, 1100 - el / 30);
      setAt(hole);
      tid = setTimeout(() => { setAt(-1); tid = setTimeout(next, rand(250, 700)); }, stay);
    };
    tid = setTimeout(next, 500);
    return () => { alive = false; clearTimeout(tid); };
  }, [phase]);
  const hit = (i) => {
    if (phase !== 'play') return;
    if (i === at) { setHits((n) => n + 1); setAt(-1); setFlash(i); setTimeout(() => setFlash(null), 250); }
  };
  return (
    <GameShell title="哪個洞" hint="" phase={phase} onStart={() => setPhase('play')} onQuit={onQuit}
      result={`抓到 ${hits} 次！`} onCollect={() => onEnd(hits)} hud={phase === 'play' && <><span>⏱ {left}</span><span>👀 {hits}</span></>}>
      <div className="ham-holes">
        {[0, 1, 2].map((i) => (
          <button key={i} type="button" className={flash === i ? 'flash' : ''} onPointerDown={() => hit(i)}>
            <img src={img(at === i ? 'hamster_peek' : 'tunnel_1')} alt="" />
          </button>
        ))}
      </div>
    </GameShell>
  );
}

/** 塞頰囊：指針來回跑，在綠色區域點就塞進去；點錯 3 次結束 */
function StuffGame({ onEnd, onQuit }) {
  const [phase, setPhase] = useState('ready'); const [n, setN] = useState(0); const [miss, setMiss] = useState(0);
  const [pos, setPos] = useState(0); const zone = useRef({ a: 40, b: 60 }); const posRef = useRef(0);
  useEffect(() => {
    if (phase !== 'play') return undefined;
    let raf; let dir = 1; let last = performance.now();
    const loop = (t) => {
      const dt = t - last; last = t;
      const speed = 0.06 + n * 0.006;
      posRef.current += dir * speed * dt;
      if (posRef.current > 100) { posRef.current = 100; dir = -1; }
      if (posRef.current < 0) { posRef.current = 0; dir = 1; }
      setPos(posRef.current);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [phase, n]);
  const tap = () => {
    if (phase !== 'play') return;
    const p = posRef.current; const z = zone.current;
    if (p >= z.a && p <= z.b) {
      setN((x) => x + 1);
      const w = Math.max(8, 20 - (n + 1) * 1.2); const a = rand(5, 95 - w);
      zone.current = { a, b: a + w };
    } else {
      setMiss((m) => { if (m + 1 >= 3) setPhase('done'); return m + 1; });
    }
  };
  return (
    <GameShell title="塞頰囊" hint="" phase={phase} onStart={() => setPhase('play')} onQuit={onQuit}
      result={`塞了 ${n} 顆瓜子！`} onCollect={() => onEnd(n)} hud={phase === 'play' && <><span>🌻 {n}</span><span>{'✕'.repeat(miss)}{'○'.repeat(3 - miss)}</span></>}>
      <div className="ham-stuff" onPointerDown={tap}>
        <img src={img(n > 0 ? 'hamster_cheeks' : 'hamster_stuff')} alt="" style={{ transform: `scaleX(${1 + Math.min(n, 12) * 0.025})` }} />
        <div className="ham-meter">
          <i style={{ left: `${zone.current.a}%`, width: `${zone.current.b - zone.current.a}%` }} />
          <b style={{ left: `${pos}%` }} />
        </div>
      </div>
    </GameShell>
  );
}

/** 第一次打開：牠搬來了，取名字 */
function Intro({ s, onDone }) {
  const [name, setName] = useState(s.name === '倉鼠' ? '' : s.name);
  return (
    <div className="ham-game" style={{ display: 'grid', placeItems: 'center' }}>
      <div className="ham-game-msg" style={{ position: 'static', transform: 'none', maxWidth: '80%' }}>
        <img src={img('hamster_idle')} alt="" style={{ width: 120 }} />
        <b>牠叫什麼？</b>
        <input className="input" maxLength={12} value={name} placeholder="牠的名字" onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" onClick={() => onDone(name.trim().slice(0, 12) || '倉鼠')}>就叫這個</button>
      </div>
    </div>
  );
}


/**
 * 不用進倉鼠頁也會發生的事：打開 app 自動簽到、記帳獎勵自動入帳。
 * 在倉鼠頁時不做（那頁自己會做，避免兩邊同時寫存檔互相蓋掉）。
 */
export function HamsterAuto({ route }) {
  const { data, actions, status, backend } = useLedger();
  const synced = !!status.synced;
  const { toast } = useHam();
  const raw = data.settings.hamster;
  const today = dayOf(Date.now());
  const days = useMemo(() => recordDays(data.transactions), [data.transactions]);
  const ref = useRef(null);
  ref.current = { data, days, today };
  useEffect(() => {
    if (!raw || !synced || route === 'hamster') return undefined;
    // 等一下再做：剛離開倉鼠頁時，那頁的存檔可能還在路上，用最新的資料算才不會蓋掉
    const t = setTimeout(() => {
      const { data: d, days: ds, today: td } = ref.current;
      if (!d.settings.hamster) return;
      const was = ensure(d.settings.hamster); const r = dailyAuto(was, ds, d.transactions, td, d.pending.length);
      const got = newScenes(r.s).filter((k) => !newScenes(was).includes(k)).map((k) => SCENES[k].name); // 記帳拿到的星星剛好夠開新場景
      if (r.note) actions.updateSettings({ hamster: stamp(r.s) }).then(() => { toast(r.note.text, r.note); if (got.length) setTimeout(() => toast(`解鎖新場景「${got.join('」「')}」`, { icon: 'icon_scene', sub: `${r.s.name}那邊可以去看了` }), 2600); }).catch(() => {});
    }, 2500);
    return () => clearTimeout(t);
  }, [!!raw, synced, days, data.transactions.length, data.pending.length, today, route]); // eslint-disable-line react-hooks/exhaustive-deps
  // 補償／禮物（在倉鼠頁時由那頁自己領）
  useEffect(() => {
    if (!raw || !synced || route === 'hamster' || giftDone) return undefined;
    const t = setTimeout(() => takeGifts(backend, async (apply) => {
      const d = ref.current.data;
      const [s, got] = apply(ensure(d.settings.hamster));
      await actions.updateSettings({ hamster: stamp(s) });
      toast('收到禮物', { icon: 'gift_open', sub: got.join('、') });
    }), 1500);
    return () => clearTimeout(t);
  }, [!!raw, synced, route]); // eslint-disable-line react-hooks/exhaustive-deps
  // 在首頁閒著的時候先把倉鼠房間要用的圖抓好（存進手機快取），點進去就不用等
  useEffect(() => {
    if (!raw || warmed) return undefined;
    const t = setTimeout(() => { warmed = true; warmRoom(ensure(raw)); }, 4000);
    return () => clearTimeout(t);
  }, [!!raw]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

let warmed = false;
let giftDone = false;
let giftBusy = false;
/** 讀補償 → 加進存檔並存好 → 才刪掉（存失敗下次再領）。apply(存檔) 回傳 [新存檔, 收到的名字] */
async function takeGifts(backend, use) {
  if (giftDone || giftBusy || !backend.hamsterGifts) return;
  giftBusy = true;
  try {
    // 看不懂的禮物（以後才有的種類）先不要領，留給更新後的版本，不然會領了卻什麼都沒加
    const KNOWN = new Set(['decos', 'furs', 'seeds', 'stars', 'tickets', 'set', 'takeFurs']);
    const rows = (await backend.hamsterGifts.list()).filter((r) => Object.keys(r.gift ?? {}).every((k) => KNOWN.has(k)));
    if (rows.length) {
      await use((s0) => {
        let n = s0; const got = [];
        for (const r of rows) { const [x, g] = applyGift(n, r.gift); n = x; got.push(...g); }
        return [n, got];
      });
      await backend.hamsterGifts.remove(rows.map((r) => r.id));
    }
    giftDone = true;
  } catch { /* 下次再試 */ } finally { giftBusy = false; }
}
async function warmRoom(s) {
  const names = new Set([SCENES[s.scene]?.day ?? SCENES.room.day, 'icon_coin', 'icon_star', 'icon_signin', 'icon_gacha', 'icon_limited', 'icon_trophy', 'icon_album', 'icon_camera', 'floor_blocks', 'icon_feed', 'icon_shop', 'icon_decor', 'icon_tasks', 'arrow_left', 'arrow_right', 'hamster_turn', 'hamster_front']);
  for (const slot of Object.keys(FURNITURE)) if (s.placed[slot]) names.add(slotImg(slot, s.placed[slot]));
  for (const k of Object.keys(s.decos)) if (s.decos[k]?.placed) names.add(decoImg(k, s.seeds, s.skins));
  for (const a of ['idle', 'sleep', 'walk', 'wash', 'dig', 'push', 'stand']) for (const n of [1, 2, 3]) names.add(`a_${a}_${n}`);
  for (let n = 1; n <= 16; n++) names.add(`w_${n}`);
  const ov = (base, act) => { const [piece, th] = base.split('_'); const own = sharesArt(th); if (own && piece === 'tunnel') names.add(`door_${base}`); return [1, 2, 3].forEach((n) => names.add(`ov_${own ? `${piece}_berry` : base}_${act}_${n}`)); };
  if (s.placed.wheel) ov(slotImg('wheel', s.placed.wheel), 'wheel');
  if (s.placed.tunnel) { ov(slotImg('tunnel', s.placed.tunnel), 'hide'); ov(slotImg('tunnel', s.placed.tunnel), 'peek'); }
  if (s.decos.sandbath?.placed) ov(s.skins?.sandbath ? `sandbath_${s.skins.sandbath}` : 'floor_sandbath', 'sandbath');
  const list = [...names].filter((n) => HAM_NAMES.includes(n));
  for (let i = 0; i < list.length; i += 6) { // 一次 6 張，不跟記帳搶網路
    await Promise.all(list.slice(i, i + 6).map((n) => fetch(img(n)).catch(() => {})));
  }
}

/** 自動簽到（斷一天有補簽卡就自動補）＋記帳獎勵入帳；回傳 { s, msg } */
function dailyAuto(s0, days, transactions, today, pendingLeft) {
  let s = s0; let sign = false;
  const st = signinState(s, today);
  if (!st.done) { s = signIn(s, today, { patch: st.canPatch }); sign = true; }
  const r = autoCollect(s, days, transactions, today, pendingLeft);
  const rec = r.seeds > 0 || r.stars > 0 || r.tickets > 0;
  if (rec) s = r.s;
  if (!sign && !rec) return { s, note: null };
  return { s, note: { text: rec ? (sign ? '簽到和記帳獎勵' : '記帳獎勵') : `第 ${s.signin.total} 天簽到`, icon: rec ? 'icon_tasks' : 'stamp_paw', sub: rec && days.has(today) ? '今天有記帳，做得好' : undefined, gain: diffGain(s0, s) } };
}
