// 養倉鼠（beta）：記帳換瓜子，瓜子買食物和家具。
import { FURS } from './fur.js';
// 狀態存在 settings.hamster（跟著帳號走、朋友的會加密）。這裡只讀記帳資料，不會改帳。

export const HOUR = 3600e3;
export const DECAY_HOURS = 0.14;     // 每 0.14 小時飽足度 -1：吃飽到會餓（30）大約 10 小時，一天要餵 2～3 次
export const HUNGRY = 30;            // 低於這個就難過
export const PET_DAILY = 1;          // 每天第一次摸摸給 1 顆星

/**
 * 家具：每種 3 級，[價格, 需要的星星]。
 * 抽獎管好看、商店管好用：等級（s.owned）跟著位置走，擺哪一種外觀都有效；外觀（主題、傳說、裝飾）只從抽獎拿。
 */
export const FURNITURE = {
  house:  { name: '小屋', tiers: [[0, 0], [180, 5], [600, 30]] },
  bowl:   { name: '食物碗', tiers: [[0, 0], [120, 5], [400, 25]] },
  bottle: { name: '水瓶', tiers: [[0, 0], [100, 5], [350, 20]] },
  wheel:  { name: '跑輪', tiers: [[60, 0], [220, 10], [650, 35]] },
  bed:    { name: '床', tiers: [[50, 0], [200, 10], [550, 30]] },
  tunnel: { name: '隧道', tiers: [[40, 0], [160, 8], [500, 25]] },
};
/** 現在幾級（還沒買、但抽到外觀先擺的算 1 級） */
export const levelOf = (s, slot) => Math.max(1, Math.min(3, s.owned?.[slot] ?? 1));
const byLevel = (s, slot, list) => list[levelOf(s, slot) - 1];
export const HOUSE_SLOW = [1, 1.15, 1.3];        // 小屋：睡得好，餓得慢（吃飽到會餓：約 10／11／13 小時）
export const BOTTLE_LAST = [1, 1.5, 2];          // 水瓶：加滿撐 24／36／48 小時
export const FIND_SEEDS = [0, 8, 15];            // 床（睡飽）、跑輪（跑完）一天一次帶回來的瓜子
/** 升級頁的說明：每一級有什麼 */
export const LEVEL_TEXT = {
  house: ['吃飽撐 10 小時', '吃飽撐 11 小時', '吃飽撐 13 小時'],
  bowl: ['放 12 份', '放 16 份', '放 20 份'],
  bottle: ['加滿撐 1 天', '加滿撐 1 天半', '加滿撐 2 天'],
  wheel: ['自己跑步', `跑完帶回 ${FIND_SEEDS[1]} 顆瓜子`, `跑完帶回 ${FIND_SEEDS[2]} 顆瓜子`],
  bed: ['可以睡', `睡飽送你 ${FIND_SEEDS[1]} 顆瓜子`, `睡飽送你 ${FIND_SEEDS[2]} 顆瓜子`],
  tunnel: ['可以鑽', '鑽一鑽找到食物', '鑽一鑽找到好吃的'],
};
/** 主題款：一套 8 件（6 種家具＋砂盆＋夜燈），從抽獎拿 */
const needSeeds = (s, n) => { if (s.seeds < n) throw new Error(`還差 ${n - s.seeds} 顆瓜子`); };
const needStars = (s, n) => { if (s.stars < n) throw new Error(`再 ${n - s.stars} 顆星星就能解鎖`); };
/** fx＝整套擺齊的特效（給布置頁的說明）；legend＝傳說套、myth＝神話套；scene＝收齊 8 件送的場景 */
export const THEMES = {
  berry: { name: '草莓牛奶', fx: '飄花瓣' },
  moon: { name: '月光藍莓', fx: '閃星光' },
  acorn: { name: '橡果森林', fx: '飄落葉' },
  galaxy: { name: '月光星河', fx: '閃星河', myth: true, scene: 'galaxy' },
  cake: { name: '草莓甜心', fx: '飄草莓', legend: true, scene: 'cafe' },
  shell: { name: '深海貝殼', fx: '冒泡泡', legend: true, scene: 'ocean' },
  sakura: { name: '櫻花和菓子', fx: '飄櫻花', legend: true, scene: 'yard' },
  forest: { name: '森林精靈', fx: '飛螢火蟲', legend: true, scene: 'forest' },
  cloud: { name: '雲朵夢境', fx: '飄雲朵', legend: true, scene: 'clouds' },
  // 節日套：只在那個節日的限定商店賣，不進抽獎。view＝預覽時的背景
  xmas: { name: '糖霜薑餅', fx: '飄雪花', fest: 'xmas', view: 'snow' },
  cny: { name: '金橘迎春', fx: '灑金箔', fest: 'cny', view: 'yard' },
  mooncake: { name: '桂花月餅', fx: '飄桂花', fest: 'moon', view: 'observatory' },
  halloween: { name: '南瓜魔法', fx: '飛蝙蝠', fest: 'halloween', view: 'maple' },
};
export const isLegendSet = (th) => !!THEMES[th]?.legend;
export const EPIC_SETS = Object.keys(THEMES).filter((th) => !THEMES[th].scene && !THEMES[th].fest);
export const FEST_SETS = Object.keys(THEMES).filter((th) => THEMES[th].fest);
/** 傳說、神話、節日套的版型都跟草莓牛奶一樣，倉鼠的動作圖層共用 */
export const sharesArt = (th) => !!(THEMES[th]?.scene || THEMES[th]?.fest);
export const MYTH_SETS = Object.keys(THEMES).filter((th) => THEMES[th].myth);
export const LEGEND_SETS = Object.keys(THEMES).filter(isLegendSet);
/** 璀璨珍藏：最早的 5 件傳說（RARES，存檔欄位跟別套不一樣，所以另外處理） */
export const GEM = 'gem';
export const GEM_SET = { name: '璀璨珍藏', fx: '閃金光' };
export const setName = (th) => (th === GEM ? GEM_SET : THEMES[th]).name;
export const THEME_PRICE = { house: 400, bowl: 250, bottle: 220, wheel: 450, bed: 380, tunnel: 330, sandbath: 200, lamp: 220 };
const PIECE_NAME = { house: '小屋', bowl: '食碗', bottle: '水瓶', wheel: '跑輪', bed: '床窩', tunnel: '隧道', sandbath: '砂盆', lamp: '夜燈' };
export const themedName = (piece, theme) => `${THEMES[theme].name}${PIECE_NAME[piece]}`;
/** 主題夜燈是裝飾（lamp_berry…） */
export const isThemeLamp = (k) => k.startsWith('lamp_') && !!THEMES[k.slice(5)];
/** 把一件主題款擺上去（家具換掉同一格、砂盆換外觀、夜燈擺出來） */
function putThemed(s, piece, theme) {
  if (FURNITURE[piece]) return { ...s, placed: { ...s.placed, [piece]: theme } };
  if (piece === 'sandbath') return { ...s, skins: { ...s.skins, sandbath: theme }, decos: { ...s.decos, sandbath: { placed: true } } };
  return { ...s, decos: { ...s.decos, [`lamp_${theme}`]: { placed: true } } };
}
/** 這一套有幾件（滿 8 件就是收齊） */
export const setCount = (s, th) => (th === GEM ? Object.keys(RARES).filter((k) => hasRare(s, k)).length : Object.keys(THEME_PRICE).filter((p) => s.themed?.[`${p}_${th}`]).length);
export const setDone = (s, th) => setCount(s, th) === (th === GEM ? Object.keys(RARES).length : Object.keys(THEME_PRICE).length);
/** 整套換上：有的那幾件全部擺上 */
export function placeTheme(s0, th0) {
  let s = ensure(s0);
  if (th0 === GEM) {
    const got = Object.keys(RARES).filter((k) => hasRare(s, k));
    if (!got.length) throw new Error('這套還沒有東西');
    for (const k of got) s = placePrize(s, { kind: 'rare', key: k });
    return s;
  }
  const theme = th0;
  const owned = Object.keys(THEME_PRICE).filter((p) => s.themed[`${p}_${theme}`]);
  if (!owned.length) throw new Error('這套還沒有東西');
  for (const p of owned) s = putThemed(s, p, theme);
  return s;
}
/** 同一套 8 件都擺在房間裡：回傳那套的名字，房間會有特效 */
export const fullTheme = (s) => Object.keys(THEMES).find((th) => Object.keys(THEME_PRICE).every((p) => (FURNITURE[p] ? s.placed?.[p] === th
  : p === 'sandbath' ? s.decos?.sandbath?.placed && s.skins?.sandbath === th : s.decos?.[`lamp_${th}`]?.placed)))
  ?? (Object.values(RARES).every((v) => !v.slot || s.placed?.[v.slot] === 'r') && s.decos?.rare_lamp?.placed ? GEM : null);
/** 夜燈：擺出來或收起來（擁有的主題夜燈、檯燈、星星燈都可以同時擺） */
export function toggleLamp(s0, key) {
  const s = ensure(s0);
  if (!s.decos[key] && !s.themed[key]) throw new Error('還沒有這個');
  return { ...s, decos: { ...s.decos, [key]: { ...(s.decos[key] ?? {}), placed: !s.decos[key]?.placed } } };
}
/** 砂盆當家具擺：0＝收起來、null＝原本的綠色、主題名＝那一款 */
export function placeSandbath(s0, choice) {
  const s = ensure(s0);
  if (choice === 0) return { ...s, decos: { ...s.decos, sandbath: { ...(s.decos.sandbath ?? {}), placed: false } } };
  if (choice && !s.themed[`sandbath_${choice}`]) throw new Error('還沒有這個');
  return { ...s, skins: { ...s.skins, sandbath: choice ?? null }, decos: { ...s.decos, sandbath: { ...(s.decos.sandbath ?? {}), placed: true } } };
}
/** 砂盆外觀：null＝原本的綠色 */
export function setSkin(s0, piece, theme) {
  const s = ensure(s0);
  if (theme && !s.themed[`${piece}_${theme}`]) throw new Error('還沒有這個');
  return { ...s, skins: { ...s.skins, [piece]: theme } };
}
/** 裝飾：wall＝掛在牆上；img 沒寫就是 deco_<key> */
export const DECOS = {
  rug: { name: '地毯', price: 80, stars: 0 },
  bedding: { name: '木屑堆', price: 0, stars: 0, img: 'floor_bedding', basic: true },
  plant: { name: '盆栽', price: 120, stars: 5 },
  blocks: { name: '積木', price: 90, stars: 3, img: 'floor_blocks' },
  jar: { name: '瓜子罐', price: 100, stars: 5, img: 'jar_1' },
  sandbath: { name: '沙浴盆', price: 0, stars: 0, img: 'floor_sandbath', basic: true },
  seesaw: { name: '蹺蹺板', price: 160, stars: 10, img: 'floor_seesaw' },
  lamp: { name: '檯燈', price: 200, stars: 15 },
  sofa: { name: '迷你沙發', price: 220, stars: 15, img: 'floor_sofa' },
  swing: { name: '鞦韆', price: 240, stars: 18, img: 'floor_swing' },
  frame: { name: '瓜子掛畫', price: 90, stars: 3, img: 'wall_frame', wall: true },
  garland: { name: '彩旗', price: 110, stars: 6, img: 'wall_garland', wall: true },
  clock: { name: '時鐘', price: 120, stars: 5, img: 'wall_clock', wall: true },
  shelf: { name: '層架', price: 140, stars: 10, img: 'wall_shelf', wall: true },
  curtain: { name: '窗簾', price: 150, stars: 8, img: 'wall_curtain', wall: true },
};
/** 頭飾（翅膀也算）：一次戴一個，存在 s.hats；戴著的是 s.hat。tier＝抽獎的品質 */
export const HATS = {
  sprout: { name: '嫩芽', tier: 'epic' }, egg: { name: '荷包蛋帽', tier: 'epic' }, toast: { name: '迷你吐司', tier: 'epic' }, orange: { name: '橘子皮', tier: 'epic' },
  leaf: { name: '葉子帽', tier: 'epic' }, bow: { name: '粉紅蝴蝶結', tier: 'epic' }, cherry: { name: '櫻桃髮夾', tier: 'epic' },
  mushroom: { name: '蘑菇帽', tier: 'legend' }, strawberry: { name: '草莓帽', tier: 'legend' }, sailor: { name: '水手帽', tier: 'legend' }, daisy: { name: '雛菊花環', tier: 'legend' },
  bee: { name: '蜜蜂翅膀', tier: 'legend' }, crown: { name: '小皇冠', tier: 'legend' }, witch: { name: '星月巫師帽', tier: 'legend' },
};
/** 戴上（null＝拿下來） */
export function wearHat(s0, key) {
  const s = ensure(s0);
  if (key && !s.hats[key]) throw new Error('還沒有這個');
  return { ...s, hat: key || null };
}
/**
 * 大型家具：倉鼠會自己上去玩。存在 s.decos['big_<key>']。
 * myth＝神話自選、set＝收齊那套就送、days／entries／goals／together＝記帳天數、記帳筆數、完成的存錢目標、在一起的天數
 */
export const BIG = {
  flowerwheel: { name: '花朵摩天輪', myth: true }, carousel: { name: '旋轉木馬', myth: true }, train: { name: '小小火車', myth: true },
  piano: { name: '迷你鋼琴', myth: true }, berry_bath: { name: '草莓泡泡浴', myth: true }, telescope: { name: '星空望遠鏡', myth: true },
  aquarium: { name: '透明水族箱', myth: true }, rainbow_swing: { name: '彩虹鞦韆', myth: true }, candy: { name: '棉花糖機', myth: true },
  starwheel: { name: '星空摩天輪', set: 'galaxy' }, castle: { name: '天空城堡', set: 'gem' }, spring: { name: '草莓溫泉', set: 'cake' }, pearl: { name: '珍珠貝殼床', set: 'shell' },
  treehouse: { name: '花朵樹屋', set: 'sakura' }, acorn: { name: '橡果樹屋', set: 'forest' }, moon_swing: { name: '月亮鞦韆', set: 'cloud' },
  piggy: { name: '黃金存錢筒', days: 30 }, hundred: { name: '百日小屋', days: 100 }, anniversary: { name: '週年城堡', days: 365 },
  desk: { name: '記帳書桌', entries: 1000 }, fountain: { name: '水晶許願池', goals: 1 }, treasure: { name: '寶藏島', goals: 3 },
  globe: { name: '星空水晶球', together: 200 }, amber: { name: '琥珀樹屋', together: 1000 },
};
export const isBig = (k) => k.startsWith('big_') && !!BIG[k.slice(4)];
/** 怎麼拿到（給還沒有的人看） */
export const bigHow = (k) => { const b = BIG[k]; return b.myth ? '神話自選' : b.set ? `收齊${setName(b.set)}` : b.days ? `記帳 ${b.days} 天` : b.entries ? `記 ${b.entries} 筆帳` : b.goals ? `完成 ${b.goals} 個存錢目標` : `一起 ${b.together} 天`; };
/** 達成了就送（拿過的不會收回）。回傳 { s, got: [key] } */
export function grantBig(s0, { days = 0, entries = 0, goals = 0, together = 0 } = {}) {
  const s = ensure(s0); const now = { days, entries, goals, together };
  const got = Object.keys(BIG).filter((k) => !s.decos[`big_${k}`] && !BIG[k].myth && (BIG[k].set ? setDone(s, BIG[k].set) : ['days', 'entries', 'goals', 'together'].some((f) => BIG[k][f] && now[f] >= BIG[k][f])));
  if (!got.length) return { s: s0, got };
  return { s: { ...s, decos: { ...s.decos, ...Object.fromEntries(got.map((k) => [`big_${k}`, { placed: false }])) }, fresh: [...new Set([...s.fresh, ...got.map((k) => `big_${k}`)])] }, got };
}
/** 擺出來或收起來。房間中間只有一個大位置：擺新的，還在那個位置的舊的先收起來；拖到別的地方的不動 */
export function toggleBig(s0, key) {
  const s = ensure(s0); const id = `big_${key}`;
  if (!s.decos[id]) throw new Error('還沒有這個');
  const on = !s.decos[id].placed; const decos = { ...s.decos, [id]: { placed: on } };
  if (on && !s.pos[id]) for (const k of Object.keys(decos)) if (k !== id && isBig(k) && decos[k].placed && !s.pos[k]) decos[k] = { placed: false };
  return { ...s, decos };
}
/** 用掉一次神話自選拿大型家具，先收進布置 */
export function chooseBig(s0, key) {
  const s = ensure(s0); const id = `big_${key}`;
  if (s.furPicks < 1) throw new Error('沒有自選次數');
  if (!BIG[key]?.myth || s.decos[id]) throw new Error('這個已經有了');
  return { ...s, furPicks: s.furPicks - 1, decos: { ...s.decos, [id]: { placed: false } }, fresh: [...new Set([...s.fresh, id])] };
}
/** 節日限定：只有那段時間的限定商店買得到，買了就永遠是你的 */
export const FESTIVALS = [
  { id: 'xmas', name: '聖誕節', from: '12-01', to: '01-06', items: { xmas_tree: { name: '聖誕樹', price: 180 }, xmas_wreath: { name: '花圈', price: 120, wall: true }, xmas_stocking: { name: '聖誕襪', price: 100, wall: true } } },
  { id: 'cny', name: '過年', from: '01-10', to: '02-28', items: { cny_lantern: { name: '紅燈籠', price: 150, wall: true }, cny_orange: { name: '一盤橘子', price: 100 }, cny_envelope: { name: '紅包', price: 88 } } },
  { id: 'moon', name: '中秋', from: '09-01', to: '10-10', items: { moon_cake: { name: '月餅', price: 100 }, moon_lantern: { name: '兔子燈籠', price: 150 } } },
  { id: 'halloween', name: '萬聖節', from: '10-11', to: '11-05', items: { halloween_pumpkin: { name: '南瓜燈', price: 150 } } },
];
export const FESTIVAL_ITEMS = Object.fromEntries(FESTIVALS.flatMap((f) => Object.entries(f.items)));
export const festivalOf = (today) => { const d = today.slice(5); return FESTIVALS.find((f) => (f.from <= f.to ? d >= f.from && d <= f.to : d >= f.from || d <= f.to)) ?? null; }; // 聖誕節跨年
/** 節日套家具的價錢 */
export const FEST_PRICE = { house: 160, wheel: 180, bed: 150, tunnel: 130, bowl: 100, bottle: 90, lamp: 90, sandbath: 80 };
export const festSet = (f) => FEST_SETS.find((th) => THEMES[th].fest === f?.id) ?? null;
/** 場景：星星夠了就能切換 */
// 星星主要靠記帳（每天約 3 顆，連續、累積記帳另外加）：大約每 1–2 週開一個。
// 以後新增的場景接在後面，每個比上一個多 35–40 顆就好，不要越拉越遠
// set＝收齊那套傳說家具就有；myth＝抽到神話可以選；live＝會動（ui/LiveScene.jsx 疊在底圖上）
export const SCENES = {
  room: { name: '房間', stars: 0, day: 'bg_room_day', night: 'bg_room_night' },
  kitchen: { name: '廚房', stars: 10, day: 'bg_kitchen' },
  jam: { name: '草莓果醬舖', stars: 25, day: 'bg_jam' },
  garden: { name: '花園', stars: 45, day: 'bg_garden_day', night: 'bg_garden_night' },
  maple: { name: '楓葉林地', stars: 70, day: 'bg_maple' },
  beach: { name: '海邊', stars: 95, day: 'bg_beach' },
  observatory: { name: '月光閣樓', stars: 125, day: 'bg_observatory', night: 'bg_observatory' },
  snow: { name: '雪地', stars: 155, day: 'bg_snow' },
  sakura: { name: '櫻花湖畔', stars: 190, day: 'bg_sakura' },
  camp: { name: '星空露營', stars: 225, day: 'bg_camp' },
  island: { name: '寶藏小島', stars: 260, day: 'bg_island' },
  aurora: { name: '極光雪屋', stars: 295, day: 'bg_aurora' },
  skycity: { name: '天空之城', stars: 330, day: 'bg_skycity' },
  galaxy: { name: '永恆星空', set: 'galaxy', day: 'bg_galaxy' },
  cafe: { name: '雨天咖啡館', set: 'cake', day: 'bg_cafe' },
  ocean: { name: '海底玻璃屋', set: 'shell', day: 'bg_ocean' },
  yard: { name: '櫻花庭院', set: 'sakura', day: 'bg_yard' },
  forest: { name: '魔法森林', set: 'forest', day: 'bg_forest' },
  clouds: { name: '雲端城堡', set: 'cloud', day: 'bg_clouds' },
  train: { name: '櫻花列車', myth: true, day: 'bg_train', live: true },
  festival: { name: '夏日祭典', myth: true, day: 'bg_festival', live: true },
};
export const MYTH_SCENES = Object.keys(SCENES).filter((k) => SCENES[k].myth);
/** 這個場景能不能用 */
export const sceneOpen = (s, k) => { const c = SCENES[k]; return c.set ? setDone(s, c.set) : c.myth ? !!s.scenes?.[k] : s.stars >= c.stars; };
export const openScenes = (s) => Object.keys(SCENES).filter((k) => sceneOpen(s, k));
/** 剛解鎖、還沒通知過的場景。sceneTold＝通知過的；sceneFresh＝通知過但還沒去看（標 NEW） */
export const newScenes = (s) => openScenes(s).filter((k) => !(s.sceneTold ?? []).includes(k));
export const tellScenes = (s) => { const n = newScenes(s); return { ...s, sceneTold: [...(s.sceneTold ?? []), ...n], sceneFresh: [...new Set([...(s.sceneFresh ?? []), ...n])].filter((k) => k !== s.scene) }; };
export const decoInfo = (k) => (isBig(k) ? BIG[k.slice(4)] : null) ?? DECOS[k] ?? FESTIVAL_ITEMS[k] ?? RARES[k] ?? (isThemeLamp(k) ? { name: themedName('lamp', k.slice(5)) } : { name: k });
/** 瓜子罐：瓜子越多罐子越滿 */
export const jarImg = (seeds) => (seeds >= 500 ? 'jar_3' : seeds >= 150 ? 'jar_2' : 'jar_1');
/** 食物：價格、加多少飽足度、加星星 */
export const FOODS = {
  seed: { name: '瓜子', price: 3, full: 10, stars: 0 },
  carrot: { name: '紅蘿蔔', price: 8, full: 20, stars: 0 },
  apple: { name: '蘋果', price: 8, full: 18, stars: 0 },
  corn: { name: '玉米', price: 12, full: 30, stars: 0 },
  mealworm: { name: '麵包蟲', price: 20, full: 40, stars: 0 },
  oat: { name: '燕麥', price: 4, full: 12, stars: 0 },
  peanut: { name: '花生', price: 6, full: 15, stars: 0 },
  cucumber: { name: '小黃瓜', price: 6, full: 14, stars: 0 },
  broccoli: { name: '花椰菜', price: 8, full: 18, stars: 0 },
  blueberry: { name: '藍莓', price: 9, full: 18, stars: 0 },
  pear: { name: '西洋梨', price: 9, full: 20, stars: 0 },
  strawberry: { name: '草莓', price: 10, full: 22, stars: 0 },
  pumpkin: { name: '南瓜', price: 11, full: 25, stars: 0 },
  walnut: { name: '核桃', price: 14, full: 30, stars: 0 },
  egg: { name: '水煮蛋', price: 18, full: 36, stars: 0 },
  shrimp: { name: '蝦仁', price: 22, full: 40, stars: 0 },
  chicken: { name: '雞胸肉', price: 25, full: 45, stars: 0 },
};

/** 一次性的里程碑任務 */
export const STREAK_GOALS = [[3, 40], [7, 100], [14, 200], [30, 500]];
export const TOTAL_GOALS = [[10, 80], [30, 200], [100, 600], [365, 2000]];
export const DAILY_RECORD = 30;   // 今天有記帳
export const DAILY_STREAK_BONUS = 3; // 連續每多一天 +3，最多 +30

const AUTO_SOURCES = new Set(['recurring', 'dividend', 'stock', 'cw_import', 'moneyplus_import']);

export const dayOf = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const prevDay = (day) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() - 1); return dayOf(d); };

export function initHamster(now = Date.now()) {
  return {
    v: 1, name: '倉鼠', seeds: 60, stars: 0, full: 80, fullAt: now,
    owned: { house: 1, bowl: 1, bottle: 1, wheel: 0, bed: 0, tunnel: 0 },
    placed: { house: 1, bowl: 1, bottle: 1, wheel: 0, bed: 0, tunnel: 0 },
    decos: {}, food: { seed: 5 },
    claimed: { day: null, streak: [], total: [] },
    pet: { day: null, n: 0 },
  };
}

/** 現在的飽足度（0–100） */
const decayH = (s) => DECAY_HOURS * byLevel(s, 'house', HOUSE_SLOW);
export const fullNow = (s, now = Date.now()) => {
  // 吃了蛋白質（slowUntil 之前）餓得慢一半
  const slow = Math.max(0, Math.min(now, s.slowUntil ?? 0) - s.fullAt);
  return Math.max(0, Math.min(100, s.full - (now - s.fullAt - slow * SLOW_RATE) / (decayH(s) * HOUR)));
};

/** 自己記的帳總共幾筆（自動產生、匯入的不算） */
export const ownEntries = (transactions) => transactions.reduce((n, t) => n + (t.created_at && !AUTO_SOURCES.has(t.source) ? 1 : 0), 0);
/** 有自己記帳的日子（照新增的時間算，補記以前的帳也算今天；自動產生、匯入的不算） */
export function recordDays(transactions) {
  const days = new Set();
  for (const t of transactions) {
    if (!t.created_at || AUTO_SOURCES.has(t.source)) continue;
    days.add(dayOf(t.created_at));
  }
  return days;
}

/** 連續記帳天數：今天還沒記就從昨天往回算 */
export function streakOf(days, today) {
  let d = days.has(today) ? today : prevDay(today);
  let n = 0;
  while (days.has(d)) { n += 1; d = prevDay(d); }
  return n;
}

/** 任務清單：[{ id, title, reward, done(可以領), claimed }] */
export const PER_ENTRY = 5;      // 今天每記一筆 5 顆
export const ENTRY_CAP = 10;     // 一天最多算 10 筆
export const WEEK_DAYS = 5; export const WEEK_REWARD = 100;    // 這週記滿 5 天（再給 3 顆星）
export const MONTH_DAYS = 20; export const MONTH_REWARD = 300; // 這個月記滿 20 天（再給 10 顆星）
const weekStart = (today) => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayOf(d); };
export function tasksOf(s, days, today, entriesToday = 0) {
  const streak = streakOf(days, today);
  const daily = DAILY_RECORD + Math.min(30, Math.max(0, streak - 1) * DAILY_STREAK_BONUS);
  const counted = Math.min(ENTRY_CAP, entriesToday);
  const paid = s.claimed.entries?.day === today ? s.claimed.entries.n : 0;
  const ws = weekStart(today); const ms = today.slice(0, 7);
  const weekDays = [...days].filter((d) => d >= ws && d <= today).length;
  const monthDays = [...days].filter((d) => d.startsWith(ms)).length;
  const list = [
    { id: 'daily', title: '今天記帳', sub: streak > 1 ? `🔥 ${streak}` : '', reward: daily, stars: 1, tickets: 1, done: days.has(today), claimed: s.claimed.day === today || (s.claimed.days ?? []).includes(today) },
    { id: 'week', title: `這週記帳 ${WEEK_DAYS} 天`, sub: `${Math.min(weekDays, WEEK_DAYS)}/${WEEK_DAYS}`, reward: WEEK_REWARD, stars: 3, done: weekDays >= WEEK_DAYS, claimed: s.claimed.week === ws },
    { id: 'month', title: `這個月記帳 ${MONTH_DAYS} 天`, sub: `${Math.min(monthDays, MONTH_DAYS)}/${MONTH_DAYS}`, reward: MONTH_REWARD, stars: 10, done: monthDays >= MONTH_DAYS, claimed: s.claimed.month === ms },
  ];
  for (const [n, r] of STREAK_GOALS) list.push({ id: `streak:${n}`, title: `連續記帳 ${n} 天`, sub: `${Math.min(streak, n)}/${n}`, reward: r, stars: Math.round(n / 2), done: streak >= n, claimed: s.claimed.streak.includes(n) });
  for (const [n, r] of TOTAL_GOALS) list.push({ id: `total:${n}`, title: `累積記帳 ${n} 天`, sub: `${Math.min(days.size, n)}/${n}`, reward: r, stars: Math.round(n / 3), done: days.size >= n, claimed: s.claimed.total.includes(n) });
  return list;
}

/** 領任務獎勵 */
export function claim(s, id, days, today, entriesToday = 0) {
  const t = tasksOf(s, days, today, entriesToday).find((x) => x.id === id);
  if (!t || !t.done || t.claimed || t.reward <= 0) throw new Error('還不能領');
  const claimed = { ...s.claimed, streak: [...s.claimed.streak], total: [...s.claimed.total] };
  if (id === 'daily') { claimed.day = today; claimed.days = [...(s.claimed.days ?? []), today].slice(-14); }
  else if (id === 'entries') claimed.entries = { day: today, n: Math.min(ENTRY_CAP, entriesToday) };
  else if (id === 'week') claimed.week = weekStart(today);
  else if (id === 'month') claimed.month = today.slice(0, 7);
  else if (id.startsWith('streak:')) claimed.streak.push(Number(id.split(':')[1]));
  else claimed.total.push(Number(id.split(':')[1]));
  return { ...s, seeds: s.seeds + t.reward, stars: s.stars + (t.stars ?? 0), tickets: (s.tickets ?? 0) + (t.tickets ?? 0), claimed }; // 每天記帳另外送一張抽獎券
}

export function buyFood(s, key, qty = 1) {
  const f = FOODS[key];
  const cost = f.price * qty;
  needSeeds(s, cost);
  return { ...s, seeds: s.seeds - cost, food: { ...s.food, [key]: (s.food[key] ?? 0) + qty } };
}

// ---------- 食物：分三類，各有用處；同一種一直吃會膩；每天想吃一種；吃過的記進圖鑑 ----------
/** 蔬果：順便補水（飽足度的這個比例）；蛋白質：之後幾小時餓得慢；堅果穀物：只加飽 */
export const FOOD_KIND = {
  seed: 'nut', peanut: 'nut', walnut: 'nut', oat: 'nut',
  carrot: 'veg', apple: 'veg', corn: 'veg', cucumber: 'veg', broccoli: 'veg', blueberry: 'veg', pear: 'veg', strawberry: 'veg', pumpkin: 'veg',
  mealworm: 'meat', egg: 'meat', shrimp: 'meat', chicken: 'meat',
};
export const VEG_WATER = 0.8;
export const MEAT_SLOW_HOURS = 4;
export const SLOW_RATE = 0.5;
export const BORED_HALF = 2;   // 同一種已經連吃 2 次，第 3 次起飽足減半
export const BORED_REFUSE = 4; // 連吃 4 次，第 5 次不吃
export const CRAVE_SEEDS = 20;
/** 最近連續吃了幾次這一種 */
export function boredOf(s, key) {
  let n = 0;
  for (let i = (s.recent ?? []).length - 1; i >= 0 && s.recent[i] === key; i--) n++;
  return n;
}
/** 今天想吃什麼（瓜子以外，每天換、每隻不同） */
export function craveOf(s, today) {
  const keys = Object.keys(FOODS).filter((k) => k !== 'seed');
  let x = 2166136261;
  for (const c of `${today}|${s.name ?? ''}`) x = Math.imul(x ^ c.codePointAt(0), 16777619);
  return keys[(x >>> 0) % keys.length];
}

export const STASH_FULL = 85;  // （舊版：太飽還餵會藏起來；現在餵了都直接吃，之前藏的照樣會拿出來吃）
export const STASH_MAX = 8;
/** fromBowl：食盆裡的（已經從背包拿出來了，不再扣背包；盆裡只剩吃膩的也會吃，只是飽足減半） */
export function feed(s, key, now = Date.now(), { fromBowl = false } = {}) {
  if (!fromBowl && !(s.food[key] > 0)) throw new Error('沒有這個食物了');
  const f = FOODS[key];
  const food = fromBowl ? s.food : { ...s.food, [key]: s.food[key] - 1 };
  const cur = fullNow(s, now); // 吃飽了還是會吃（就是想餵），飽足度最多到 100
  const bored = boredOf(s, key);
  if (!fromBowl && bored >= BORED_REFUSE) throw new Error('吃膩了');
  const kind = FOOD_KIND[key];
  const gain = bored >= BORED_HALF ? Math.round(f.full / 2) : f.full;
  const today = dayOf(now);
  const crave = key === craveOf(s, today) && s.craveDay !== today;
  const water = kind === 'veg' ? { water: Math.min(100, waterNow(s, now) + Math.round(f.full * VEG_WATER)), waterAt: now } : {};
  const slow = kind === 'meat' ? { slowUntil: now + MEAT_SLOW_HOURS * HOUR } : {};
  return {
    ...s, ...water, ...slow,
    full: Math.min(100, cur + gain), fullAt: now, stars: s.stars + f.stars, food, stashed: false,
    recent: [...(s.recent ?? []), key].slice(-6), ate: { ...(s.ate ?? {}), [key]: true },
    seeds: s.seeds + (crave ? CRAVE_SEEDS : 0), ...(crave ? { craveDay: today } : {}),
    fedInfo: { half: bored >= BORED_HALF, crave },
  };
}

/** 摸摸：每天前幾次加一顆星 */
export function pet(s, today) {
  const n = s.pet.day === today ? s.pet.n : 0;
  return { ...s, pet: { day: today, n: n + 1 }, stars: s.stars + (n < PET_DAILY ? 1 : 0) };
}

/** 買家具、升級：只能一級一級來。擺著主題或傳說外觀的話，外觀不換 */
export function buyFurniture(s, slot, tier, now = Date.now()) {
  const cur = s.owned[slot] ?? 0;
  if (tier !== cur + 1) throw new Error('要先買前一級');
  const [price, stars] = FURNITURE[slot].tiers[tier - 1];
  needStars(s, stars);
  needSeeds(s, price);
  const look = s.placed?.[slot];
  // 先把飽足、水算到現在，升級之後才用新的速度，前面的不會跟著變
  const settle = slot === 'house' ? { full: fullNow(s, now), fullAt: now } : slot === 'bottle' ? { water: waterNow(s, now), waterAt: now } : {};
  return { ...s, ...settle, seeds: s.seeds - price, owned: { ...s.owned, [slot]: tier }, placed: { ...s.placed, [slot]: look && typeof look !== 'number' ? look : tier } };
}

export function setScene(s, key) {
  const sc = SCENES[key];
  if (!sc) throw new Error('沒有這個場景');
  if (sc.stars != null) needStars(s, sc.stars);
  else if (!sceneOpen(s, key)) throw new Error(sc.set ? `收齊「${THEMES[sc.set].name}」就能去` : '抽到神話可以選');
  return { ...s, scene: key, sceneFresh: (s.sceneFresh ?? []).filter((k) => k !== key) };
}
/** 補償／禮物：裝飾（沒有的才加、直接擺出來）、瓜子、星星、抽獎券。回傳 [新存檔, 收到的名字] */
export function applyGift(s, g = {}) {
  let n = { ...s, decos: { ...s.decos } };
  const got = [];
  for (const k of Array.isArray(g.decos) ? g.decos : []) {
    if (!DECOS[k] || n.decos[k]) continue;
    n.decos[k] = { placed: true }; got.push(DECOS[k].name);
  }
  for (const k of Array.isArray(g.furs) ? g.furs : []) {
    if (!FURS[k] || n.furs?.[k]) continue;
    n.furs = { ...(n.furs ?? {}), [k]: true }; got.push(`毛色${FURS[k].name}`);
  }
  // 收回毛色（測試時送的）
  const back = (Array.isArray(g.takeFurs) ? g.takeFurs : []).filter((k) => n.furs?.[k]);
  if (back.length) {
    n.furs = Object.fromEntries(Object.entries(n.furs).filter(([k]) => !back.includes(k)));
    if (back.includes(n.fur)) n.fur = null;
    got.push(`收回 ${back.length} 種測試毛色`);
  }
  for (const [f, label] of [['seeds', '瓜子'], ['stars', '星星'], ['tickets', '抽獎券']]) {
    if (g[f] > 0) { n[f] = (n[f] ?? 0) + g[f]; got.push(`${label} ${g[f]}`); }
  }
  // 直接設定數字（例如測試時拿太多的星星調回來）
  const LABEL = { seeds: '瓜子', stars: '星星', tickets: '抽獎券' };
  for (const [f, v] of Object.entries(g.set ?? {})) if (LABEL[f] && Number.isFinite(v) && v >= 0) { n[f] = v; got.push(`${LABEL[f]}調成 ${v}`); }
  return [n, got];
}

/** 換毛色（null＝原本的銀狐） */
export function setFur(s, key) {
  if (key && !s.furs?.[key]) throw new Error('還沒有這個毛色');
  return { ...s, fur: key || null };
}

/** 布置：家具換成已經有的某一級，或收起來（0） */
export function place(s, slot, tier) {
  const ok = tier === 'r' ? !!s.rares?.[slot] : THEMES[tier] ? !!s.themed?.[`${slot}_${tier}`] : tier <= (s.owned[slot] ?? 0);
  if (!ok) throw new Error('還沒有這個');
  return { ...s, placed: { ...s.placed, [slot]: tier } };
}
export const toggleDeco = (s, key) => ({ ...s, decos: { ...s.decos, [key]: { placed: !s.decos[key]?.placed } } });

/** 心情：難過（餓、沒水、太髒）／普通。睡不睡覺看有沒有人理牠（畫面那邊決定），不看時間 */
export function moodOf(s, now = Date.now()) {
  return needsOf(s, now).some((n) => n.bad) ? 'sad' : 'ok';
}

// ======================= 第一批：簽到、每日任務、成就、抽獎、限定商店 =======================

/**
 * 布置時往前（dir 1）或往後（-1）一層：跟看得到有重疊的下一件交換。
 * list：[{ key, z, x, y, w, h }]，照畫的順序（z 一樣時後面的蓋前面）。回傳新的 z；那個方向沒有東西就是 null
 */
export function layerStep(list, key, dir) {
  const i = list.findIndex((t) => t.key === key); const me = list[i];
  if (!me) return null;
  const hit = (t) => Math.abs(t.x - me.x) < (t.w + me.w) * 0.42 && t.y - t.h * 0.9 < me.y && me.y - me.h * 0.9 < t.y;
  const next = list.map((t, k) => ({ z: t.z, k, t })).filter(({ t, k, z }) => k !== i && hit(t) && (dir > 0 ? z > me.z || (z === me.z && k > i) : z < me.z || (z === me.z && k < i)))
    .sort((a, b) => dir * (a.z - b.z || a.k - b.k));
  if (!next.length) return null;
  const a = next[0].z; const b = next[1]?.z; // 留 10 的間隔，中間塞得下阿山在家具上的動作；再過去那件很近就停在兩件中間
  if (b != null && Math.abs(b - a) < 20 && Math.abs(b - a) >= 2) return Math.round((a + b) / 2);
  return Math.max(2, a + dir * 10);
}

/** 每次存檔蓋一個記號。讀回來的記號不是這台蓋的，就是別台裝置存的 */
const mine = new Set();
export const stamp = (s) => { const rev = Math.random().toString(36).slice(2, 11); mine.add(rev); return { ...s, rev }; };
export const seenRev = (s) => { if (s?.rev) mine.add(s.rev); };
export const fromElsewhere = (s) => !!s?.rev && !mine.has(s.rev);

/** 舊存檔補上新欄位 */
export function ensure(s) {
  const n = normal(s);
  // 第一次有這兩個欄位的舊存檔：已經解鎖的當作知道了，不要一次跳一堆
  return { ...n, sceneTold: n.sceneTold ?? openScenes(n), sceneFresh: n.sceneFresh ?? [] };
}
function normal(s) {
  return {
    ...s,
    pos: s.pos ?? {}, layer: s.layer ?? {}, // layer：手動往前、往後調了多少
    signin: s.signin ?? { last: null, day: 0, total: 0, cards: 0 },
    extra: s.extra ?? { day: null, ids: [] },
    stats: { feeds: 0, pets: 0, draws: 0, sinceRare: 0, ...(s.stats ?? {}) },
    badges: s.badges ?? [],
    tickets: s.tickets ?? 0,
    owned: { ...s.owned }, decos: { bedding: { placed: true }, sandbath: { placed: true }, ...(s.decos ?? {}) },
    limited: s.limited ?? { week: null, bought: [] },
    water: s.water ?? 100, waterAt: s.waterAt ?? Date.now(),
    dropsAt: s.dropsAt ?? Date.now(), poopsAt: s.poopsAt ?? Date.now(),
    log: s.log?.day ? s.log : { day: null, feeds: 0, pets: 0 },
    stash: s.stash ?? [],
    furPicks: s.furPicks ?? 0, found: s.found ?? {}, fresh: s.fresh ?? [],
    bowl: s.bowl ?? [], bowlAt: s.bowlAt ?? null,
    born: s.born ?? dayOf(Date.now()),
    run: s.run ?? { km: 0, day: null, today: 0, at: Date.now() },
    farm: s.farm ?? { at: null },
    games: s.games?.day ? { day: s.games.day, seeds: s.games.seeds ?? 0, n: typeof s.games.n === 'number' ? { catch: s.games.n } : s.games.n } : { day: null, n: {}, seeds: 0 },
    intro: s.intro ?? false,
    fav: s.fav ?? Object.keys(FOODS)[Math.floor(Math.random() * Object.keys(FOODS).length)],
    favKnown: s.favKnown ?? false,
    trait: s.trait ?? TRAITS[Math.floor(Math.random() * TRAITS.length)],
    quests: s.quests ?? [],
    scene: SCENES[s.scene] ? s.scene : 'room',
    rares: s.rares ?? {},
    diary: s.diary ?? {},
    themed: s.themed ?? {},
    skins: s.skins ?? {},
    want: s.want ?? null,
    hats: s.hats ?? {}, hat: s.hats?.[s.hat] ? s.hat : null,
  };
}
const addDays = (day, n) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return dayOf(d); };

// ---------- 簽到：7 天一輪，第 7 天大獎；斷一天可以用補簽卡接上 ----------
export const SIGNIN_REWARDS = [
  { seeds: 5 }, { seeds: 6 }, { seeds: 8, food: ['corn', 1] }, { seeds: 10 }, { seeds: 12, food: ['apple', 2] }, { seeds: 15 },
  { seeds: 30, tickets: 1, food: ['mealworm', 2] },
];
/** 今天簽到的狀況：{ done, day（今天是第幾天 1–7）, broken（斷了）, canPatch（可以用補簽卡） } */
export function signinState(s, today) {
  const g = ensure(s).signin;
  if (g.last === today) return { done: true, day: g.day, broken: false, canPatch: false };
  const cont = g.last === addDays(today, -1);
  const missedOne = g.last === addDays(today, -2);
  const next = cont ? (g.day % 7) + 1 : 1;
  return { done: false, day: next, broken: !!g.last && !cont, canPatch: missedOne && g.cards > 0, patchDay: (g.day % 7) + 1 };
}
export function signIn(s0, today, { patch = false } = {}) {
  const s = ensure(s0);
  const st = signinState(s, today);
  if (st.done) throw new Error('今天簽過了');
  if (patch && !st.canPatch) throw new Error('不能補簽');
  const day = patch ? ((st.patchDay % 7) + 1) : st.day; // 補簽：昨天那格算補上，今天接下一格
  const r = SIGNIN_REWARDS[day - 1];
  const food = { ...s.food };
  if (r.food) food[r.food[0]] = (food[r.food[0]] ?? 0) + r.food[1];
  return {
    ...s, seeds: s.seeds + r.seeds, tickets: s.tickets + (r.tickets ?? 0), food,
    signin: { last: today, day, total: s.signin.total + 1 + (patch ? 1 : 0), cards: s.signin.cards - (patch ? 1 : 0) },
  };
}

// ---------- 每日小任務：每天抽 2 個 ----------
export const EXTRA_TASKS = {
  three: { title: '今天記 3 筆帳', reward: 25 },
  cats: { title: '今天記到 2 種分類', reward: 20 },
  confirm: { title: '確認一筆待確認', reward: 20 },
  morning: { title: '中午前記一筆', reward: 20 },
  clear: { title: '待確認全部處理完', reward: 25 },
};
const hash = (str) => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.codePointAt(0), 16777619); return h >>> 0; };
export function extraOfDay(today) {
  const keys = Object.keys(EXTRA_TASKS);
  const a = hash(`x${today}`) % keys.length;
  let b = hash(`y${today}`) % (keys.length - 1);
  if (b >= a) b += 1;
  return [keys[a], keys[b]];
}
/** 今天新增、自己記的帳（判斷每日任務用） */
export function todayTxns(transactions, today) {
  return transactions.filter((t) => t.created_at && dayOf(t.created_at) === today && !['recurring', 'dividend', 'stock', 'cw_import', 'moneyplus_import'].includes(t.source));
}
/** pendingLeft：還沒處理的待確認筆數 */
export function extraTasks(s0, txns, today, pendingLeft = 0) {
  const s = ensure(s0);
  const done = {
    three: txns.length >= 3,
    cats: new Set(txns.map((t) => t.category_id).filter(Boolean)).size >= 2,
    confirm: txns.some((t) => t.pending_item_id),
    morning: txns.some((t) => new Date(t.created_at).getHours() < 12),
    clear: pendingLeft === 0 && txns.length > 0,
  };
  const claimed = s.extraDays?.[today] ?? (s.extra.day === today ? s.extra.ids : []);
  let ids = extraOfDay(today);
  // 沒有待確認可以處理的時候，「確認一筆」做不到，換成別的
  if (pendingLeft === 0 && ids.includes('confirm') && !done.confirm && !claimed.includes('confirm')) ids = ids.map((id) => (id === 'confirm' ? ['three', 'cats', 'morning'].find((k) => !ids.includes(k)) : id));
  return ids.map((id) => ({ id: `x:${id}`, key: id, ...EXTRA_TASKS[id], done: done[id], claimed: claimed.includes(id) }));
}
export function claimExtra(s0, key, txns, today, pendingLeft = 0) {
  const s = ensure(s0);
  const t = extraTasks(s, txns, today, pendingLeft).find((x) => x.key === key);
  if (!t || !t.done || t.claimed) throw new Error('還不能領');
  const prev = s.extraDays?.[today] ?? (s.extra.day === today ? s.extra.ids : []);
  const ids = [...prev, key];
  // 兩個都完成送一張補簽卡（最多存 3 張）
  const both = ids.length >= 2;
  const keep = Object.fromEntries(Object.entries({ ...(s.extraDays ?? {}), [today]: ids }).sort().slice(-10));
  return { ...s, seeds: s.seeds + t.reward, extra: { day: today, ids }, extraDays: keep, signin: { ...s.signin, cards: Math.min(3, s.signin.cards + (both ? 1 : 0)) } };
}
/** 記一次今天做了什麼（餵食、摸摸） */
export function bump(s0, key, today) {
  const s = ensure(s0);
  const log = s.log.day === today ? s.log : { day: today, feeds: 0, pets: 0 };
  return { ...s, log: { ...log, day: today, [key]: (log[key] ?? 0) + 1 }, stats: { ...s.stats, [key]: (s.stats[key] ?? 0) + 1 } };
}

/** 璀璨珍藏（傳說）：slot 有寫的是家具（布置時可以換上），沒寫的是裝飾 */
export const RARES = {
  rare_wheel: { name: '金色跑輪', slot: 'wheel' }, rare_house: { name: '水晶小屋', slot: 'house' }, rare_lamp: { name: '星星燈' },
  rare_bed: { name: '雲朵床', slot: 'bed' }, rare_tunnel: { name: '彩虹隧道', slot: 'tunnel' },
};
const hasRare = (s, k) => (RARES[k].slot ? !!s.rares?.[RARES[k].slot] : !!s.decos[k]);

// ---------- 成就 ----------
// 任務（連續 3/7/14/30 天、累積 10/30/100/365 天）和新手任務已經給過獎勵的事，這裡不要再給一次；
// 也不要在已經上線的階段下面補更低的階段，不然領過高階的人會看到「又要再領一次」。
// 每條成就分好幾階：val 是現在的數字，goals 是 [目標, 獎勵, id]。id 存在存檔裡（s.badges），不要改、不要重複
const S = (seeds, tickets, stars) => ({ ...(seeds ? { seeds } : {}), ...(tickets ? { tickets } : {}), ...(stars ? { stars } : {}) });
const count = (o) => Object.values(o ?? {}).filter(Boolean).length;
const decoCount = (s) => Object.keys(DECOS).filter((k) => !DECOS[k].basic && s.decos[k]).length;
const maxed = (s) => Object.keys(FURNITURE).filter((k) => (s.owned[k] ?? 0) >= 3).length;
/** 最長連續記帳天數 */
export function longestStreak(days) {
  let best = 0;
  for (const d of days) { if (days.has(prevDay(d))) continue; let n = 0; let x = d; while (days.has(x)) { n += 1; x = addDays(x, 1); } best = Math.max(best, n); }
  return best;
}
export const BADGE_GROUPS = { record: '記帳', care: '照顧', food: '美食', collect: '收藏', play: '遊玩', skill: '高手', bond: '陪伴' };
/** 跑輪衝刺：點一下跑幾公里。可以很多手指一起點，10 秒 350 下＝1.4 公里 */
export const KM_PER_TAP = 0.004;
const SKILL = ([a, b, c], id) => [[a, S(40), `${id}G1`], [b, S(80, 1), `${id}G2`], [c, S(150, 2, 2), `${id}G3`]];
/** 達到了沒：low 的是越少越好（0 是還沒玩過） */
const reached = (b, v, goal) => (b.low ? v > 0 && v <= goal : v >= goal);
export const BADGE_SERIES = [
  { key: 'days', group: 'record', name: '記帳達人', icon: 'icon_tasks', unit: '天', text: '累積記帳', val: (s, days) => days.size,
    goals: [[50, S(150, 1), 'days50'], [100, S(0, 2), 'days100'], [200, S(300, 3), 'days200'], [500, S(600, 6, 15), 'days500']] },
  { key: 'streak', group: 'record', name: '不中斷', icon: 'icon_signin', unit: '天', text: '最長連續記帳', val: (s, days) => longestStreak(days),
    goals: [[60, S(200, 3, 5), 'st60'], [100, S(300, 5, 10), 'st100'], [200, S(500, 6, 15), 'st200']] },
  { key: 'sign', group: 'record', name: '每天報到', icon: 'stamp_paw', unit: '天', text: '簽到', val: (s) => s.signin.total,
    goals: [[7, S(50), 'sign7'], [30, S(200, 1), 'sign30'], [100, S(300, 3), 'sign100']] },
  { key: 'feed', group: 'care', name: '好好吃飯', icon: 'icon_feed', unit: '次', text: '餵食', val: (s) => s.stats.feeds,
    goals: [[1, S(0, 0, 2), 'feed1'], [50, S(100), 'feed50'], [200, S(150, 1), 'feed200'], [1000, S(300, 3), 'feed1000']] },
  { key: 'pet', group: 'care', name: '摸不停', icon: 'hamster_t_idle', unit: '次', text: '摸摸', val: (s) => s.stats.pets,
    goals: [[100, S(100), 'pet100'], [500, S(150, 1), 'pet500'], [2000, S(300, 3), 'pet2000']] },
  { key: 'clean', group: 'care', name: '愛乾淨', icon: 'floor_sandbath', unit: '次', text: '清理', val: (s) => s.stats.cleans ?? 0,
    goals: [[10, S(40), 'clean10'], [100, S(120, 1), 'clean100'], [500, S(250, 2), 'clean500']] },
  { key: 'dex', group: 'food', name: '美食家', icon: 'food_strawberry', unit: '種', text: '吃過的食物', val: (s) => count(s.ate),
    goals: [[6, S(60), 'dex6'], [12, S(150, 1), 'dex12'], [Object.keys(FOODS).length, S(0, 0, 5), 'dexAll']] },
  { key: 'kinds', group: 'collect', name: '住得舒服', icon: 'house_1', unit: '種', text: '擁有的家具種類', val: (s) => Object.keys(FURNITURE).filter((k) => (s.owned[k] ?? 0) >= 1).length,
    goals: [[Object.keys(FURNITURE).length, S(80), 'all1']] },
  { key: 'max', group: 'collect', name: '豪華裝潢', icon: 'house_3', unit: '件', text: '最高級家具', val: maxed,
    goals: [[1, S(0, 0, 5), 'top'], [3, S(150, 1), 'top3'], [Object.keys(FURNITURE).length, S(0, 3), 'allTop']] },
  { key: 'deco', group: 'collect', name: '佈置高手', icon: 'deco_plant', unit: '件', text: '裝飾', val: decoCount,
    goals: [[3, S(50), 'deco3'], [8, S(120, 1), 'deco8'], [Object.keys(DECOS).filter((k) => !DECOS[k].basic).length, S(200, 2, 5), 'decoAll']] },
  { key: 'themed', group: 'collect', name: '主題收藏家', icon: 'house_berry', unit: '件', text: '主題家具', val: (s) => EPIC_SETS.reduce((a, th) => a + setCount(s, th), 0),
    goals: [[1, S(50), 'th1'], [8, S(150, 2), 'th8'], [EPIC_SETS.length * Object.keys(THEME_PRICE).length, S(500, 5, 10), 'thAll']] },
  { key: 'rare', group: 'collect', name: '傳說獵人', icon: 'house_shell', unit: '件', text: '傳說家具', val: (s) => [GEM, ...LEGEND_SETS].reduce((a, th) => a + setCount(s, th), 0),
    goals: [[1, S(0, 0, 5), 'rare1'], [3, S(150, 2), 'rare3'], [Object.keys(RARES).length, S(300, 5, 10), 'rareAll'], [20, S(400, 5, 10), 'rare20'], [Object.keys(RARES).length + LEGEND_SETS.length * Object.keys(THEME_PRICE).length, S(800, 10, 20), 'rare53']] },
  { key: 'sets', group: 'collect', name: '一套一套收', icon: 'house_galaxy', unit: '套', text: '收齊的傳說、神話套裝', val: (s) => [GEM, ...LEGEND_SETS, ...MYTH_SETS].filter((th) => setDone(s, th)).length,
    goals: [[1, S(200, 3, 5), 'set1'], [3, S(400, 5, 10), 'set3'], [LEGEND_SETS.length + MYTH_SETS.length + 1, S(800, 10, 20), 'setAll']] },
  { key: 'big', group: 'collect', name: '遊樂園園長', icon: 'big_flowerwheel', unit: '件', text: '大型家具', val: (s) => Object.keys(BIG).filter((k) => s.decos[`big_${k}`]).length,
    goals: [[1, S(100, 1), 'big1'], [5, S(200, 3, 5), 'big5'], [12, S(400, 5, 10), 'big12'], [Object.keys(BIG).length, S(800, 10, 20), 'bigAll']] },
  { key: 'hat', group: 'collect', name: '今天戴哪個', icon: 'hat_strawberry', unit: '件', text: '頭飾', val: (s) => count(s.hats),
    goals: [[1, S(50), 'hat1'], [7, S(150, 2), 'hat7'], [Object.keys(HATS).length, S(400, 5, 10), 'hatAll']] },
  { key: 'fur', group: 'collect', name: '百變倉鼠', icon: 'icon_star', unit: '種', text: '神話毛色', val: (s) => count(s.furs),
    goals: [[1, S(100, 2), 'fur1'], [3, S(200, 3), 'fur3'], [Object.keys(FURS).length, S(500, 5, 20), 'furAll']] },
  { key: 'fest', group: 'collect', name: '節日限定', icon: 'gift_closed', unit: '件', text: '節日裝飾', val: (s) => Object.keys(FESTIVAL_ITEMS).filter((k) => s.decos[k]).length,
    goals: [[1, S(40), 'fest1'], [4, S(120, 1), 'fest4'], [8, S(250, 3), 'fest8']] },
  { key: 'festset', group: 'collect', name: '過節要整套', icon: 'house_xmas', unit: '套', text: '收齊的節日家具', val: (s) => FEST_SETS.filter((th) => setDone(s, th)).length,
    goals: [[1, S(150, 2, 3), 'fs1'], [FEST_SETS.length, S(500, 5, 10), 'fsAll']] },
  { key: 'scene', group: 'collect', name: '到處走走', icon: 'icon_camera', unit: '個', text: '解鎖的場景', val: (s) => Object.keys(SCENES).filter((k) => sceneOpen(s, k)).length,
    goals: [[3, S(60), 'sc3'], [6, S(150, 1), 'sc6'], [9, S(250, 3), 'sc9'], [15, S(300, 4), 'sc15'], [Object.keys(SCENES).length, S(500, 5, 10), 'sc21']] },
  { key: 'draw', group: 'play', name: '手氣', icon: 'gacha_machine', unit: '次', text: '抽獎', val: (s) => s.stats.draws,
    goals: [[10, S(0, 1), 'draw10'], [50, S(0, 2), 'draw50'], [150, S(0, 3), 'draw150'], [400, S(0, 6), 'draw400'], [1000, S(0, 10), 'draw1000']] },
  { key: 'game', group: 'play', name: '玩伴', icon: 'floor_blocks', unit: '次', text: '小遊戲', val: (s) => s.stats.games ?? 0,
    goals: [[10, S(40), 'game10'], [50, S(120, 1), 'game50'], [200, S(250, 2), 'game200']] },
  { key: 'hide', group: 'play', name: '找到你了', icon: 'tunnel_1', unit: '次', text: '躲貓貓找到', val: (s) => s.stats.hides ?? 0,
    goals: [[5, S(30), 'hide5'], [30, S(100, 1), 'hide30'], [100, S(200, 2), 'hide100']] },
  { key: 'km', group: 'play', name: '跑步健將', icon: 'wheel_1', unit: '公里', text: '跑輪累積', val: (s) => Math.floor((s.run?.km ?? 0) * 10) / 10,
    goals: [[10, S(50), 'km10'], [50, S(150, 1), 'km50'], [100, S(300, 2), 'km100'], [500, S(0, 5), 'km500']] },
  // 玩得好：看單局最佳成績（s.best）。門檻用模擬訂的：接瓜子一局約掉 55 顆、哪個洞出現 16 次、翻翻看記憶完美約 8–10 步
  { key: 'bCatch', group: 'skill', name: '神接手', icon: 'food_seed', unit: '顆', text: '接瓜子最多', val: (s) => s.best?.catch ?? 0, goals: SKILL([25, 38, 48], 'catch') },
  { key: 'bMemory', group: 'skill', name: '過目不忘', icon: 'icon_album', unit: '步', text: '翻翻看最少', low: true, val: (s) => s.best?.memory ?? 0, goals: SKILL([13, 10, 8], 'memory') },
  { key: 'bSprint', group: 'skill', name: '飛毛腿', icon: 'wheel_3', unit: '公里', text: '衝刺最遠', val: (s) => Math.round((s.best?.sprint ?? 0) * KM_PER_TAP * 100) / 100, goals: SKILL([0.3, 0.8, 1.4], 'sprint') },
  { key: 'bPeek', group: 'skill', name: '火眼金睛', icon: 'tunnel_1', unit: '次', text: '哪個洞最多', val: (s) => s.best?.peek ?? 0, goals: SKILL([8, 12, 15], 'peek') },
  { key: 'bStuff', group: 'skill', name: '無底頰囊', icon: 'hamster_cheeks', unit: '顆', text: '塞頰囊最多', val: (s) => s.best?.stuff ?? 0, goals: SKILL([5, 10, 15], 'stuff') },
  { key: 'bAll', group: 'skill', name: '全能高手', icon: 'icon_trophy', unit: '個', text: '遊戲達到最高門檻', val: (s) => BADGE_SERIES.filter((b) => b.group === 'skill' && b.key !== 'bAll' && reached(b, b.val(s), b.goals[2][0])).length,
    goals: [[1, S(100, 1), 'ace1'], [3, S(200, 3, 5), 'ace3'], [5, S(500, 5, 15), 'ace5']] },
  { key: 'together', group: 'bond', name: '一起的日子', icon: 'hamster_front', unit: '天', text: '在一起', val: (s) => daysTogether(s, dayOf(Date.now())),
    goals: [[7, S(50), 'bond7'], [30, S(150, 1), 'bond30'], [100, S(300, 3, 5), 'bond100'], [365, S(600, 6, 15), 'bond365']] },
];
export const BADGES = BADGE_SERIES.flatMap((b) => b.goals.map(([goal, reward, id], i) => ({ id, series: b.key, level: i + 1, goal, reward, title: b.goals.length > 1 ? `${b.name} ${['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ'][i]}` : b.name, test: (s, days) => reached(b, b.val(s, days), goal) })));
export const badgeList = (s0, days) => { const s = ensure(s0); const top = {}; for (const b of BADGES) if (s.badges.includes(b.id)) top[b.series] = b.level; return BADGES.map((b) => ({ ...b, done: b.test(s, days), claimed: b.level <= (top[b.series] ?? 0) })); }; // 領過高階的，下面的都算領過
/** 給畫面用：每條成就現在到哪一階、進度多少（now＝正在進行或等著領的那一階，全部領完是最後一階） */
export function badgeSeries(s0, days) {
  const s = ensure(s0); const list = badgeList(s, days);
  return BADGE_SERIES.map((b) => {
    const steps = list.filter((x) => x.series === b.key);
    const cur = steps.find((x) => !x.claimed) ?? steps[steps.length - 1];
    return { ...b, steps, cur, value: b.val(s, days), finished: steps.every((x) => x.claimed), ready: steps.filter((x) => x.done && !x.claimed).length };
  });
}
export function claimBadge(s0, id, days) {
  const s = ensure(s0);
  const b = BADGES.find((x) => x.id === id);
  if (!b || !b.test(s, days) || badgeList(s, days).find((x) => x.id === id).claimed) throw new Error('還不能領');
  return { ...s, seeds: s.seeds + (b.reward.seeds ?? 0), stars: s.stars + (b.reward.stars ?? 0), tickets: s.tickets + (b.reward.tickets ?? 0), badges: [...s.badges, id] };
}
/** 一次領完所有達成的。回傳 { s, n, reward: { seeds, stars, tickets } } */
export function claimAllBadges(s0, days) {
  let s = ensure(s0); const a = s; let n = 0;
  for (let ids = badgeList(s, days).filter((b) => b.done && !b.claimed); ids.length; ids = badgeList(s, days).filter((b) => b.done && !b.claimed)) for (const b of ids) { s = claimBadge(s, b.id, days); n += 1; } // 領到星星可能又達成場景成就，再看一輪
  if (!n) throw new Error('現在沒有可以領的');
  return { s, n, reward: { seeds: s.seeds - a.seeds, stars: s.stars - a.stars, tickets: s.tickets - a.tickets } };
}

// ---------- 抽獎：50 瓜子或 1 張券抽一次 ----------
// 規則（2026-12-25 重訂）：
// 1. 五級，每一級的機率永遠固定，加起來 100%。那一級收齊了就改給瓜子福袋，不會變成別級變多、變少。
// 2. 收藏品不會重複。
// 3. 傳說 40 抽內必出、神話 120 抽內必出。神話抽到自己選。
// 4. 傳說可以指定一個系列，抽到傳說時八成是它（WANT）。
// 數字怎麼來的：照這份程式模擬一整年（記帳、簽到、任務、遊戲、成就、種瓜子都算，扣掉食物和升級）。
//   天天玩：約 1 週第一件傳說、2～3 週第一個神話、第 27 天第一套傳說，全部收齊約 3 個多月。
//   隨手玩：第 11 天第一件傳說、約 1 個月第一個神話、第 52 天第一套傳說，全部收齊約 7 個月。
export const DRAW_COST = 50;
export const PITY = 40;            // 傳說
export const MYTH_PITY = 120;      // 神話
export const RATES = { common: 60, rare: 25, epic: 10, legend: 4, myth: 1 }; // 每高一級大約少一半以上
export const BAG = { rare: 50, epic: 80, legend: 200, myth: 500 }; // 那一級收齊之後改給幾顆瓜子：一定比下一級給的多（普通最多 20）；全部收齊時平均一抽還是要小於 50，不然瓜子會越抽越多
/** 指定一個傳說系列：抽到傳說時八成是那個系列，兩成是別的（收齊 8 件平均要 10 件傳說；只給一半的話要 15 件） */
export const WANT = 0.8;
/** 獎品品質：名稱和顏色（邊框、扭蛋的圖是 frame_<級>、ball_<級>） */
export const TIERS = {
  myth: { name: '神話', color: '#dd5168', has: '月光星河、大型家具、會動的場景、毛色' },
  legend: { name: '傳說', color: '#d99a1c', has: '六套傳說家具、珍貴頭飾' },
  epic: { name: '史詩', color: '#8f6fd0', has: '三套史詩家具、頭飾' },
  rare: { name: '稀有', color: '#5a9f78', has: '裝飾', plus: '瓜子 ×50、補簽卡、高級點心' },
  common: { name: '普通', color: '#a27a55', has: '食物、小包瓜子' },
};
/** 不是抽來的（記帳、星星解鎖） */
export const MEMO = { name: '紀念', color: '#6470b0' };
/** 還沒有的毛色 */
export const furLeft = (s) => Object.keys(FURS).filter((k) => !s.furs?.[k]);
/** 月光星河（神話套）：一次自選拿兩件，四次收齊。比傳說套難收，又不用抽八次 */
export const MYTH_PAIRS = Object.fromEntries(MYTH_SETS.flatMap((th) => [['house', 'lamp'], ['wheel', 'bottle'], ['bed', 'bowl'], ['tunnel', 'sandbath']].map((ps) => {
  const keys = ps.map((p) => `${p}_${th}`);
  return [keys.join('+'), { keys, short: ps.map((p) => PIECE_NAME[p]).join('＋'), name: `${THEMES[th].name}${ps.map((p) => PIECE_NAME[p]).join('＋')}` }];
})));
/** 毛色：一次自選拿兩種 */
export const FUR_PAIRS = Object.fromEntries([['caramel', 'milktea'], ['brownsugar', 'peach'], ['moonblue', 'matcha']].map((keys) => [keys.join('+'), { keys, name: keys.map((k) => FURS[k].name).join('＋') }]));
/** 用掉一次自選：拿到那兩件，先收進布置 */
export function choosePair(s0, key) {
  const s = ensure(s0); const pair = MYTH_PAIRS[key];
  if (s.furPicks < 1) throw new Error('沒有自選次數');
  if (!pair || pair.keys.every((k) => s.themed[k])) throw new Error('這兩件已經有了');
  const add = pair.keys.filter((k) => !s.themed[k]);
  return { ...s, furPicks: s.furPicks - 1, themed: { ...s.themed, ...Object.fromEntries(add.map((k) => [k, true])) }, fresh: [...new Set([...s.fresh, ...add])] };
}
/** 神話還沒拿到的：月光星河、毛色、神話場景、大型家具 */
export const mythLeft = (s) => [
  ...Object.keys(MYTH_PAIRS).filter((k) => MYTH_PAIRS[k].keys.some((x) => !s.themed?.[x])).map((key) => ({ kind: 'pair', key })),
  ...Object.keys(BIG).filter((k) => BIG[k].myth && !s.decos?.[`big_${k}`]).map((key) => ({ kind: 'big', key })),
  ...MYTH_SCENES.filter((k) => !s.scenes?.[k]).map((key) => ({ kind: 'scene', key })),
  ...Object.keys(FUR_PAIRS).filter((k) => FUR_PAIRS[k].keys.some((x) => !s.furs?.[x])).map((key) => ({ kind: 'fur', key })),
];
/** 用掉一次自選：拿到那個場景並直接過去 */
export function chooseScene(s0, key) {
  const s = ensure(s0);
  if (s.furPicks < 1) throw new Error('沒有自選次數');
  if (!SCENES[key]?.myth || s.scenes?.[key]) throw new Error('這個場景已經有了');
  return { ...s, furPicks: s.furPicks - 1, scenes: { ...(s.scenes ?? {}), [key]: true }, scene: key };
}
/** 用掉一次自選：拿到那兩種毛色（有一種了就拿另一種），直接換上新的 */
export function chooseFur(s0, key) {
  const s = ensure(s0);
  if (s.furPicks < 1) throw new Error('沒有自選次數');
  const add = (FUR_PAIRS[key]?.keys ?? []).filter((k) => !s.furs?.[k]);
  if (!add.length) throw new Error('這個毛色已經有了');
  return { ...s, furPicks: s.furPicks - 1, furs: { ...(s.furs ?? {}), ...Object.fromEntries(add.map((k) => [k, true])) }, fur: add[0] };
}
/** 收最多件、還沒收齊的傳說套（一件都沒有就是 null）；一樣多就照順序 */
export const focusSet = (s) => [GEM, ...LEGEND_SETS].reduce((a, th) => (setCount(s, th) > (a ? setCount(s, a) : 0) && !setDone(s, th) ? th : a), null);
/** 一件傳說是哪個系列：主題代號、gem（璀璨珍藏）、hat（傳說頭飾）。舊存檔可能存成單件的檔名，一樣換算 */
const legendSet = (id) => (!id ? null : id.startsWith('hat_') ? 'hat' : id.startsWith('rare_') ? GEM : id.split('_')[1] ?? id);
const setOfPrize = (p) => (p.kind === 'hat' ? 'hat' : p.kind === 'rare' ? GEM : p.theme);
/** 還沒收齊的傳說系列 */
export const legendSetsLeft = (s) => [GEM, ...LEGEND_SETS].filter((th) => !setDone(s, th)).concat(Object.keys(HATS).some((k) => HATS[k].tier === 'legend' && !s.hats?.[k]) ? ['hat'] : []);
/** 現在指定的系列；收齊了或沒指定過就先算收最多的那套，都沒有是 null */
export function wantOf(s0) {
  const s = ensure(s0); const th = legendSet(s.want);
  return legendSetsLeft(s).includes(th) ? th : focusSet(s);
}
export function setWant(s0, th) {
  const s = ensure(s0);
  if (!legendSetsLeft(s).includes(th)) throw new Error('這個系列已經收齊了');
  return { ...s, want: th };
}
/** 還沒有的主題家具（sets 不給就是史詩那三套） */
export const themedLeft = (s, sets = EPIC_SETS) => sets.flatMap((th) => Object.keys(THEME_PRICE).map((p) => `${p}_${th}`)).filter((k) => !s.themed?.[k]);
/** 每一級收了幾件：{ 級: [有幾件, 總共幾件] } */
export function tierCounts(s0) {
  const s = ensure(s0); const pcs = Object.keys(THEME_PRICE).length;
  const sum = (sets) => sets.reduce((a, th) => a + setCount(s, th), 0);
  const hat = (t) => { const l = Object.keys(HATS).filter((k) => HATS[k].tier === t); return [l.filter((k) => s.hats[k]).length, l.length]; };
  const has = (keys, ok) => [keys.filter(ok).length, keys.length];
  const add = (...l) => l.reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
  return {
    myth: add([sum(MYTH_SETS), MYTH_SETS.length * pcs], has(Object.keys(BIG).filter((k) => BIG[k].myth), (k) => s.decos[`big_${k}`]), has(MYTH_SCENES, (k) => s.scenes?.[k]), has(Object.keys(FURS), (k) => s.furs?.[k])),
    legend: add([sum(LEGEND_SETS), LEGEND_SETS.length * pcs], [setCount(s, GEM), Object.keys(RARES).length], hat('legend')),
    epic: add([sum(EPIC_SETS), EPIC_SETS.length * pcs], hat('epic')),
    rare: has(Object.keys(DECOS).filter((k) => !DECOS[k].basic), (k) => s.decos[k]),
  };
}
export function drawPool(s0, availableArt) {
  const s = ensure(s0);
  const rares = Object.keys(RARES).filter((k) => availableArt.has(k) && !hasRare(s, k));
  const decos = Object.keys(DECOS).filter((k) => !s.decos[k] && !DECOS[k].basic);
  const themed = themedLeft(s).map((k) => k.split('_'));
  const snacks = (good) => Object.keys(FOODS).filter((k) => k !== 'seed' && FOODS[k].price >= 18 === good);
  const picks = mythLeft(s).length > s.furPicks; // 剩下的都選得完就不再出
  const hats = (tier) => Object.keys(HATS).filter((k) => HATS[k].tier === tier && !s.hats[k]).map((k) => ({ tier, kind: 'hat', key: k, label: HATS[k].name }));
  const pieces = themedLeft(s, LEGEND_SETS).map((k) => k.split('_'));
  const legends = [
    ...rares.map((k) => ({ tier: 'legend', kind: 'rare', key: k, label: RARES[k].name })), ...hats('legend'),
    ...pieces.map(([p, th]) => ({ tier: 'legend', kind: 'themed', key: `${p}_${th}`, piece: p, theme: th, label: themedName(p, th) })),
  ];
  const want = wantOf(s); const nWant = legends.filter((p) => setOfPrize(p) === want).length; const nRest = legends.length - nWant;
  const legendW = (p) => RATES.legend * (!nWant || !nRest ? 1 / legends.length : setOfPrize(p) === want ? WANT / nWant : (1 - WANT) / nRest);
  // 外觀只從這裡出（商店賣升級）
  const even = (tier, list) => (list.length ? list.map((x) => ({ ...x, w: RATES[tier] / list.length })) : [{ w: RATES[tier], tier, kind: 'seeds', n: BAG[tier], label: `瓜子福袋 ×${BAG[tier]}` }]);
  const card = (s.signin?.cards ?? 0) < 3;
  const pool = [
    { w: 12, tier: 'common', kind: 'seeds', n: 10, label: '瓜子 ×10' }, { w: 7, tier: 'common', kind: 'seeds', n: 20, label: '瓜子 ×20' },
    ...snacks(false).map((k) => ({ w: 41 / snacks(false).length, tier: 'common', kind: 'food', key: k, n: 2, label: `${FOODS[k].name} ×2` })),
    // 稀有 25%：裝飾 12、瓜子 6、補簽卡 3、高級點心 4；裝飾收齊、卡片滿了，那幾 % 就改給瓜子
    ...decos.map((k) => ({ w: 12 / decos.length, tier: 'rare', kind: 'deco', key: k, label: DECOS[k].name })),
    { w: 6 + (decos.length ? 0 : 12) + (card ? 0 : 3), tier: 'rare', kind: 'seeds', n: BAG.rare, label: `瓜子 ×${BAG.rare}` },
    ...(card ? [{ w: 3, tier: 'rare', kind: 'card', n: 1, label: '補簽卡' }] : []),
    ...snacks(true).map((k) => ({ w: 4 / snacks(true).length, tier: 'rare', kind: 'food', key: k, n: 2, label: `${FOODS[k].name} ×2` })),
    ...even('epic', [...themed.map(([p, th]) => ({ tier: 'epic', kind: 'themed', key: `${p}_${th}`, piece: p, theme: th, label: themedName(p, th) })), ...hats('epic')]),
    ...(legends.length ? legends.map((p) => ({ ...p, w: legendW(p) })) : even('legend', [])),
    ...(picks ? [{ w: RATES.myth, tier: 'myth', kind: 'fur', label: '神話自選' }] : even('myth', [])),
  ];
  return pool;
}
/** 把剛抽到的擺出來 */
export function placePrize(s0, p) {
  const s = ensure(s0);
  if (p.kind === 'themed') return putThemed(s, p.piece, p.theme);
  if (p.kind === 'rare' && RARES[p.key].slot) return place(s, RARES[p.key].slot, 'r');
  if (p.kind === 'hat') return wearHat(s, p.key);
  if (p.kind === 'deco' || p.kind === 'rare') return { ...s, decos: { ...s.decos, [p.key]: { ...(s.decos[p.key] ?? {}), placed: true } } };
  return s;
}
const prizeId = (p) => `${p.kind}:${p.key ?? p.n}`;
/** 抽一次：rnd 是 0–1 的亂數（測試用） */
export function draw(s0, { useTicket = false, availableArt = new Set(), rnd = Math.random() } = {}) {
  const s = ensure(s0);
  if (useTicket && s.tickets < 1) throw new Error('抽獎券用完了');
  if (!useTicket) needSeeds(s, DRAW_COST);
  const pool = drawPool(s, availableArt);
  const legends = pool.filter((p) => p.tier === 'legend' && p.kind !== 'seeds');
  const furs = pool.filter((p) => p.kind === 'fur');
  let pick;
  if (furs.length && (s.stats.sinceMyth ?? 0) + 1 >= MYTH_PITY) pick = furs[Math.floor(rnd * furs.length) % furs.length];
  else if (legends.length && s.stats.sinceRare + 1 >= PITY) { let z = rnd * legends.reduce((a, p) => a + p.w, 0); pick = legends.find((p) => (z -= p.w) < 0) ?? legends[legends.length - 1]; }
  else {
    // 先照固定比例抽品質，再在那一級裡抽一個；「上一抽的不再出」只在同一級裡換，不會讓別級的機率變高
    const tiers = {};
    for (const p of pool) tiers[p.tier] = (tiers[p.tier] ?? 0) + p.w;
    const total = Object.values(tiers).reduce((a, b) => a + b, 0);
    let x = rnd * total;
    const tier = Object.keys(tiers).find((t) => (x -= tiers[t]) < 0) ?? Object.keys(tiers)[0];
    const inTier = pool.filter((p) => p.tier === tier);
    const fresh = inTier.filter((p) => prizeId(p) !== s.stats?.lastPrize);
    const list = fresh.length ? fresh : inTier;
    const sub = list.reduce((a, p) => a + p.w, 0);
    let y = (((rnd * total) - Object.keys(tiers).slice(0, Object.keys(tiers).indexOf(tier)).reduce((a, t) => a + tiers[t], 0)) / tiers[tier]) * sub; // 同一個亂數在這一級裡的位置
    pick = list.find((p) => (y -= p.w) < 0) ?? list[list.length - 1];
  }
  const n = { ...s, seeds: s.seeds - (useTicket ? 0 : DRAW_COST), tickets: s.tickets - (useTicket ? 1 : 0), food: { ...s.food }, decos: { ...s.decos } };
  if (pick.kind === 'seeds') n.seeds += pick.n;
  if (pick.kind === 'food') n.food[pick.key] = (n.food[pick.key] ?? 0) + pick.n;
  if (pick.kind === 'hat') n.hats = { ...s.hats, [pick.key]: true };
  if (pick.kind === 'card') n.signin = { ...s.signin, cards: Math.min(3, s.signin.cards + 1) };
  if (pick.kind === 'deco' || (pick.kind === 'rare' && !RARES[pick.key].slot)) n.decos[pick.key] = { placed: false };
  // 抽到的都先收著，不動玩家擺好的房間；要擺按結果畫面的「擺出來」或到布置（placePrize）
  if (pick.kind === 'themed') n.themed = { ...(s.themed ?? {}), [pick.key]: true };
  if (pick.kind === 'fur') n.furPicks = s.furPicks + 1; // 選哪一種由玩家決定（chooseFur），沒選就先存著
  if (pick.kind === 'rare' && RARES[pick.key].slot) {
    const slot = RARES[pick.key].slot;
    n.rares = { ...(s.rares ?? {}), [slot]: true };
  }
  if (['deco', 'rare', 'themed', 'hat'].includes(pick.kind)) n.fresh = [...new Set([...(s.fresh ?? []), pick.kind === 'hat' ? `hat_${pick.key}` : pick.key])]; // 布置裡標 NEW
  n.stats = { ...s.stats, draws: s.stats.draws + 1, sinceRare: pick.tier === 'legend' ? 0 : s.stats.sinceRare + 1, sinceMyth: pick.kind === 'fur' ? 0 : (s.stats.sinceMyth ?? 0) + 1, lastPrize: prizeId(pick) };
  return { s: n, prize: pick };
}

// ---------- 限定商店：每週換一批，每樣限買一次 ----------
export const weekOf = (today) => {
  const d = new Date(`${today}T12:00:00`);
  const day = (d.getDay() + 6) % 7; d.setDate(d.getDate() - day);
  return dayOf(d); // 這週一
};
export const LIMITED_POOL = [
  { id: 'bag_worm', name: '麵包蟲福袋', desc: '麵包蟲 ×6', price: 80, give: { food: ['mealworm', 6] } },
  { id: 'bag_corn', name: '玉米大包', desc: '玉米 ×10', price: 90, give: { food: ['corn', 10] } },
  { id: 'bag_mix', name: '綜合點心', desc: '蘋果、紅蘿蔔各 ×5', price: 60, give: { food: ['apple', 5], food2: ['carrot', 5] } },
  { id: 'ticket2', name: '抽獎券 ×2', desc: '抽兩次', price: 85, give: { tickets: 2 } },
  { id: 'card', name: '補簽卡', desc: '斷簽一天可以接回來', price: 40, give: { cards: 1 } },
  // 星星只靠記帳、照顧拿，不賣（場景、主題要記帳慢慢解鎖才有收集感）
  { id: 'bag_fruit', name: '水果拼盤', desc: '草莓、藍莓各 ×4', price: 70, give: { food: ['strawberry', 4], food2: ['blueberry', 4] } },
];
/** 這週的限定商品（3 樣） */
export function limitedOfWeek(today) {
  const w = weekOf(today);
  const idx = LIMITED_POOL.map((p, i) => [hash(`${w}:${p.id}`), i]).sort((a, b) => a[0] - b[0]).slice(0, 2).map(([, i]) => i);
  const fest = festivalOf(today);
  return { week: w, ends: addDays(w, 6), items: idx.map((i) => LIMITED_POOL[i]), festival: fest, festEnds: fest ? `${+today.slice(0, 4) + (fest.from > fest.to && today.slice(5) >= fest.from ? 1 : 0)}-${fest.to}` : null };
}
/** 買節日限定裝飾 */
export function buyFestival(s0, key, today) {
  const s = ensure(s0);
  const f = festivalOf(today);
  const it = f?.items[key];
  if (!it) throw new Error('現在沒有賣這個');
  if (s.decos[key]) throw new Error('已經有了');
  needSeeds(s, it.price);
  return { ...s, seeds: s.seeds - it.price, decos: { ...s.decos, [key]: { placed: true } } };
}
/** 買節日套的家具：先收著，要擺到布置 */
export function buyFestPiece(s0, piece, today) {
  const s = ensure(s0); const th = festSet(festivalOf(today)); const k = `${piece}_${th}`;
  if (!th || !FEST_PRICE[piece]) throw new Error('現在沒有賣這個');
  if (s.themed[k]) throw new Error('已經有了');
  needSeeds(s, FEST_PRICE[piece]);
  return { ...s, seeds: s.seeds - FEST_PRICE[piece], themed: { ...s.themed, [k]: true }, fresh: [...new Set([...(s.fresh ?? []), k])] };
}
export function buyLimited(s0, id, today) {
  const s = ensure(s0);
  const { week, items } = limitedOfWeek(today);
  const it = items.find((x) => x.id === id);
  if (!it) throw new Error('這週沒有賣這個');
  const bought = s.limited.week === week ? s.limited.bought : [];
  if (bought.includes(id)) throw new Error('這週買過了');
  needSeeds(s, it.price);
  const n = { ...s, seeds: s.seeds - it.price, food: { ...s.food }, limited: { week, bought: [...bought, id] } };
  for (const k of ['food', 'food2']) if (it.give[k]) n.food[it.give[k][0]] = (n.food[it.give[k][0]] ?? 0) + it.give[k][1];
  if (it.give.tickets) n.tickets += it.give.tickets;
  if (it.give.stars) n.stars += it.give.stars;
  if (it.give.cards) n.signin = { ...s.signin, cards: Math.min(3, s.signin.cards + it.give.cards) };
  return n;
}

// ---------- 躲貓貓：找到給 3 顆，跟其他小遊戲共用每天的瓜子上限 ----------
export const HIDE_REWARD = 3;
export const HIDE_SPOTS = ['house', 'tunnel', 'bed'];
// 能躲的地方：小屋、隧道、床（任何款式，含稀有、主題款），再加上木屑堆（鑽進去）
export const hideSpotsOf = (s) => [...HIDE_SPOTS.filter((k) => !!s.placed?.[k]), ...(s.decos?.bedding?.placed ? ['bedding'] : [])];
export function foundHamster(s0, today) {
  const s = ensure(bump(s0, 'hides', today));
  const earned = s.games.day === today ? (s.games.seeds ?? 0) : 0;
  const got = Math.max(0, Math.min(HIDE_REWARD, GAME_SEEDS_DAILY - earned));
  if (!got) return { s, reward: null };
  const games = s.games.day === today ? { ...s.games, seeds: earned + got } : { day: today, n: {}, seeds: got };
  return { s: { ...s, seeds: s.seeds + got, games }, reward: { seeds: got } };
}


// ---------- 照顧：水會喝完、會便便、地上會掉瓜子（每次打開都有事做） ----------
export const WATER_HOURS = 0.24;      // 每 0.24 小時水 -1，加滿大約一天喝完
export const DROP_MIN = 60;           // 每 60 分鐘地上多一顆瓜子
export const DROP_MAX = 3;
export const POOP_MIN = 100;          // 每 100 分鐘便便一次
export const POOP_MAX = 5;
export const POOP_BAD = 4;            // 4 坨以上就不開心
const MIN = 60e3;

export const waterNow = (s, now = Date.now()) => Math.max(0, Math.min(100, (s.water ?? 100) - (now - (s.waterAt ?? now)) / (WATER_HOURS * byLevel(s, 'bottle', BOTTLE_LAST) * HOUR)));
/** 地上現在有幾個（瓜子／便便）：從上次清到現在經過的時間算，有上限；晚上睡覺不會便便 */
const countOf = (at, every, max, now) => (at == null ? 0 : Math.max(0, Math.min(max, Math.floor((now - at) / (every * MIN)))));
export const dropsNow = (s, now = Date.now()) => countOf(s.dropsAt ?? now, DROP_MIN, DROP_MAX, now);
export const poopsNow = (s, now = Date.now()) => countOf(s.poopsAt ?? now, POOP_MIN, POOP_MAX, now);

export function needsOf(s, now = Date.now()) {
  const full = fullNow(s, now); const water = waterNow(s, now); const poops = poopsNow(s, now);
  return [
    { key: 'full', label: '飽', value: full, bad: full < HUNGRY },
    { key: 'water', label: '水', value: water, bad: water < 15 },
    { key: 'clean', label: '乾淨', value: 100 - (poops / POOP_MAX) * 100, bad: poops >= POOP_BAD },
  ];
}
export const refill = (s, now = Date.now()) => ({ ...s, water: 100, waterAt: now });
// 地上的每一顆瓜子、每一坨便便都有自己的編號，位置只看編號：撿走一顆，其他的不會動。
// 存的是 litter: { d|p: { ids, seq } }；時間到了多出來的，照編號往下排（沒存也算得出一樣的結果）
const LITTER = { d: { at: 'dropsAt', every: DROP_MIN, max: DROP_MAX, now: dropsNow }, p: { at: 'poopsAt', every: POOP_MIN, max: POOP_MAX, now: poopsNow } };
const mix = (n) => { let x = (n + 0x9e3779b9) | 0; x = Math.imul(x ^ (x >>> 16), 0x85ebca6b); x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };
/** 這個編號落在地上的哪裡（%） */
export const dropSpot = (kind, id) => { const k = id * 4 + (kind === 'p' ? 2 : 0); return { x: 16 + mix(k) * 68, y: 60 + mix(k + 1) * 24 }; };
export const SAND_SLOTS = 5; // 砂盆裡有幾個位置（頁面上畫）
const apart = (a, b) => Math.abs(a.x - b.x) >= 12 || Math.abs(a.y - b.y) >= 7;
function litterOf(s, kind, now, ok = () => true) {
  const c = LITTER[kind]; const n = c.now(s, now);
  const rec = s.litter?.[kind] ?? { ids: [], seq: Math.floor((s[c.at] ?? now) / MIN) % 1e6 };
  const ids = rec.ids.slice(0, n); let { seq } = rec;
  // 跳過會疊在一起的位置（便便還要看砂盆裡的格子）；試太多次就算了
  const free = (id) => ok(id) && ids.every((x) => apart(dropSpot(kind, x), dropSpot(kind, id)) && (kind !== 'p' || x % SAND_SLOTS !== id % SAND_SLOTS));
  while (ids.length < n) { let t = 0; do seq++; while (!free(seq) && ++t < 200); ids.push(seq); }
  return { ids, seq };
}
/** ok(id)：這個位置能不能放（頁面用來避開砂盆）；撿的時候要給同一個 */
export const dropIds = (s, now = Date.now(), ok) => litterOf(s, 'd', now, ok).ids;
export const poopIds = (s, now = Date.now()) => litterOf(s, 'p', now).ids;
/** 拿走一個（沒說哪一個就第一個）。滿了之後沒再累積，從現在重新算下一個。now 要用畫面上的時間，數量才會剛好少一 */
function take(s, kind, now, id, ok) {
  const c = LITTER[kind]; const { ids, seq } = litterOf(s, kind, now, ok); const hit = id ?? ids[0];
  if (!ids.includes(hit)) throw new Error(kind === 'd' ? '沒有了' : '很乾淨');
  const at = ids.length >= c.max ? now - (c.max - 1) * c.every * MIN : (s[c.at] ?? now) + c.every * MIN;
  return { ...s, [c.at]: at, litter: { ...s.litter, [kind]: { ids: ids.filter((x) => x !== hit), seq } } };
}
/** 撿一顆瓜子：+1，偶爾 +2 */
export function pickDrop(s, now = Date.now(), rnd = Math.random(), id, ok) {
  return { ...take(s, 'd', now, id, ok), seeds: s.seeds + 1 + (rnd < 0.2 ? 1 : 0) };
}
/** 清一坨便便 */
export function cleanPoop(s, now = Date.now(), id) {
  return { ...take(s, 'p', now, id), stats: { ...(s.stats ?? {}), cleans: (s.stats?.cleans ?? 0) + 1 } };
}


// ---------- 食盆：一次放好幾份，餓了自己去吃（關著 app 也算） ----------
export const BOWL_CAP = [12, 16, 20];
export const BOWL_EAT_AT = 40;    // 飽足度掉到 40 就去吃（30 以下才會難過，不會餓到）
export const BOWL_EAT_TO = 70;    // 一餐吃到 70 左右就停，剩的留著下一餐
/** 食盆能放幾份（看等級；收起來就是 0） */
export const bowlCap = (s) => (s.placed?.bowl ? byLevel(s, 'bowl', BOWL_CAP) : 0);
/**
 * 倉鼠帶東西回來：床（睡飽）、跑輪（跑完）、隧道（鑽出來）升到 2 級以上，一天各一次。
 * 回傳 { s, got: { seeds } | { food } | null }
 */
export function bringBack(s0, slot, today, rnd = Math.random()) {
  const s = ensure(s0);
  const lv = levelOf(s, slot);
  if (lv < 2 || !s.placed?.[slot] || (s.found[slot] ?? '') >= today) return { s, got: null };
  const n = { ...s, found: { ...s.found, [slot]: today } };
  if (slot !== 'tunnel') { const seeds = FIND_SEEDS[lv - 1]; return { s: { ...n, seeds: n.seeds + seeds }, got: { seeds } }; }
  const list = Object.keys(FOODS).filter((k) => (lv === 2 ? FOODS[k].price <= 9 : FOODS[k].price >= 10));
  const food = list[Math.floor(rnd * list.length) % list.length];
  return { s: { ...n, food: { ...n.food, [food]: (n.food[food] ?? 0) + 1 } }, got: { food } };
}
export function putBowl(s0, key, now = Date.now()) {
  const s = ensure(s0);
  if (!bowlCap(s)) throw new Error('先把食盆擺出來');
  if (!(s.food[key] > 0)) throw new Error('沒有這個食物了');
  if (s.bowl.length >= bowlCap(s)) throw new Error('食盆滿了');
  return { ...s, food: { ...s.food, [key]: s.food[key] - 1 }, bowl: [...s.bowl, key], bowlAt: s.bowl.length ? s.bowlAt ?? now : now };
}
/** 拿一份回背包；不給 key 就全部拿回來 */
export function takeBowl(s0, key = null) {
  const s = ensure(s0);
  const i = key ? s.bowl.indexOf(key) : 0;
  if (i < 0 || !s.bowl.length) throw new Error('盆裡沒有');
  const out = key ? [key] : s.bowl;
  const food = { ...s.food };
  for (const k of out) food[k] = (food[k] ?? 0) + 1;
  return { ...s, food, bowl: key ? s.bowl.filter((_, j) => j !== i) : [] };
}
/** 自動放滿：背包裡每種輪流放一份，種類越多越不會吃膩 */
export function fillBowl(s0, now = Date.now()) {
  let s = ensure(s0);
  if (!bowlCap(s)) throw new Error('先把食盆擺出來');
  if (s.bowl.length >= bowlCap(s)) throw new Error('食盆滿了');
  const n0 = s.bowl.length;
  const has = () => Object.keys(FOODS).filter((k) => s.food[k] > 0).sort((a, b) => (a === 'seed') - (b === 'seed'));
  for (let keys = has(); keys.length && s.bowl.length < bowlCap(s); keys = has()) {
    for (const k of keys) if (s.bowl.length < bowlCap(s)) s = putBowl(s, k, now);
  }
  if (s.bowl.length === n0) throw new Error('沒有食物了，去商店買');
  return s;
}
/** 飽足度掉到 at 的時間 */
function fullFallsTo(s, at) {
  const need = (s.full - at) * decayH(s) * HOUR;
  if (need <= 0) return s.fullAt;
  const slow = Math.max(0, (s.slowUntil ?? 0) - s.fullAt); // 吃過蛋白質的那段掉得慢
  const inSlow = slow * (1 - SLOW_RATE);
  return s.fullAt + (need <= inSlow ? need / (1 - SLOW_RATE) : slow + need - inSlow);
}
/** 牠會挑哪一份：不吃膩、不浪費（不超過 100）、渴的時候挑蔬果、有今天想吃的先吃 */
export function pickBowl(s, now = Date.now()) {
  const cur = fullNow(s, now); const today = dayOf(now); const thirsty = waterNow(s, now) < 40;
  let best = null; let top = -Infinity;
  for (const k of new Set(s.bowl)) {
    const b = boredOf(s, k);
    const gain = b >= BORED_HALF ? FOODS[k].full / 2 : FOODS[k].full;
    const v = gain * 0.2 - Math.max(0, cur + gain - 100) * 2 - (b >= BORED_REFUSE ? 200 : b >= BORED_HALF ? 80 : b * 5)
      + (k === craveOf(s, today) && s.craveDay !== today ? 60 : 0) + (thirsty && FOOD_KIND[k] === 'veg' ? 25 : 0);
    if (v > top) { top = v; best = k; }
  }
  return best;
}
/** 從盆裡吃一份 */
export function eatBowl(s0, now = Date.now()) {
  const s = ensure(s0);
  const key = pickBowl(s, now);
  if (!key) return { s, ate: null };
  const i = s.bowl.indexOf(key);
  const day = s.log.day && s.log.day > dayOf(now) ? s.log.day : dayOf(now);
  let n = bump(feed({ ...s, bowl: s.bowl.filter((_, j) => j !== i) }, key, now, { fromBowl: true }), 'feeds', day);
  n = favCheck(note(n, dayOf(now), { ate: [key] }), key).s;
  return { s: n, ate: key };
}
/** 把到現在為止該吃的都吃掉（照時間一餐一餐算，結果只跟時間有關）。回傳 { s, ate: [食物], at: 最後一餐時間 } */
export function runBowl(s0, now = Date.now()) {
  let s = ensure(s0); const ate = []; let at = null;
  if (!bowlCap(s)) return { s, ate, at };
  while (s.bowl.length) {
    const t = Math.max(fullFallsTo(s, BOWL_EAT_AT), s.fullAt, s.bowlAt ?? now);
    if (t > now) break;
    do { const r = eatBowl(s, t); s = r.s; ate.push(r.ate); } while (s.bowl.length && s.full < BOWL_EAT_TO);
    at = t;
  }
  return { s, ate, at };
}
/** 盆裡的份量夠撐幾小時（到飽足度又掉回 40 為止） */
export function bowlHours(s0, now = Date.now()) {
  const s = ensure(s0);
  if (!s.bowl.length || !bowlCap(s)) return 0;
  return Math.max(0, (fullFallsTo(runBowl(s, now + 365 * 24 * HOUR).s, BOWL_EAT_AT) - now) / HOUR);
}

// ---------- 囤糧：太飽還餵會拿去藏；餓了自己去吃；也可以翻出來拿回來 ----------
/** 餓了（低於 40）而且有存糧：自己吃一個。回傳 { s, ate } */
export function eatStash(s0, now = Date.now()) {
  const s = ensure(s0);
  if (!s.stash.length || fullNow(s, now) >= 40) return { s, ate: null };
  const [key, ...rest] = s.stash;
  return { s: { ...s, stash: rest, full: Math.min(100, fullNow(s, now) + FOODS[key].full), fullAt: now, ate: { ...(s.ate ?? {}), [key]: true } }, ate: key };
}
export function takeStash(s0) {
  const s = ensure(s0);
  if (!s.stash.length) throw new Error('沒有藏東西');
  const food = { ...s.food };
  for (const k of s.stash) food[k] = (food[k] ?? 0) + 1;
  return { ...s, food, stash: [] };
}

// ---------- 跑輪里程：有跑輪時，醒著的時間每小時跑一段（越高級跑越多），看得到的跑輪也算 ----------
export const KM_PER_HOUR = [0.25, 0.32, 0.4];
export const RUN_GOALS = [[10, { seeds: 50 }], [50, { seeds: 150, tickets: 1 }], [100, { seeds: 300, tickets: 2 }], [500, { tickets: 5 }]];
const awakeHours = (from, to) => {
  // from～to 之間醒著（7–23 點）的小時數
  let t = from; let h = 0;
  while (t < to) {
    const next = Math.min(to, Math.floor(t / HOUR) * HOUR + HOUR);
    const hr = new Date(t).getHours();
    if (hr >= 7 && hr < 23) h += (next - t) / HOUR;
    t = next;
  }
  return h;
};
export function runTick(s0, now = Date.now()) {
  const s = ensure(s0);
  const from = Math.max(s.run.at ?? now, now - 7 * 24 * HOUR);
  const km = s.placed.wheel ? Math.round(awakeHours(from, now) * byLevel(s, 'wheel', KM_PER_HOUR) * 1000) / 1000 : 0; // 以前拿外觀當等級查，主題和傳說跑輪查不到就不算里程
  return addKm({ ...s, run: { ...s.run, at: now } }, km, now);
}
export function addKm(s0, km, now = Date.now()) {
  const s = ensure(s0);
  const day = dayOf(now);
  const today = (s.run.day === day ? s.run.today : 0) + km;
  return { ...s, run: { ...s.run, km: Math.round((s.run.km + km) * 1000) / 1000, day, today: Math.round(today * 1000) / 1000 } };
}

// ---------- 接瓜子：每天 3 次 ----------
export const GAME_DAILY = Infinity; // 不限次數，想玩就玩；瓜子一天最多 GAME_SEEDS_DAILY
/** 小遊戲：每個每天 3 次，分數換瓜子（各有上限） */
// 每玩一次：參加就有 2，表現再加最多 10（一次最多 12）；一天全部遊戲加起來最多 60
// 門檻照實測：普通玩大約 6～8，玩得好 10～12
export const GAMES = {
  catch: { name: '接瓜子', reward: (n) => 2 + Math.min(10, Math.floor(n / 4)) },         // 25 秒接 40 顆拿滿
  memory: { name: '翻翻看', reward: (moves) => 2 + (moves <= 9 ? 10 : moves <= 13 ? 7 : moves <= 18 ? 4 : 1) },
  sprint: { name: '跑輪衝刺', reward: (taps) => 2 + Math.min(10, Math.floor(taps / 6)) },  // 10 秒點 60 下拿滿
  peek: { name: '哪個洞', reward: (hits) => 2 + Math.min(10, Math.floor(hits * 0.8)) },  // 20 秒抓 13 次拿滿
  stuff: { name: '塞頰囊', reward: (n) => 2 + Math.min(10, n) },
};
export const GAME_SEEDS_DAILY = 60;
const playedOf = (s, today, id) => (s.games.day === today ? (s.games.n[id] ?? 0) : 0);
export const gamesLeft = (s0, today, id = 'catch') => GAME_DAILY - playedOf(ensure(s0), today, id);
/** recorded：今天有沒有記帳，沒記帳玩遊戲拿不到瓜子 */
/** 最佳成績的文字 */
export const bestText = (s, id) => { const v = s.best?.[id]; return v == null ? '' : id === 'memory' ? `${v} 步` : id === 'sprint' ? `${(v * KM_PER_TAP).toFixed(2)} 公里` : id === 'peek' ? `${v} 次` : `${v} 顆`; };
export function finishGame(s0, score, today, id = 'catch', recorded = true) {
  const s = ensure(s0);
  const earned = s.games.day === today ? (s.games.seeds ?? 0) : 0;
  const got = recorded ? Math.max(0, Math.min(GAME_SEEDS_DAILY - earned, Math.round(GAMES[id].reward(score)))) : 0;
  const n = { ...(s.games.day === today ? s.games.n : {}), [id]: playedOf(s, today, id) + 1 };
  // 單局最佳（翻翻看是步數，越少越好）；沒記帳的日子玩也算
  const old = s.best?.[id]; const better = score > 0 && (old == null || (id === 'memory' ? score < old : score > old));
  return { ...s, seeds: s.seeds + got, games: { day: today, n, seeds: earned + got }, stats: { ...s.stats, games: (s.stats.games ?? 0) + 1 }, lastReward: got, best: better ? { ...(s.best ?? {}), [id]: score } : s.best ?? {}, newBest: better && old != null };
}
/** 今天遊戲還能拿多少瓜子 */
export const gameSeedsLeft = (s0, today) => { const s = ensure(s0); return Math.max(0, GAME_SEEDS_DAILY - (s.games.day === today ? (s.games.seeds ?? 0) : 0)); };
/** 今天玩遊戲還有瓜子可拿（紅點用） */
export const anyGameLeft = (s, today) => gameSeedsLeft(s, today) > 0;

// ---------- 個性、最愛的食物（要自己餵出來才知道） ----------
export const TRAITS = ['貪吃', '愛跑', '膽小', '好奇'];
/** 餵食後：是最愛就加星星；第一次發現會提示 */
export function favCheck(s0, key) {
  const s = ensure(s0);
  if (key !== s.fav) return { s, found: false, fav: false };
  return { s: { ...s, stars: s.stars + (s.favKnown ? 0 : 3), favKnown: true }, found: !s.favKnown, fav: true };
}

// ---------- 新手任務：一步一步認識牠 ----------
export const QUESTS = [
  { id: 'name', title: '幫牠取名字', test: (s) => s.name !== '倉鼠', reward: { seeds: 20 } },
  { id: 'feed', title: '餵牠吃東西', test: (s) => s.stats.feeds >= 1, reward: { seeds: 15 } },
  { id: 'pet', title: '摸摸牠', test: (s) => s.stats.pets >= 1, reward: { seeds: 10 } },
  { id: 'clean', title: '清一次便便', test: (s) => (s.stats.cleans ?? 0) >= 1, reward: { seeds: 10 } },
  { id: 'wheel', title: '買一個跑輪給牠', test: (s) => (s.owned.wheel ?? 0) >= 1, reward: { seeds: 40 } },
  { id: 'game', title: '玩一次小遊戲', test: (s) => (s.stats.games ?? 0) >= 1, reward: { seeds: 20 } },
  { id: 'hide', title: '找到躲起來的牠', test: (s) => (s.stats.hides ?? 0) >= 1, reward: { seeds: 20 } },
  { id: 'fav', title: '找出牠最愛吃什麼', test: (s) => s.favKnown, reward: { seeds: 30, stars: 2 } },
  { id: 'sign3', title: '簽到 3 天', test: (s) => s.signin.total >= 3, reward: { seeds: 50, tickets: 1 } },
];
export const questList = (s0) => { const s = ensure(s0); return QUESTS.map((q) => ({ ...q, done: q.test(s), claimed: s.quests.includes(q.id) })); };
export function claimQuest(s0, id) {
  const s = ensure(s0);
  const q = QUESTS.find((x) => x.id === id);
  if (!q || !q.test(s) || s.quests.includes(id)) throw new Error('還不能領');
  return { ...s, seeds: s.seeds + (q.reward.seeds ?? 0), stars: s.stars + (q.reward.stars ?? 0), tickets: s.tickets + (q.reward.tickets ?? 0), quests: [...s.quests, id] };
}

// ---------- 種瓜子：要有盆栽，種 10 顆、4 小時後收 30 顆 ----------
export const FARM_COST = 10; export const FARM_GAIN = 30; export const FARM_HOURS = 6;
export const farmState = (s0, now = Date.now()) => {
  const s = ensure(s0);
  if (!s.decos.plant) return { can: false };
  if (!s.farm.at) return { can: true, growing: false };
  const left = s.farm.at + FARM_HOURS * HOUR - now;
  return { can: true, growing: true, ready: left <= 0, left: Math.max(0, left) };
};
export function plantSeeds(s0, now = Date.now()) {
  const s = ensure(s0); const f = farmState(s, now);
  if (!f.can) throw new Error('要先買盆栽');
  if (f.growing) throw new Error('已經種了');
  needSeeds(s, FARM_COST);
  return { ...s, seeds: s.seeds - FARM_COST, farm: { at: now } };
}
export function harvest(s0, now = Date.now()) {
  const s = ensure(s0); const f = farmState(s, now);
  if (!f.ready) throw new Error('還沒長好');
  return { ...s, seeds: s.seeds + FARM_GAIN, farm: { at: null } };
}

// ---------- 日記：每天記一行，留 60 天 ----------
export function note(s0, today, patch) {
  const s = ensure(s0);
  const d = { ...(s.diary[today] ?? {}) };
  for (const [k, v] of Object.entries(patch)) d[k] = Array.isArray(v) ? [...(d[k] ?? []), ...v] : (d[k] ?? 0) + v;
  const days = Object.keys({ ...s.diary, [today]: d }).sort().slice(-60);
  const diary = Object.fromEntries(days.map((k) => [k, k === today ? d : s.diary[k]]));
  return { ...s, diary };
}
export const daysTogether = (s0, today) => {
  const s = ensure(s0);
  return Math.round((Date.parse(`${today}T12:00:00`) - Date.parse(`${s.born}T12:00:00`)) / 864e5) + 1;
};
export function diaryLine(d) {
  const parts = [];
  if (d.km) parts.push(`跑了 ${d.km.toFixed(1)} 公里`);
  if (d.ate?.length) parts.push(`吃了${[...new Set(d.ate)].map((k) => FOODS[k]?.name ?? k).join('、')}`);
  if (d.stashed) parts.push(`藏了 ${d.stashed} 個食物`);
  if (d.grabbed) parts.push(`被抓起來 ${d.grabbed} 次`);
  if (d.pets) parts.push(`被摸 ${d.pets} 次`);
  if (d.found) parts.push(`躲貓貓被找到 ${d.found} 次`);
  if (d.caught) parts.push(`接了 ${d.caught} 顆瓜子`);
  if (d.poops) parts.push(`清了 ${d.poops} 坨便便`);
  return parts.join('，') || '安靜的一天';
}


// ---------- 記帳的獎勵自動入帳：忘記領也不會不見（今天和前 7 天） ----------
/** 回傳 { s, seeds, stars }；transactions 是全部交易，pendingLeft 是現在還沒處理的待確認 */
export function autoCollect(s0, days, transactions, today, pendingLeft = 0) {
  let s = ensure(s0);
  const seeds0 = s.seeds; const stars0 = s.stars; const tickets0 = s.tickets ?? 0;
  for (let i = 7; i >= 0; i -= 1) {
    const d = addDays(today, -i);
    if (!days.has(d)) continue;
    // 那天的「今天記帳」：連續天數算到那天為止
    const t = tasksOf(s, days, d).find((x) => x.id === 'daily');
    if (t.done && !t.claimed) s = claim(s, 'daily', days, d);
    // 那天的兩個小任務（「待確認全部處理完」只能看今天）
    const tx = todayTxns(transactions, d);
    for (const e of extraTasks(s, tx, d, d === today ? pendingLeft : 1)) {
      if (e.done && !e.claimed) s = claimExtra(s, e.key, tx, d, d === today ? pendingLeft : 1);
    }
  }
  for (const t of tasksOf(s, days, today)) {
    if (t.id !== 'daily' && t.done && !t.claimed && t.reward > 0) s = claim(s, t.id, days, today);
  }
  return { s, seeds: s.seeds - seeds0, stars: s.stars - stars0, tickets: (s.tickets ?? 0) - tickets0 };
}
