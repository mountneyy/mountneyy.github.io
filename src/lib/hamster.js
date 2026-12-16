// 養倉鼠（beta）：記帳換瓜子，瓜子買食物和家具。
// 狀態存在 settings.hamster（跟著帳號走、朋友的會加密）。這裡只讀記帳資料，不會改帳。

export const HOUR = 3600e3;
export const DECAY_HOURS = 1.5;      // 每 1.5 小時飽足度 -1，滿的放著大約 6 天才會到 0
export const HUNGRY = 30;            // 低於這個就難過
export const PET_DAILY = 5;          // 每天摸摸最多加幾顆星

/** 家具：每種 3 級，[價格, 需要的星星] */
export const FURNITURE = {
  house:  { name: '小屋', tiers: [[0, 0], [180, 5], [600, 30]] },
  bowl:   { name: '食物碗', tiers: [[0, 0], [120, 5], [400, 25]] },
  bottle: { name: '水瓶', tiers: [[0, 0], [100, 5], [350, 20]] },
  wheel:  { name: '跑輪', tiers: [[60, 0], [220, 10], [650, 35]] },
  bed:    { name: '床', tiers: [[50, 0], [200, 10], [550, 30]] },
  tunnel: { name: '隧道', tiers: [[40, 0], [160, 8], [500, 25]] },
};
export const DECOS = {
  rug: { name: '地毯', price: 80, stars: 0 },
  plant: { name: '盆栽', price: 120, stars: 5 },
  lamp: { name: '檯燈', price: 200, stars: 15 },
};
/** 食物：價格、加多少飽足度、加星星 */
export const FOODS = {
  seed: { name: '瓜子', price: 3, full: 10, stars: 0 },
  carrot: { name: '紅蘿蔔', price: 8, full: 20, stars: 0 },
  apple: { name: '蘋果', price: 8, full: 18, stars: 1 },
  corn: { name: '玉米', price: 12, full: 30, stars: 0 },
  mealworm: { name: '麵包蟲', price: 20, full: 35, stars: 2 },
};

/** 一次性的里程碑任務 */
export const STREAK_GOALS = [[3, 20], [7, 50], [14, 100], [30, 250]];
export const TOTAL_GOALS = [[10, 40], [30, 100], [100, 300], [365, 1000]];
export const DAILY_RECORD = 10;   // 今天有記帳
export const DAILY_STREAK_BONUS = 2; // 連續每多一天 +2，最多 +20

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
export const fullNow = (s, now = Date.now()) => Math.max(0, Math.min(100, s.full - (now - s.fullAt) / (DECAY_HOURS * HOUR)));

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
export function tasksOf(s, days, today) {
  const streak = streakOf(days, today);
  const daily = DAILY_RECORD + Math.min(20, Math.max(0, streak - 1) * DAILY_STREAK_BONUS);
  const list = [{ id: 'daily', title: '今天記一筆帳', sub: streak > 1 ? `連續 ${streak} 天，多 ${daily - DAILY_RECORD} 顆` : '', reward: daily, done: days.has(today), claimed: s.claimed.day === today }];
  for (const [n, r] of STREAK_GOALS) list.push({ id: `streak:${n}`, title: `連續記帳 ${n} 天`, sub: `目前 ${streak} 天`, reward: r, done: streak >= n, claimed: s.claimed.streak.includes(n) });
  for (const [n, r] of TOTAL_GOALS) list.push({ id: `total:${n}`, title: `累積記帳 ${n} 天`, sub: `目前 ${days.size} 天`, reward: r, done: days.size >= n, claimed: s.claimed.total.includes(n) });
  return list;
}

/** 領任務獎勵 */
export function claim(s, id, days, today) {
  const t = tasksOf(s, days, today).find((x) => x.id === id);
  if (!t || !t.done || t.claimed) throw new Error('還不能領');
  const claimed = { ...s.claimed, streak: [...s.claimed.streak], total: [...s.claimed.total] };
  if (id === 'daily') claimed.day = today;
  else if (id.startsWith('streak:')) claimed.streak.push(Number(id.split(':')[1]));
  else claimed.total.push(Number(id.split(':')[1]));
  return { ...s, seeds: s.seeds + t.reward, claimed };
}

export function buyFood(s, key, qty = 1) {
  const f = FOODS[key];
  const cost = f.price * qty;
  if (s.seeds < cost) throw new Error('瓜子不夠');
  return { ...s, seeds: s.seeds - cost, food: { ...s.food, [key]: (s.food[key] ?? 0) + qty } };
}

export function feed(s, key, now = Date.now()) {
  if (!(s.food[key] > 0)) throw new Error('沒有這個食物了');
  const f = FOODS[key];
  return {
    ...s, full: Math.min(100, fullNow(s, now) + f.full), fullAt: now, stars: s.stars + f.stars,
    food: { ...s.food, [key]: s.food[key] - 1 },
  };
}

/** 摸摸：每天前幾次加一顆星 */
export function pet(s, today) {
  const n = s.pet.day === today ? s.pet.n : 0;
  return { ...s, pet: { day: today, n: n + 1 }, stars: s.stars + (n < PET_DAILY ? 1 : 0) };
}

/** 買家具：只能一級一級買 */
export function buyFurniture(s, slot, tier) {
  const cur = s.owned[slot] ?? 0;
  if (tier !== cur + 1) throw new Error('要先買前一級');
  const [price, stars] = FURNITURE[slot].tiers[tier - 1];
  if (s.stars < stars) throw new Error(`需要 ${stars} 顆星`);
  if (s.seeds < price) throw new Error('瓜子不夠');
  return { ...s, seeds: s.seeds - price, owned: { ...s.owned, [slot]: tier }, placed: { ...s.placed, [slot]: tier } };
}

export function buyDeco(s, key) {
  const d = DECOS[key];
  if (s.decos[key]) throw new Error('已經有了');
  if (s.stars < d.stars) throw new Error(`需要 ${d.stars} 顆星`);
  if (s.seeds < d.price) throw new Error('瓜子不夠');
  return { ...s, seeds: s.seeds - d.price, decos: { ...s.decos, [key]: { placed: true } } };
}

/** 布置：家具換成已經有的某一級，或收起來（0） */
export function place(s, slot, tier) {
  if (tier > (s.owned[slot] ?? 0)) throw new Error('還沒有這個');
  return { ...s, placed: { ...s.placed, [slot]: tier } };
}
export const toggleDeco = (s, key) => ({ ...s, decos: { ...s.decos, [key]: { placed: !s.decos[key]?.placed } } });

/** 心情：睡覺（晚上）／餓／普通 */
export function moodOf(s, now = Date.now()) {
  const h = new Date(now).getHours();
  if (h >= 23 || h < 7) return 'sleep';
  return fullNow(s, now) < HUNGRY ? 'sad' : 'ok';
}
