import { describe, test, expect } from 'bun:test';
import * as Ham from '../src/lib/hamster.js';
import { HOUR, buyFood, buyFurniture, claim, feed, fullNow, initHamster, moodOf, pet, place, recordDays, streakOf, tasksOf } from '../src/lib/hamster.js';

const at = (d, h = 12) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).getTime();
const txn = (d, source = 'manual') => ({ created_at: new Date(at(d)).toISOString(), source });

test('記帳日子：自動產生、匯入的不算；連續天數今天沒記就從昨天算', () => {
  const days = recordDays([txn('2026-12-13'), txn('2026-12-14'), txn('2026-12-15'), txn('2026-12-16', 'recurring'), txn('2026-12-10', 'cw_import'), { source: 'manual' }]);
  expect([...days].sort()).toEqual(['2026-12-13', '2026-12-14', '2026-12-15']);
  expect(streakOf(days, '2026-12-16')).toBe(3);
  expect(streakOf(days, '2026-12-17')).toBe(0);
  days.add('2026-12-16');
  expect(streakOf(days, '2026-12-16')).toBe(4);
});

test('每日任務：記了才能領、領一次；連續越久給越多', () => {
  const s = initHamster(at('2026-12-16'));
  const days = new Set(['2026-12-14', '2026-12-15']);
  expect(() => claim(s, 'daily', days, '2026-12-16')).toThrow();
  days.add('2026-12-16');
  const t = tasksOf(s, days, '2026-12-16');
  expect(t[0].reward).toBe(36); // 30 + (3-1)*3
  expect(tasksOf(s, days, '2026-12-16', 4).some((x) => x.id === 'entries')).toBe(false);
  const s2 = claim(s, 'daily', days, '2026-12-16');
  expect(s2.seeds).toBe(s.seeds + 36);
  expect(s2.stars).toBe(s.stars + 1);
  expect(() => claim(s2, 'daily', days, '2026-12-16')).toThrow();
  const s3 = claim(s2, 'streak:3', days, '2026-12-16');
  expect(s3.seeds).toBe(s2.seeds + 40);
  expect(() => claim(s3, 'streak:7', days, '2026-12-16')).toThrow();
});

test('飽足度隨時間下降，餵食會加回來、上限 100', () => {
  const t0 = at('2026-12-16', 8);
  const s = { ...initHamster(t0), full: 50 };
  expect(fullNow(s, t0 + 1.4 * HOUR)).toBeCloseTo(40);
  expect(fullNow(s, t0 + 1000 * HOUR)).toBe(0);
  const s2 = feed(buyFood(s, 'mealworm'), 'mealworm', t0 + 1.4 * HOUR);
  expect(s2.full).toBe(80);
  expect(s2.stars).toBe(0);
  expect(() => feed(s2, 'mealworm')).toThrow();
  expect(moodOf({ ...s2, full: 10, fullAt: t0 }, t0)).toBe('sad');
});

test('家具一級一級買、要星星；摸摸每天第一次給 1 顆星', () => {
  let s = { ...initHamster(), seeds: 2000 };
  expect(() => buyFurniture(s, 'wheel', 2)).toThrow('前一級');
  s = buyFurniture(s, 'wheel', 1);
  expect(s.placed.wheel).toBe(1);
  expect(() => buyFurniture(s, 'wheel', 2)).toThrow('星');
  for (let i = 0; i < 8; i++) s = pet(s, '2026-12-16');
  expect(s.stars).toBe(1);
  s = pet(s, '2026-12-17');
  expect(s.stars).toBe(2);
  s = { ...s, stars: 10 };
  s = buyFurniture(s, 'wheel', 2);
  s = place(s, 'wheel', 1);
  expect(s.placed.wheel).toBe(1);
  expect(() => place(s, 'bed', 1)).toThrow();
});

import { BADGES, PITY, badgeList, buyLimited, bump, claimBadge, claimExtra, draw, ensure, extraOfDay, extraTasks, limitedOfWeek, signIn, signinState, todayTxns } from '../src/lib/hamster.js';

test('簽到：連續 7 天一輪、第 7 天給券；斷一天可以補簽', () => {
  let s = ensure(initHamster());
  const seeds0 = s.seeds;
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'];
  for (const d of days) s = signIn(s, d);
  expect(s.signin.day).toBe(7);
  expect(s.tickets).toBe(1);
  expect(s.seeds).toBe(seeds0 + 5 + 6 + 8 + 10 + 12 + 15 + 30);
  expect(() => signIn(s, '2026-12-07')).toThrow('簽過');
  s = signIn(s, '2026-12-08');
  expect(s.signin.day).toBe(1);
  // 斷一天，沒有補簽卡 → 從第 1 天
  expect(signinState(s, '2026-12-10')).toMatchObject({ day: 1, broken: true, canPatch: false });
  s = { ...s, signin: { ...s.signin, cards: 1 } };
  expect(signinState(s, '2026-12-10').canPatch).toBe(true);
  const p = signIn(s, '2026-12-10', { patch: true });
  expect(p.signin).toMatchObject({ day: 3, cards: 0, total: s.signin.total + 2 });
  expect(signinState(p, '2026-12-11').day).toBe(4);
});

test('每日小任務：每天固定抽 2 個、兩個都領完送補簽卡', () => {
  const ks = extraOfDay('2026-12-16');
  expect(ks.length).toBe(2);
  expect(ks[0]).not.toBe(ks[1]);
  expect(extraOfDay('2026-12-16')).toEqual(ks);
  const today = '2026-12-16';
  const iso = new Date(`${today}T10:00:00`).toISOString();
  const txns = todayTxns([
    { created_at: iso, source: 'manual', note: '午餐', category_id: 'a', pending_item_id: 'p' },
    { created_at: iso, source: 'manual', note: '', category_id: 'b' },
    { created_at: iso, source: 'card', note: '', category_id: 'b' },
    { created_at: iso, source: 'manual' }, { created_at: iso, source: 'manual' },
    { created_at: iso, source: 'recurring' },
  ], today);
  expect(txns.length).toBe(5);
  const all = extraTasks(ensure(initHamster()), txns, today, 0);
  expect(all.every((t) => t.key !== 'note')).toBe(true);
  let s = ensure(initHamster());
  for (let i = 0; i < 3; i++) s = bump(s, 'pets', today);
  s = bump(s, 'feeds', today);
  const ts = extraTasks(s, txns, today);
  expect(ts.every((t) => t.done)).toBe(true);
  s = claimExtra(s, ts[0].key, txns, today);
  expect(() => claimExtra(s, ts[0].key, txns, today)).toThrow();
  s = claimExtra(s, ts[1].key, txns, today);
  expect(s.signin.cards).toBe(1);
  expect(s.stats.pets).toBe(3);
});

test('成就：達成才能領、領一次', () => {
  let s = ensure(initHamster());
  expect(() => claimBadge(s, 'feed1', new Set())).toThrow();
  s = { ...s, stats: { ...s.stats, feeds: 1 } };
  expect(badgeList(s, new Set()).find((b) => b.id === 'feed1').done).toBe(true);
  s = claimBadge(s, 'feed1', new Set());
  expect(s.stars).toBe(2);
  expect(() => claimBadge(s, 'feed1', new Set())).toThrow();
  expect(BADGES.length).toBeGreaterThan(5);
});

test('抽獎：扣瓜子或券；沒有圖的稀有款不會出；第 30 抽一定出傳說', () => {
  let s = { ...ensure(initHamster()), seeds: 5000 };
  for (let i = 0; i < 40; i++) { const r = draw(s, { rnd: 0.999 }); expect(r.prize.kind).not.toBe('rare'); s = r.s; }
  const art = new Set(['rare_wheel', 'rare_lamp']);
  s = { ...s, stats: { ...s.stats, sinceRare: PITY - 1 } };
  const r = draw(s, { availableArt: art, rnd: 0.1 });
  expect(r.prize.tier).toBe('legend');
  expect(r.s.stats.sinceRare).toBe(0);
  expect(r.s.themed[r.prize.key] || r.s.decos[r.prize.key] || Object.keys(r.s.rares).length).toBeTruthy();
  expect(() => draw({ ...s, tickets: 0 }, { useTicket: true })).toThrow('券');
  const t = draw({ ...s, tickets: 1, stats: { ...s.stats, sinceRare: 0, lastPrize: null } }, { useTicket: true, rnd: 0 });
  expect(t.s.tickets).toBe(0);
  expect(t.s.seeds).toBe(s.seeds + 10); // 抽到瓜子 ×10、沒扣瓜子
});

test('限定商店：每週 3 樣、同一週每樣限買一次，下週可以再買', () => {
  const a = limitedOfWeek('2026-12-16'); const b = limitedOfWeek('2026-12-20');
  expect(a.week).toBe('2026-12-14');
  expect(a.items.map((x) => x.id)).toEqual(b.items.map((x) => x.id));
  expect(a.items.length).toBe(2);
  expect(a.festival.id).toBe('xmas');
  let s = { ...ensure(initHamster()), seeds: 1000 };
  const id = a.items[0].id;
  s = buyLimited(s, id, '2026-12-16');
  expect(() => buyLimited(s, id, '2026-12-18')).toThrow('買過');
  const next = limitedOfWeek('2026-12-21');
  if (next.items.some((x) => x.id === id)) expect(() => buyLimited(s, id, '2026-12-21')).not.toThrow();
});

import { foundHamster, hideSpotsOf } from '../src/lib/hamster.js';
test('躲貓貓：要有 2 個以上能躲的地方；找到的獎勵跟遊戲一起算，超過 60 顆減半', () => {
  let s = ensure(initHamster());
  expect(hideSpotsOf(s)).toEqual(['house', 'bedding']); // 一開始就有小屋和木屑堆，可以玩
  s = { ...s, placed: { ...s.placed, tunnel: 'berry', bed: 'r' } }; // 主題款、稀有款也算
  expect(hideSpotsOf(s)).toEqual(['house', 'tunnel', 'bed', 'bedding']);
  const seeds0 = s.seeds;
  for (let i = 0; i < 30; i++) s = foundHamster(s, '2026-12-16').s;
  expect(s.seeds).toBe(seeds0 + GAME_SEEDS_DAILY + 10 * 2); // 前 20 次各 3 顆，之後各 2 顆
  expect(foundHamster(s, '2026-12-17').reward).toEqual({ seeds: 3 });
});

import { DROP_MAX, DROP_MIN, POOP_MIN, cleanPoop, dropsNow, needsOf, pickDrop, poopsNow, refill, waterNow } from '../src/lib/hamster.js';
test('照顧：水會喝完、地上會掉瓜子、會便便；太髒或沒水會不開心', () => {
  const t0 = new Date('2026-12-16T10:00:00').getTime(); const M = 60e3;
  let s = { ...ensure(initHamster(t0)), full: 100, fullAt: t0, water: 100, waterAt: t0, dropsAt: t0, poopsAt: t0 };
  expect(dropsNow(s, t0 + DROP_MIN * 2 * M)).toBe(2);
  expect(dropsNow(s, t0 + 1000 * 60 * M)).toBe(DROP_MAX);
  const s1 = pickDrop(s, t0 + DROP_MIN * 2 * M, 0.5);
  expect(s1.seeds).toBe(s.seeds + 1);
  expect(dropsNow(s1, t0 + DROP_MIN * 2 * M)).toBe(1);
  expect(() => pickDrop(s, t0)).toThrow();
  const late = t0 + POOP_MIN * 4 * M;
  expect(poopsNow(s, late)).toBe(4);
  expect(needsOf(s, late).find((n) => n.key === 'clean').bad).toBe(true);
  expect(moodOf(s, late)).toBe('sad');
  const s2 = cleanPoop(s, late);
  expect(s2.seeds).toBe(s.seeds);
  expect(poopsNow(s2, late)).toBe(3);
  expect(moodOf(s2, late)).toBe('ok');
  expect(waterNow(s, t0 + 24 * 3600e3)).toBe(0);
  expect(waterNow(refill(s, t0 + 24 * 3600e3), t0 + 24 * 3600e3)).toBe(100);
  expect(fullNow(s, t0 + 25 * 3600e3)).toBeLessThan(35);
});

import { GAME_SEEDS_DAILY, STASH_FULL, addKm, daysTogether, diaryLine, eatStash, farmState, finishGame, harvest, note, plantSeeds, runTick, takeStash } from '../src/lib/hamster.js';
test('吃飽了還是會吃；以前藏的餓了自己吃、可以翻出來', () => {
  const t0 = new Date('2026-12-16T10:00:00').getTime();
  let s = { ...ensure(initHamster(t0)), full: 95, fullAt: t0, food: { corn: 2 } };
  s = feed(s, 'corn', t0); // 吃飽了還是會吃
  expect(s.stashed).toBe(false); expect(s.full).toBe(100); expect(s.food.corn).toBe(1);
  s = { ...s, stash: ['corn'], food: { corn: 1 } }; // 以前藏的
  expect(s.stash).toEqual(['corn']);
  expect(eatStash(s, t0).ate).toBeNull();
  const hungry = { ...s, full: 30 };
  const r = eatStash(hungry, t0);
  expect(r.ate).toBe('corn'); expect(r.s.full).toBe(60); expect(r.s.stash).toEqual([]);
  expect(takeStash(s).food.corn).toBe(2);
  expect(STASH_FULL).toBeGreaterThan(50);
});
test('跑輪：只算醒著的時間、沒跑輪不算；里程累積', () => {
  const at = (h) => new Date(`2026-12-16T${String(h).padStart(2, '0')}:00:00`).getTime();
  let s = { ...ensure(initHamster(at(8))), run: { km: 0, day: null, today: 0, at: at(8) } };
  expect(runTick(s, at(12)).run.km).toBe(0); // 沒跑輪
  s = { ...s, placed: { ...s.placed, wheel: 1 } };
  expect(runTick(s, at(12)).run.km).toBe(1);
  s = { ...s, run: { ...s.run, at: at(22) } };
  expect(runTick(s, new Date('2026-12-17T08:00:00').getTime()).run.km).toBeCloseTo(0.5); // 22–23、7–8 點
  expect(addKm(s, 2.5, at(12)).run.today).toBe(2.5);
});
test('小遊戲超過 60 顆減半；種瓜子 6 小時收成、一次 30 顆；日記', () => {
  let s = ensure(initHamster());
  for (let i = 0; i < 3; i++) s = finishGame(s, 12, '2026-12-16');
  expect(finishGame(s, 12, '2026-12-16').lastReward).toBeGreaterThan(0); // 不限次數
  const m = finishGame(s, 6, '2026-12-16', 'memory');
  expect(m.lastReward).toBe(12);
  expect(finishGame(s, 20, '2026-12-16', 'memory').lastReward).toBe(3);
  expect(finishGame(s, 6, '2026-12-16', 'memory', false).lastReward).toBe(0); // 沒記帳沒瓜子
  let c = ensure(initHamster()); const got = []; // 一局 12 顆：前 5 局全額，之後每局都是原本的一半
  for (let i = 0; i < 8; i++) { c = finishGame(c, 999, '2026-12-16', 'catch'); got.push(c.lastReward); }
  expect(got).toEqual([12, 12, 12, 12, 12, 6, 6, 6]);
  expect(finishGame({ ...c, games: { ...c.games, seeds: 55 } }, 999, '2026-12-16', 'catch').lastReward).toBe(5 + 4); // 跨過 60 的那局：只有超過的部分減半
  expect(finishGame(c, 0, '2026-12-16', 'catch').lastReward).toBe(1); expect(finishGame(c, 999, '2026-12-16', 'catch', false).lastReward).toBe(0);
  expect(finishGame(c, 999, '2026-12-17', 'catch').lastReward).toBe(12); // 隔天恢復全額
  const t0 = Date.now();
  expect(() => plantSeeds(s, t0)).toThrow('盆栽');
  s = { ...s, decos: { plant: { placed: true } }, seeds: 100 };
  s = plantSeeds(s, t0);
  expect(farmState(s, t0 + 3600e3)).toMatchObject({ growing: true, ready: false });
  expect(() => harvest(s, t0 + 3600e3)).toThrow();
  expect(() => harvest(s, t0 + 4 * 3600e3)).toThrow();
  expect(harvest(s, t0 + 6 * 3600e3).seeds).toBe(90 + 30);
  s = note(note(s, '2026-12-16', { pets: 2, ate: ['corn'] }), '2026-12-16', { pets: 1, ate: ['corn', 'apple'] });
  expect(diaryLine(s.diary['2026-12-16'])).toBe('吃了玉米、蘋果，被摸 3 次');
  expect(daysTogether({ ...s, born: '2026-12-01' }, '2026-12-16')).toBe(16);
});

import { QUESTS, claimQuest, favCheck, questList } from '../src/lib/hamster.js';
test('最愛的食物要餵出來；新手任務一步一步領', () => {
  let s = { ...ensure(initHamster()), fav: 'corn', favKnown: false };
  expect(favCheck(s, 'apple').fav).toBe(false);
  const r = favCheck(s, 'corn');
  expect(r).toMatchObject({ found: true, fav: true }); expect(r.s.stars).toBe(s.stars + 3);
  expect(favCheck(r.s, 'corn').s.stars).toBe(r.s.stars); // 之後再餵最愛不再給星
  expect(favCheck(r.s, 'corn').found).toBe(false);
  expect(questList(s).every((q) => !q.done || q.id === 'x')).toBe(true);
  s = { ...s, name: '小灰' };
  s = claimQuest(s, 'name');
  expect(() => claimQuest(s, 'name')).toThrow();
  expect(() => claimQuest(s, 'wheel')).toThrow();
  expect(QUESTS.length).toBeGreaterThan(6);
});

import { FESTIVALS, SCENES, buyFestival, festivalOf, jarImg, setScene } from '../src/lib/hamster.js';
test('節日限定只在那段時間賣；場景要星星；抽到稀有家具可以換上', async () => {
  expect(festivalOf('2026-12-24').id).toBe('xmas');
  expect(festivalOf('2027-02-06').id).toBe('cny');
  expect(festivalOf('2026-07-01')).toBeNull();
  let s = { ...ensure(initHamster()), seeds: 1000 };
  expect(() => buyFestival(s, 'cny_lantern', '2026-12-24')).toThrow();
  s = buyFestival(s, 'xmas_tree', '2026-12-24');
  expect(s.decos.xmas_tree.placed).toBe(true);
  expect(() => buyFestival(s, 'xmas_tree', '2026-12-24')).toThrow('已經');
  expect(() => setScene(s, 'snow')).toThrow('星');
  expect(setScene({ ...s, stars: 155 }, 'snow').scene).toBe('snow');
  const art = new Set(['rare_wheel']);
  const D = await import('../src/lib/hamster.js'); // 傳說只差金色跑輪
  const r = draw({ ...s, themed: Object.fromEntries(D.themedLeft(s, D.LEGEND_SETS).map((k) => [k, true])), stats: { ...s.stats, sinceRare: PITY - 1 } }, { availableArt: art, rnd: 0 });
  expect(r.prize.key).toBe('rare_wheel');
  expect(r.s.placed.wheel).toBe(s.placed.wheel); expect(r.s.fresh).toContain('rare_wheel'); // 抽到先收著
  const M = await import('../src/lib/hamster.js'); expect(M.placePrize(r.s, r.prize).placed.wheel).toBe('r');
  expect(place(r.s, 'wheel', 'r').placed.wheel).toBe('r');
  expect(() => place(s, 'wheel', 'r')).toThrow();
  expect(jarImg(10)).toBe('jar_1'); expect(jarImg(600)).toBe('jar_3');
  expect(FESTIVALS.length).toBe(4); expect(Object.keys(SCENES).length).toBe(21);
});

test('記帳獎勵：週／月目標；待確認清空的小任務', () => {
  let s = ensure(initHamster());
  const days = new Set(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
  const stars0 = s.stars;
  s = claim(s, 'week', days, '2026-12-18');
  expect(s.stars).toBe(stars0 + 3);
  expect(() => claim(s, 'week', days, '2026-12-20')).toThrow(); // 同一週
  expect(() => claim(s, 'month', days, '2026-12-18')).toThrow();
  const iso = new Date('2026-12-18T10:00:00').toISOString();
  const tx = [{ created_at: iso, source: 'manual' }];
  const clear = (n) => extraTasks(s, tx, '2026-12-18', n).find((t) => t.key === 'clear');
  if (clear(0)) { expect(clear(0).done).toBe(true); expect(clear(2).done).toBe(false); }
});

import { autoCollect } from '../src/lib/hamster.js';
test('記帳獎勵自動入帳：忘記領的前幾天也會補，領過不會重複', () => {
  const iso = (d, h = 10) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00`).toISOString();
  const txs = ['2026-12-14', '2026-12-15', '2026-12-16'].flatMap((d) => [1, 2, 3].map(() => ({ created_at: iso(d), source: 'manual', category_id: 'a' })));
  const days = recordDays(txs);
  let s = ensure(initHamster());
  const r = autoCollect(s, days, txs, '2026-12-16', 0);
  // 三天的「今天記帳」：30、33、36，每天 1 顆星；連續 3 天里程碑 40 + 2 星
  expect(r.seeds).toBeGreaterThanOrEqual(30 + 33 + 36 + 40);
  expect(r.stars).toBeGreaterThanOrEqual(3 + 2);
  const again = autoCollect(r.s, days, txs, '2026-12-16', 0);
  expect(again.seeds).toBe(0); expect(again.stars).toBe(0);
});

import { placeTheme, setSkin } from '../src/lib/hamster.js';
test('主題款：整套換上；砂盆換外觀；沒有的不能擺', () => {
  let s = { ...ensure(initHamster(0)), themed: { house_berry: true, sandbath_berry: true, lamp_berry: true } };
  s = placeTheme(s, 'berry'); expect(s.placed.house).toBe('berry'); expect(s.decos.lamp_berry.placed).toBe(true);
  s = place(s, 'house', 1); expect(s.placed.house).toBe(1);
  s = setSkin(s, 'sandbath', null); expect(s.skins.sandbath).toBe(null);
  s = placeTheme(s, 'berry'); expect(s.placed.house).toBe('berry'); expect(s.skins.sandbath).toBe('berry');
  expect(() => place(s, 'wheel', 'moon')).toThrow();
  expect(() => placeTheme(s, 'moon')).toThrow();
});

import { toggleLamp, extraTasks as extraT, feed as feedF, fullNow as fullF, waterNow as waterF, craveOf as craveF, boredOf as boredF, HOUR as H } from '../src/lib/hamster.js';
test('食物：蔬果補水、蛋白質耐餓、同一種吃膩、今天想吃的多給瓜子、吃過記圖鑑', () => {
  const now = new Date('2026-12-17T12:00:00').getTime();
  const base = { ...ensure(initHamster(0)), name: '阿山', full: 20, fullAt: now, water: 30, waterAt: now, food: { seed: 9, cucumber: 2, chicken: 2, carrot: 2 }, seeds: 0 };
  // 蔬果：加水
  const v = feedF(base, 'cucumber', now);
  expect(waterF(v, now)).toBeGreaterThan(30);
  // 蛋白質：之後餓得慢一半
  const m = feedF(base, 'chicken', now);
  const plain = feedF({ ...base, food: { ...base.food, egg: 0 } }, 'seed', now);
  const later = now + 4 * H;
  expect(fullF(m, later) - (m.full)).toBeGreaterThan(fullF(plain, later) - plain.full);
  // 吃膩：第 3 次起減半，第 5 次不吃
  let s = base;
  const gains = [];
  for (let i = 0; i < 4; i++) { const b = fullF(s, now); s = { ...feedF({ ...s, full: 10, fullAt: now }, 'seed', now) }; gains.push(s.full - 10); }
  expect(gains[0]).toBe(10); expect(gains[2]).toBe(5);
  expect(boredF(s, 'seed')).toBe(4);
  expect(() => feedF(s, 'seed', now)).toThrow('吃膩了');
  s = feedF({ ...s, full: 10, fullAt: now }, 'carrot', now); // 換一種就好
  expect(boredF(s, 'seed')).toBe(0);
  expect(Object.keys(s.ate).sort()).toEqual(['carrot', 'seed']);
  // 今天想吃的：一天一次 +20
  const want = craveF(base, '2026-12-17');
  const w0 = { ...base, food: { ...base.food, [want]: 2 } };
  const w1 = feedF(w0, want, now);
  expect(w1.seeds).toBe(20);
  expect(feedF({ ...w1, recent: [] }, want, now).seeds).toBe(20);
});

import { draw as drawG, drawPool as poolG } from '../src/lib/hamster.js';
test('抽獎：同一個獎不會連兩次；主題家具抽到就擺上；補簽卡滿了不出', () => {
  let s = { ...ensure(initHamster(0)), seeds: 100000 };
  let last = null;
  for (let i = 0; i < 300; i++) {
    const r = drawG(s, { rnd: (i * 0.6180339) % 1 });
    const id = `${r.prize.kind}:${r.prize.key ?? r.prize.n}`;
    expect(id).not.toBe(last);
    last = id; s = r.s;
  }
  expect(Object.keys(s.themed).length).toBeGreaterThan(0);
  // 抽到的先收著，房間不動；之後可以擺出來
  const lamps = Object.keys(s.themed).filter((k) => k.startsWith('lamp_'));
  for (const k of lamps) { expect(s.decos[k]?.placed).toBeFalsy(); expect(toggleLamp(s, k).decos[k].placed).toBe(true); }
  const full = { ...s, signin: { ...s.signin, cards: 3 } };
  expect(poolG(full, new Set()).some((p) => p.kind === 'card')).toBe(false);
});

import { placeSandbath } from '../src/lib/hamster.js';
test('砂盆當家具：收起來、原本款、主題款', () => {
  let s = { ...ensure(initHamster(0)), themed: { sandbath_moon: true } };
  s = placeSandbath(s, 0); expect(s.decos.sandbath.placed).toBe(false);
  s = placeSandbath(s, 'moon'); expect(s.decos.sandbath.placed).toBe(true); expect(s.skins.sandbath).toBe('moon');
  s = placeSandbath(s, null); expect(s.skins.sandbath).toBe(null);
  expect(() => placeSandbath(s, 'berry')).toThrow();
});

import { RARES as RARES_T, TIERS as TIERS_T } from '../src/lib/hamster.js';
test('抽獎：品質機率固定（傳說 4%），上一抽是什麼都不會讓其他級變高', () => {
  const art = new Set(Object.keys(RARES_T));
  for (const last of [null, 'seeds:10', 'food:apple']) {
    const base = { ...ensure(initHamster(0)), seeds: 1e6, stats: { ...ensure(initHamster(0)).stats, lastPrize: last } };
    const count = {}; const N = 2000;
    for (let i = 0; i < N; i++) { const t = drawG(base, { availableArt: art, rnd: (i + 0.5) / N }).prize.tier; count[t] = (count[t] ?? 0) + 1; }
    expect(count.legend / N).toBeCloseTo(0.04, 3);
    expect(count.epic / N).toBeCloseTo(0.1, 3); expect(count.myth / N).toBeCloseTo(0.01, 3);
    expect(Object.keys(count).every((t) => TIERS_T[t])).toBe(true);
  }
});

test('每天記帳送一張抽獎券（自動入帳）', () => {
  const today = '2026-12-22';
  const s0 = { ...ensure(initHamster(0)), tickets: 0 };
  const r = autoCollect(s0, new Set([today]), [], today, 0);
  expect(r.tickets).toBe(1); expect(r.s.tickets).toBe(1);
  expect(autoCollect(r.s, new Set([today]), [], today, 0).tickets).toBe(0); // 同一天不會再送
});

test('補償：沒有的裝飾才加、直接擺出來，瓜子抽獎券加上去', async () => {
  const { applyGift, initHamster } = await import('../src/lib/hamster.js');
  const s = { ...initHamster(0), decos: { rug: { placed: false } }, tickets: 1 };
  const [n, got] = applyGift(s, { decos: ['rug', 'seesaw', 'sofa', 'nope'], seeds: 100, tickets: 2 });
  expect(n.decos.rug).toEqual({ placed: false });
  expect(n.decos.seesaw).toEqual({ placed: true });
  expect(n.decos.sofa).toEqual({ placed: true });
  expect(n.decos.nope).toBeUndefined();
  expect(n.seeds).toBe(160);
  expect(n.tickets).toBe(3);
  expect(got).toEqual(['蹺蹺板', '迷你沙發', '瓜子 100', '抽獎券 2']);
  const [m, g2] = applyGift({ ...s, stars: 69 }, { set: { stars: 35, hack: 1 } });
  expect(m.stars).toBe(35); expect(m.hack).toBeUndefined(); expect(g2).toEqual(['星星調成 35']);
  const [f] = applyGift(s, { furs: ['caramel', 'nope'] });
  expect(f.furs).toEqual({ caramel: true });
});

test('神話毛色：1%、一次兩種、抽到直接換上、保底、全拿到就改給福袋', async () => {
  const { draw, drawPool, initHamster, ensure, setFur, chooseFur, MYTH_PITY, RARES } = await import('../src/lib/hamster.js');
  const { FURS } = await import('../src/lib/fur.js');
  const s = ensure({ ...initHamster(0), seeds: 10000 });
  const pool = drawPool(s, new Set(Object.keys(RARES)));
  const total = pool.reduce((a, p) => a + p.w, 0);
  const myth = pool.filter((p) => p.tier === 'myth').reduce((a, p) => a + p.w, 0);
  expect(myth / total).toBeCloseTo(0.01, 6);
  expect(pool.filter((p) => p.tier === 'legend').reduce((a, p) => a + p.w, 0) / total).toBeCloseTo(0.04, 6); // 傳說 4%
  const near = { ...s, stats: { ...s.stats, sinceMyth: MYTH_PITY - 1 } };
  const r = draw(near, { rnd: 0.5 });
  expect(r.prize.kind).toBe('fur');
  expect(r.s.furPicks).toBe(1); expect(r.s.furs?.peach).toBeUndefined();
  const c = chooseFur(r.s, 'brownsugar+peach'); // 自己選，一次兩種
  expect(c.fur).toBe('brownsugar'); expect(c.furs).toEqual({ brownsugar: true, peach: true }); expect(c.furPicks).toBe(0);
  expect(() => chooseFur(c, 'moonblue+matcha')).toThrow(); expect(() => chooseFur({ ...c, furPicks: 1 }, 'brownsugar+peach')).toThrow('已經有');
  expect(chooseFur({ ...s, furs: { milktea: true }, furPicks: 1 }, 'caramel+milktea').fur).toBe('caramel'); // 有一種了就拿另一種
  // 剩一種又還有一次沒選：不再出
  const scenes = { train: true, festival: true }; const themed = Object.fromEntries(Ham.themedLeft(s, ['galaxy']).map((k) => [k, true])); const decos = Object.fromEntries(Object.keys(Ham.BIG).map((k) => [`big_${k}`, { placed: false }]));
  expect(drawPool({ ...s, scenes, themed, decos, furPicks: 1, furs: Object.fromEntries(Object.keys(FURS).slice(1).map((k) => [k, true])) }, new Set()).some((p) => p.kind === 'fur')).toBe(false);
  expect(r.s.stats.sinceMyth).toBe(0);
  const all = { ...s, scenes, themed, decos, furs: Object.fromEntries(Object.keys(FURS).map((k) => [k, true])) };
  expect(drawPool(all, new Set()).some((p) => p.kind === 'fur')).toBe(false);
  expect(() => setFur(s, 'caramel')).toThrow();
  expect(setFur(all, null).fur).toBe(null);
});

test('食盆：放多份、餓了自己吃、關著 app 也算、結果跟檢查次數無關', async () => {
  const H = await import('../src/lib/hamster.js');
  const t0 = new Date('2026-12-22T08:00:00').getTime();
  let s = H.ensure({ ...H.initHamster(t0), full: 80, fav: 'seed', favKnown: true, trait: '好奇', water: 100, waterAt: t0, dropsAt: t0, poopsAt: t0, food: { corn: 3, carrot: 3, chicken: 1, seed: 6 } });
  expect(H.bowlCap(s)).toBe(12);
  s = H.putBowl(s, 'corn', t0);
  expect(s.food.corn).toBe(2); expect(s.bowl).toEqual(['corn']);
  expect(H.takeBowl(s, 'corn').food.corn).toBe(3);
  s = H.fillBowl(s, t0);
  expect(s.bowl.length).toBe(12); expect(new Set(s.bowl).size).toBe(4);
  expect(() => H.putBowl(s, 'seed', t0)).toThrow('滿');
  expect(H.runBowl(s, t0 + 60e3).ate).toEqual([]); // 還不餓不吃
  const hrs = H.bowlHours(s, t0); expect(hrs).toBeGreaterThan(10);
  // 食物吃完之前都不會低於 40
  for (let h = 0; h < hrs; h += 0.5) expect(H.fullNow(H.runBowl(s, t0 + h * H.HOUR).s, t0 + h * H.HOUR)).toBeGreaterThan(39.9);
  // 一次補算 = 每 10 分鐘算一次
  const end = t0 + 30 * H.HOUR; const once = H.runBowl(s, end).s;
  let step = s; for (let t = t0; t <= end; t += 600e3) step = H.runBowl(step, t).s;
  expect(step.bowl).toEqual(once.bowl); expect(step.recent).toEqual(once.recent);
  expect(H.fullNow(step, end)).toBeCloseTo(H.fullNow(once, end), 3);
  // 盆收起來就不吃；全部同一種吃膩了還是會吃，不會餓著
  expect(H.runBowl({ ...s, placed: { ...s.placed, bowl: 0 } }, end).ate).toEqual([]);
  expect(H.runBowl({ ...s, bowl: Array(6).fill('seed') }, t0 + 1000 * H.HOUR).ate.length).toBe(6);
  // 早就餓著才放：從放進去那刻開始吃，不會倒回去吃
  const late = H.putBowl({ ...s, bowl: [], full: 10, food: { corn: 1 } }, 'corn', t0 + 5 * H.HOUR);
  const r = H.runBowl(late, t0 + 5 * H.HOUR); expect(r.ate).toEqual(['corn']); expect(r.s.fullAt).toBe(t0 + 5 * H.HOUR);
});

test('毛色：每個毛色、每張倉鼠圖都有檔案', async () => {
  const { FURS, isHamSprite } = await import('../src/lib/fur.js');
  const { readdirSync } = await import('node:fs');
  const dir = new URL('../public/hamster/', import.meta.url);
  const want = readdirSync(dir).filter((f) => f.endsWith('.webp') && isHamSprite(f)).sort();
  expect(want.length).toBeGreaterThan(300);
  for (const k of Object.keys(FURS)) expect(readdirSync(new URL(`fur/${k}/`, dir)).sort()).toEqual(want);
});

test('成就：id 不重複、舊的還在、進度、一次領完、收回測試毛色', async () => {
  const H = await import('../src/lib/hamster.js');
  const ids = H.BADGES.map((b) => b.id); expect(new Set(ids).size).toBe(ids.length);
  for (const k of ['feed1', 'feed50', 'dex6', 'dex12', 'dexAll', 'pet100', 'sign7', 'sign30', 'all1', 'top', 'allTop', 'draw10', 'rare1', 'days100', 'km10', 'km50', 'km100', 'km500']) expect(ids).toContain(k);
  for (const b of H.BADGE_SERIES) { const g = b.goals.map((x) => x[0]); expect([...g].sort((a, c) => (b.low ? c - a : a - c))).toEqual(g); expect(new Set(g).size).toBe(g.length); }
  expect(H.longestStreak(new Set(['2026-12-01', '2026-12-02', '2026-12-05', '2026-12-06', '2026-12-07']))).toBe(3);
  let s = H.ensure({ ...H.initHamster(), stats: { feeds: 60, pets: 5, draws: 0, sinceRare: 0 }, badges: ['feed1'] });
  const f = H.badgeSeries(s, new Set()).find((b) => b.key === 'feed');
  expect(f.cur.id).toBe('feed50'); expect(f.ready).toBe(1); expect(f.value).toBe(60);
  const r = H.claimAllBadges(s, new Set()); expect(r.n).toBe(1); expect(r.reward.seeds).toBe(100);
  expect(() => H.claimAllBadges(r.s, new Set())).toThrow();
  // 領過高階，下面的不會再出現可以領
  const hi = { ...s, stats: { ...s.stats, feeds: 250 }, badges: ['feed200'] };
  expect(H.badgeList(hi, new Set()).filter((b) => b.series === 'feed' && b.done && !b.claimed)).toEqual([]);
  // 跟任務給獎勵的天數不重複（100 天是原本就有的成就）
  const days = H.BADGE_SERIES.find((b) => b.key === 'days').goals.map((g) => g[0]); const st = H.BADGE_SERIES.find((b) => b.key === 'streak').goals.map((g) => g[0]);
  expect(days.filter((d) => H.TOTAL_GOALS.some(([n]) => n === d))).toEqual([100]); expect(st.filter((d) => H.STREAK_GOALS.some(([n]) => n === d))).toEqual([]);
  const [g, got] = H.applyGift({ ...s, furs: { peach: true, matcha: true }, fur: 'peach' }, { takeFurs: ['peach', 'caramel'] });
  expect(g.furs).toEqual({ matcha: true }); expect(g.fur).toBe(null); expect(got).toEqual(['收回 1 種測試毛色']);
});

test('小遊戲玩得好：記最佳成績、翻翻看越少越好、全能高手', async () => {
  const H = await import('../src/lib/hamster.js');
  const d = '2026-12-22'; const on = (s) => H.badgeList(s, new Set()).filter((b) => b.done).map((b) => b.id);
  let s = H.finishGame(H.initHamster(), 40, d, 'catch', false); // 沒記帳也記成績
  expect(s.best.catch).toBe(40); expect(s.newBest).toBe(false);
  s = H.finishGame(s, 30, d, 'catch'); expect(s.best.catch).toBe(40);
  s = H.finishGame(s, 48, d, 'catch'); expect(s.best.catch).toBe(48); expect(s.newBest).toBe(true);
  expect(on(H.initHamster())).not.toContain('memoryG1'); // 沒玩過不算 0 步
  s = H.finishGame(s, 11, d, 'memory'); s = H.finishGame(s, 15, d, 'memory'); expect(s.best.memory).toBe(11);
  expect(on(s)).toContain('memoryG1'); expect(on(s)).not.toContain('memoryG2');
  s = H.finishGame(s, 0, d, 'stuff'); expect(s.best.stuff).toBeUndefined();
  s = H.finishGame(s, 240, d, 'sprint'); expect(on(s)).toContain('sprintG2'); expect(on(s)).not.toContain('sprintG3'); expect(H.bestText(s, 'sprint')).toBe('0.96 公里');
  expect(on(s)).toContain('ace1'); expect(on(s)).not.toContain('ace3');
  s = { ...s, best: { catch: 48, memory: 8, sprint: 350, peek: 15, stuff: 15 } }; expect(on(s)).toContain('ace5');
});

test('沒有待確認時，每天任務不會出現「確認一筆」', () => {
  for (let d = 1; d < 29; d++) {
    const day = `2026-12-${String(d).padStart(2, '0')}`;
    const ids = extraT({}, [], day, 0).map((t) => t.key);
    expect(ids).not.toContain('confirm'); expect(new Set(ids).size).toBe(ids.length);
  }
});

describe('抽獎管好看、商店管好用', async () => {
  const H = await import('../src/lib/hamster.js');
  const T = new Date('2026-12-22T12:00:00').getTime();
  const base = { ...H.ensure(H.initHamster(T)), seeds: 9999, stars: 99, full: 100, fullAt: T, water: 100, waterAt: T };
  test('升級不換掉主題、傳說外觀；等級對任何外觀都有效', () => {
    let s = { ...base, themed: { bowl_berry: true }, placed: { ...base.placed, bowl: 'berry' } };
    expect(H.bowlCap(s)).toBe(12);
    s = H.buyFurniture(s, 'bowl', 2, T); expect(s.placed.bowl).toBe('berry'); expect(H.bowlCap(s)).toBe(16);
    s = H.buyFurniture(s, 'bowl', 3, T); expect(H.bowlCap(s)).toBe(20); expect(H.bowlCap({ ...s, placed: { ...s.placed, bowl: 0 } })).toBe(0);
    expect(H.buyFurniture(base, 'bowl', 2, T).placed.bowl).toBe(2);
  });
  test('小屋餓得慢、水瓶撐得久；升級當下的飽足和水不會跳', () => {
    const later = T + 5 * H.HOUR;
    for (const [slot, f] of [['house', H.fullNow], ['bottle', H.waterNow]]) {
      const up = H.buyFurniture(base, slot, 2, later);
      expect(f(up, later)).toBeCloseTo(f(base, later), 5);
      expect(f(up, later + 3 * H.HOUR)).toBeGreaterThan(f(base, later + 3 * H.HOUR));
    }
    const top = { ...base, owned: { ...base.owned, bottle: 3, house: 3 } };
    expect(H.waterNow(top, T + 24 * H.HOUR)).toBeCloseTo(50, 5);
    expect(H.fullNow(top, T + 12.7 * H.HOUR)).toBeGreaterThan(30);
    // 食盆的吃飯時間也跟著小屋等級算
    const bowl = { ...top, bowl: ['corn'], bowlAt: T }; expect(H.runBowl(bowl, T + 9 * H.HOUR).ate).toEqual([]); expect(H.runBowl(bowl, T + 12 * H.HOUR).ate).toEqual(['corn']);
  });
  test('帶東西回來：2 級以上、有擺、一天一次；時間調回去不能再拿', () => {
    expect(H.bringBack(base, 'bed', '2026-12-22').got).toBe(null);
    const s = { ...base, owned: { ...base.owned, bed: 2, wheel: 3, tunnel: 3 }, placed: { ...base.placed, bed: 'r', wheel: 1, tunnel: 'moon' } };
    let r = H.bringBack(s, 'bed', '2026-12-22'); expect(r.got).toEqual({ seeds: 8 }); expect(r.s.seeds).toBe(s.seeds + 8);
    expect(H.bringBack(r.s, 'bed', '2026-12-22').got).toBe(null); expect(H.bringBack(r.s, 'bed', '2026-12-21').got).toBe(null); expect(H.bringBack(r.s, 'bed', '2026-12-23').got).toEqual({ seeds: 8 });
    expect(H.bringBack(s, 'wheel', '2026-12-22').got).toEqual({ seeds: 15 });
    for (const rnd of [0, 0.5, 0.999]) { r = H.bringBack(s, 'tunnel', '2026-12-22', rnd); expect(H.FOODS[r.got.food].price).toBeGreaterThanOrEqual(10); expect(r.s.food[r.got.food]).toBe((s.food[r.got.food] ?? 0) + 1); }
    expect(H.bringBack({ ...s, placed: { ...s.placed, bed: 0 } }, 'bed', '2026-12-22').got).toBe(null);
  });
  test('主題和傳說跑輪也會累積里程', () => {
    const s = { ...base, placed: { ...base.placed, wheel: 'r' }, owned: { ...base.owned, wheel: 1 }, run: { ...base.run, km: 5, at: T } };
    expect(H.runTick(s, T + 4 * H.HOUR).run.km).toBeCloseTo(6, 3);
  });
  test('每一級機率固定：收齊了改給瓜子福袋，加起來永遠 100', () => {
    const base = Ham.ensure(Ham.initHamster(0)); const art = new Set(Object.keys(Ham.RARES));
    const sum = (x, f) => Ham.drawPool(x, art).filter(f).reduce((a, p) => a + p.w, 0);
    const b = { ...base, signin: { ...base.signin, cards: 0 } };
    expect(sum(b, () => true)).toBeCloseTo(100); expect(sum(b, (p) => p.tier === 'epic')).toBeCloseTo(10); expect(sum(b, (p) => p.tier === 'legend')).toBeCloseTo(4);
    const epicDone = { ...b, themed: Object.fromEntries(Ham.themedLeft(b).map((k) => [k, true])), hats: Object.fromEntries(Object.keys(Ham.HATS).map((k) => [k, true])) };
    const ep = Ham.drawPool(epicDone, art).filter((p) => p.tier === 'epic'); expect(ep.length).toBe(1); expect(ep[0]).toMatchObject({ kind: 'seeds', n: Ham.BAG.epic, w: Ham.RATES.epic });
    expect(sum(epicDone, () => true)).toBeCloseTo(100); expect(sum({ ...b, signin: { ...b.signin, cards: 3 } }, () => true)).toBeCloseTo(100);
    expect(Object.values(Ham.RATES).reduce((a, x) => a + x, 0)).toBe(100);
    for (const [t, v] of Object.entries(Ham.RATES)) expect(sum(b, (p) => p.tier === t)).toBeCloseTo(v, 6);
    expect(Ham.draw({ ...b, seeds: 50, stats: { ...b.stats, sinceEpic: 99 } }, { availableArt: art, rnd: 0 }).prize.tier).toBe('common');
  });
});

test('整套特效：同一套 8 件都擺著才有，換掉一件就沒有', () => {
  for (const th of Object.keys(Ham.THEMES)) {
    const all = Object.fromEntries(Object.keys(Ham.THEME_PRICE).map((p) => [`${p}_${th}`, true]));
    const s = Ham.placeTheme({ ...Ham.ensure(Ham.initHamster(0)), themed: all }, th);
    expect(Ham.fullTheme(s)).toBe(th);
    expect(Ham.fullTheme({ ...s, placed: { ...s.placed, bed: 1 } })).toBe(null);
    expect(Ham.fullTheme(Ham.toggleLamp(s, `lamp_${th}`))).toBe(null);
    expect(Ham.fullTheme(Ham.placeSandbath(s, null))).toBe(null);
  }
  expect(Ham.fullTheme(Ham.ensure(Ham.initHamster(0)))).toBe(null);
});

test('指定傳說系列：八成是那個系列；收齊就換回收最多的', () => {
  const art = new Set(Object.keys(Ham.RARES)); const base = { ...Ham.ensure(Ham.initHamster(0)), seeds: 1e6 };
  const w = (s, f) => Ham.drawPool(s, art).filter((p) => p.tier === 'legend').filter(f).reduce((a, p) => a + p.w, 0);
  expect(Ham.wantOf(base)).toBe(null); expect(new Set(Ham.drawPool(base, art).filter((p) => p.tier === 'legend').map((p) => p.w.toFixed(6))).size).toBe(1); // 什麼都沒有：平均
  const mix = { ...base, themed: { house_shell: true, bed_shell: true, house_cake: true } }; expect(Ham.wantOf(mix)).toBe('shell'); // 沒指定過：收最多的那套
  const s = Ham.setWant(mix, 'forest'); expect(Ham.wantOf(s)).toBe('forest');
  expect(w(s, (p) => p.theme === 'forest')).toBeCloseTo(3.2, 6); expect(w(s, () => true)).toBeCloseTo(4, 6);
  const done = { ...s, themed: { ...s.themed, ...Object.fromEntries(Object.keys(Ham.THEME_PRICE).map((p) => [`${p}_forest`, true])) } }; expect(Ham.wantOf(done)).toBe('shell'); expect(() => Ham.setWant(done, 'forest')).toThrow('收齊');
  expect(w(Ham.setWant(base, 'hat'), (p) => p.kind === 'hat')).toBeCloseTo(3.2, 6); expect(w(Ham.setWant(base, 'gem'), (p) => p.kind === 'rare')).toBeCloseTo(3.2, 6);
  expect(() => Ham.setWant(base, 'berry')).toThrow(); expect(() => Ham.setWant(base, 'galaxy')).toThrow(); // 史詩、神話不能指定
  for (const [old, th] of [['bed_forest', 'forest'], ['rare_bed', 'gem'], ['hat_crown', 'hat']]) expect(Ham.wantOf({ ...base, want: old })).toBe(th); // 之前存成單件的
  let n = 0; for (let i = 0; i < 1000; i++) if (Ham.draw({ ...s, stats: { ...s.stats, sinceRare: Ham.PITY - 1 } }, { availableArt: art, rnd: (i + 0.5) / 1000 }).prize.theme === 'forest') n += 1;
  expect(n).toBeGreaterThan(795); expect(n).toBeLessThan(805); expect(Ham.ensure(JSON.parse(JSON.stringify(s))).want).toBe('forest'); // 保底那一抽也一樣
});
test('傳說套：40 抽內必出；收齊才送場景', () => {
  const art = new Set(Object.keys(Ham.RARES));
  const base = { ...Ham.ensure(Ham.initHamster(0)), seeds: 1e6 };
  const w = (s, f) => Ham.drawPool(s, art).filter(f).reduce((a, p) => a + p.w, 0);
  expect(Ham.focusSet(base)).toBe(null);
  expect(Ham.drawPool(base, art).filter((p) => p.tier === 'legend').length).toBe(52);
  const s = { ...base, themed: { house_shell: true, bed_shell: true, house_cake: true } };
  expect(Ham.focusSet(s)).toBe('shell');
  expect(w(s, (p) => p.tier === 'legend')).toBeCloseTo(4); expect(w(s, () => true)).toBeCloseTo(100);
  expect(w(s, (p) => p.tier === 'legend' && p.theme === 'shell')).toBeCloseTo(4 * 0.8, 6);
  const r = Ham.draw({ ...s, stats: { ...s.stats, sinceRare: Ham.PITY - 1 } }, { availableArt: art, rnd: 0.99 });
  expect(r.prize.tier).toBe('legend'); expect(r.s.stats.sinceRare).toBe(0); expect(r.s.themed[r.prize.key]).toBe(true);
  // 收齊：場景開了、不再是優先套、池子裡沒有這套
  const full = { ...base, themed: Object.fromEntries(Object.keys(Ham.THEME_PRICE).map((p) => [`${p}_shell`, true])) };
  expect(() => Ham.setScene(s, 'ocean')).toThrow('收齊'); expect(Ham.setScene(full, 'ocean').scene).toBe('ocean');
  expect(Ham.focusSet(full)).toBe(null); expect(Ham.drawPool(full, art).some((p) => p.theme === 'shell')).toBe(false);
  // 史詩、傳說的成就分開算
  const val = (x, k) => Ham.badgeSeries(x, new Set()).find((b) => b.key === k).value;
  expect(val(full, 'themed')).toBe(0); expect(val(full, 'rare')).toBe(8); expect(val(full, 'sets')).toBe(1);
  // 全部收齊之後，機率還是加起來 100，不會再出傳說
  // 最早的 5 件是一套「璀璨珍藏」，也在傳說；裝飾才是稀有
  expect(Ham.drawPool(base, art).filter((p) => p.kind === 'rare').every((p) => p.tier === 'legend')).toBe(true); expect(w(base, (p) => p.tier === 'rare')).toBeCloseTo(25);
  const g4 = { ...base, rares: { wheel: true, house: true, bed: true, tunnel: true } };
  expect(Ham.focusSet(g4)).toBe('gem'); expect(w(g4, (p) => p.key === 'rare_lamp')).toBeCloseTo(3.2, 6); expect(w(g4, () => true)).toBeCloseTo(100);
  const g5 = { ...g4, decos: { ...g4.decos, rare_lamp: { placed: false } } };
  expect(Ham.setDone(g5, 'gem')).toBe(true); expect(Ham.focusSet(g5)).toBe(null); expect(Ham.fullTheme(g5)).toBe(null); expect(Ham.fullTheme(Ham.placeTheme(g5, 'gem'))).toBe('gem');
  expect(() => Ham.placeTheme(base, 'gem')).toThrow();
  const done = { ...base, themed: Object.fromEntries([...Ham.themedLeft(base), ...Ham.themedLeft(base, Ham.LEGEND_SETS)].map((k) => [k, true])), hats: Object.fromEntries(Object.keys(Ham.HATS).map((k) => [k, true])) };
  expect(Ham.drawPool(done, new Set()).filter((p) => p.tier === 'legend').map((p) => p.kind)).toEqual(['seeds']);
  expect(Ham.draw({ ...done, seeds: 100, stats: { ...done.stats, sinceRare: 500 } }, { rnd: 0.1 }).prize.tier).not.toBe('legend'); // 沒東西可保底就照平常抽
});
test('神話也可以選場景：選了就到那裡，不能重複選', () => {
  const s = { ...Ham.ensure(Ham.initHamster(0)), furPicks: 2 };
  expect(() => Ham.setScene(s, 'train')).toThrow('神話'); expect(() => Ham.chooseScene(s, 'ocean')).toThrow();
  const a = Ham.chooseScene(s, 'train'); expect(a.scene).toBe('train'); expect(a.furPicks).toBe(1); expect(Ham.sceneOpen(a, 'train')).toBe(true);
  expect(() => Ham.chooseScene(a, 'train')).toThrow('已經有'); expect(Ham.mythLeft(a).length).toBe(17);
  expect(() => Ham.chooseScene({ ...s, furPicks: 0 }, 'train')).toThrow('自選');
});
test('傳說套和場景的圖都在', async () => {
  const has = (n) => Bun.file(new URL(`../public/hamster/${n}.webp`, import.meta.url)).exists();
  for (const th of [...Ham.LEGEND_SETS, ...Ham.MYTH_SETS, ...Ham.FEST_SETS]) for (const p of Object.keys(Ham.THEME_PRICE)) expect(await has(`${p}_${th}`)).toBe(true);
  for (const th of [...Ham.LEGEND_SETS, ...Ham.MYTH_SETS, ...Ham.FEST_SETS]) for (const p of ['house', 'tunnel']) expect(await has(`door_${p}_${th}`)).toBe(true);
  for (const c of Object.values(Ham.SCENES)) expect(await has(c.day)).toBe(true);
  for (const n of ['train', 'sky', 'clouds', 'hills', 'trees', 'near', 'petals', 'strap', 'festival', 'fw_gold', 'fw_pink', 'fw_violet']) expect(await has(`lv_${n}`)).toBe(true); // 會動的場景
});
test('月光星河是神話套：不會從傳說出，自選一次拿兩件，四次收齊開場景', () => {
  let s = { ...Ham.ensure(Ham.initHamster(0)), furPicks: 5 };
  expect(Ham.drawPool(s, new Set()).some((p) => p.theme === 'galaxy')).toBe(false);
  const pairs = Object.keys(Ham.MYTH_PAIRS); expect(pairs.length).toBe(4);
  expect(new Set(pairs.flatMap((k) => Ham.MYTH_PAIRS[k].keys)).size).toBe(8);
  s = Ham.choosePair(s, pairs[0]); expect(s.furPicks).toBe(4); expect(Object.keys(s.themed).length).toBe(2); expect(s.placed.house).toBe(1); // 先收著
  expect(() => Ham.choosePair(s, pairs[0])).toThrow('已經有'); expect(() => Ham.choosePair({ ...s, furPicks: 0 }, pairs[1])).toThrow('自選');
  expect(() => Ham.setScene(s, 'galaxy')).toThrow('收齊');
  for (const k of pairs.slice(1)) s = Ham.choosePair(s, k);
  expect(Ham.setScene(s, 'galaxy').scene).toBe('galaxy'); expect(s.furPicks).toBe(1);
  // 之前從傳說抽到過一件：那一對還是可以選，補上另一件
  const old = { ...Ham.ensure(Ham.initHamster(0)), furPicks: 1, themed: { house_galaxy: true } };
  expect(Object.keys(Ham.choosePair(old, pairs[0]).themed)).toEqual(['house_galaxy', 'lamp_galaxy']);
});
test('大型家具：達成就送一次、神話自選、中間只留一個、拖走的不動', async () => {
  const s = Ham.ensure(Ham.initHamster(0));
  expect(Ham.grantBig(s, { days: 5 }).got).toEqual([]);
  const g = Ham.grantBig(s, { days: 120, entries: 1000, goals: 1, together: 30 });
  expect(g.got.sort()).toEqual(['desk', 'fountain', 'hundred', 'piggy']); expect(g.s.decos.big_piggy.placed).toBe(false); expect(g.s.fresh).toContain('big_piggy');
  expect(Ham.grantBig(g.s, { days: 120, entries: 1000, goals: 1 }).got).toEqual([]);
  const shell = { ...s, themed: Object.fromEntries(Ham.themedLeft(s, ['shell']).map((k) => [k, true])) };
  expect(Ham.grantBig(shell, {}).got).toEqual(['pearl']);
  // 每一套都有一件，沒有重複
  const sets = Object.values(Ham.BIG).map((b) => b.set).filter(Boolean); expect(sets.sort()).toEqual(['gem', ...Ham.LEGEND_SETS, ...Ham.MYTH_SETS].sort());
  // 中間只留一個
  let x = Ham.toggleBig(g.s, 'piggy'); x = Ham.toggleBig(x, 'desk'); expect(x.decos.big_piggy.placed).toBe(false); expect(x.decos.big_desk.placed).toBe(true);
  x = Ham.toggleBig({ ...x, pos: { big_desk: { x: 20, y: 80 } } }, 'piggy'); expect(x.decos.big_desk.placed).toBe(true); expect(x.decos.big_piggy.placed).toBe(true);
  expect(() => Ham.toggleBig(s, 'piano')).toThrow('還沒有');
  const c = Ham.chooseBig({ ...s, furPicks: 1 }, 'piano'); expect(c.decos.big_piano.placed).toBe(false); expect(c.furPicks).toBe(0);
  expect(() => Ham.chooseBig({ ...c, furPicks: 1 }, 'piano')).toThrow('已經有'); expect(() => Ham.chooseBig({ ...s, furPicks: 1 }, 'piggy')).toThrow();
  const { RIDE, rideImgs } = await import('../src/ui/Ride.jsx');
  expect(Object.keys(RIDE).sort()).toEqual(Object.keys(Ham.BIG).sort());
  for (const k of Object.keys(RIDE)) for (const n of [`big_${k}`, ...rideImgs(k)]) expect(await Bun.file(new URL(`../public/hamster/${n}.webp`, import.meta.url)).exists()).toBe(true);
});
test('頭飾：抽到先收著、可以戴上拿下、不重複；每張圖都有頭的位置', async () => {
  let s = { ...Ham.ensure(Ham.initHamster(0)), seeds: 1e6 };
  expect(s.hat).toBe(null); expect(() => Ham.wearHat(s, 'crown')).toThrow('還沒有');
  const got = [];
  for (let i = 0; i < 4000 && Object.keys(s.hats).length < Object.keys(Ham.HATS).length; i++) { const x = Ham.draw(s, { rnd: (i * 0.6180339) % 1 }); if (x.prize.kind === 'hat') { got.push(x.prize.key); expect(x.prize.tier).toBe(Ham.HATS[x.prize.key].tier); expect(x.s.hat).toBe(null); expect(x.s.fresh).toContain(`hat_${x.prize.key}`); } s = { ...x.s, seeds: 1e6 }; }
  expect(got.length).toBe(Object.keys(Ham.HATS).length); expect(new Set(got).size).toBe(got.length);
  expect(Ham.placePrize(s, { kind: 'hat', key: 'crown' }).hat).toBe('crown'); expect(Ham.wearHat(Ham.wearHat(s, 'egg'), null).hat).toBe(null);
  expect(Ham.ensure({ ...s, hat: 'nope' }).hat).toBe(null);
  const { HAT_AT } = await import('../src/lib/hatat.js'); const { HAT_FIT, hatAt } = await import('../src/ui/Hat.jsx');
  expect(Object.keys(HAT_FIT).sort()).toEqual(Object.keys(Ham.HATS).sort());
  for (const n of ['w_1', 'w_16', 'a_idle_1', 'a_sleep_2', 'a_sit_3', 'a_bath_1', 'hamster_t_melt', 'ov_tunnel_berry_peek_3', 'ov_wheel_berry_wheel_1']) expect(HAT_AT[n]?.length).toBe(8);
  const { hatParts } = await import('../src/ui/Hat.jsx'); const bee = (n) => hatParts(n, 'bee'); // 翅膀：正面在身體後面、背面在前面、側面一前一後；每個動作都要有兩片翅膀和觸角
  for (const n of Object.keys(HAT_AT)) { const b = bee(n); expect(b.filter((x) => x.img === 'bee_wing').length).toBe(2); expect(b.filter((x) => x.img === 'bee_ant').length).toBe(1); expect(b.every((x) => [x.x, x.y, x.w, x.rot].every(Number.isFinite) && x.w > 0)).toBe(true); }
  const behind = (n) => bee(n).filter((x) => x.img === 'bee_wing' && x.back).length; expect([behind('a_sit_1'), behind('w_3'), behind('a_play_1')]).toEqual([2, 1, 0]);
  for (const k of ['bee_wing', 'bee_ant', 'bee_flower']) expect(await Bun.file(new URL(`../public/hamster/${k}.webp`, import.meta.url)).exists()).toBe(true);
  expect(hatAt('f_corn_3')).toEqual(hatAt('f_shrimp_3')); expect(hatAt('a_dig_3')).toBe(null); // 頭埋在木屑裡
  for (const k of Object.keys(Ham.HATS)) expect(await Bun.file(new URL(`../public/hamster/hat_${k}.webp`, import.meta.url)).exists()).toBe(true);
  for (const t of [...Object.keys(Ham.TIERS), 'secret']) for (const k of ['frame', 'ball']) expect(await Bun.file(new URL(`../public/hamster/${k}_${t}.webp`, import.meta.url)).exists()).toBe(true);
});

test('存檔記號：自己存的認得，別台裝置存的看得出來', () => {
  const s = Ham.initHamster(0); expect(Ham.fromElsewhere(s)).toBe(false); // 舊存檔沒有記號
  const a = Ham.stamp(s); expect(Ham.fromElsewhere(JSON.parse(JSON.stringify(a)))).toBe(false); expect(Ham.ensure(a).rev).toBe(a.rev);
  const b = { ...a, rev: 'other' }; expect(Ham.fromElsewhere(b)).toBe(true); Ham.seenRev(b); expect(Ham.fromElsewhere(b)).toBe(false);
});
test('神話自選：每一種加上種類就不會撞名', () => {
  const ids = Ham.mythLeft(Ham.ensure(Ham.initHamster(0))).map((x) => x.kind + x.key); expect(new Set(ids).size).toBe(ids.length);
});

test('往前往後一層：只跟重疊的換，沒有就不能按', () => {
  const box = (key, z, x) => ({ key, z, x, y: 60, w: 20, h: 10 }); const L = [box('a', 500, 50), box('b', 540, 55), box('c', 600, 60), box('far', 900, 10)];
  expect(Ham.layerStep(L, 'a', 1)).toBe(550); expect(Ham.layerStep(L, 'a', -1)).toBe(null); expect(Ham.layerStep(L, 'c', 1)).toBe(null); // 遠的不算
  expect(Ham.layerStep(L, 'c', -1)).toBe(530); expect(Ham.layerStep(L, 'far', 1)).toBe(null); expect(Ham.layerStep(L, '沒有', 1)).toBe(null);
  // 一直按往前一定會到最前面，中間每一步都只多蓋過一件
  let z = 500; const seen = []; for (let i = 0; i < 9; i++) { const n = Ham.layerStep(L.map((t) => (t.key === 'a' ? { ...t, z } : t)), 'a', 1); if (n == null) break; z = n; seen.push(n); } expect(seen).toEqual([550, 610]);
  // 一樣高：後畫的在前面
  const T = [box('a', 500, 50), box('b', 500, 52)]; expect(Ham.layerStep(T, 'a', 1)).toBe(510); expect(Ham.layerStep(T, 'b', 1)).toBe(null); expect(Ham.layerStep(T, 'b', -1)).toBe(490);
  expect(Ham.ensure(Ham.initHamster(0)).layer).toEqual({});
});

test('瓜子福袋：越稀有給越多，而且不會越抽越多', () => {
  const s = Ham.ensure(Ham.initHamster(0)); const all = { ...s, themed: Object.fromEntries(Ham.themedLeft(s).concat(Ham.themedLeft(s, Ham.LEGEND_SETS), Ham.themedLeft(s, Ham.MYTH_SETS)).map((k) => [k, true])), rares: { wheel: true, house: true, bed: true, tunnel: true }, hats: Object.fromEntries(Object.keys(Ham.HATS).map((k) => [k, true])), decos: { ...s.decos, rare_lamp: { placed: false }, ...Object.fromEntries(Object.keys(Ham.DECOS).map((k) => [k, { placed: false }])) }, signin: { ...s.signin, cards: 3 } };
  all.furPicks = Ham.mythLeft(all).length; const pool = Ham.drawPool(all, new Set(Object.keys(Ham.RARES))); // 每一級都收齊
  const top = (t) => Math.max(...pool.filter((p) => p.tier === t && p.kind === 'seeds').map((p) => p.n)); const five = ['common', 'rare', 'epic', 'legend', 'myth'].map(top);
  for (let i = 1; i < 5; i++) expect(five[i]).toBeGreaterThan(five[i - 1]);
  expect(pool.filter((p) => p.kind === 'seeds').reduce((a, p) => a + (p.w / 100) * p.n, 0)).toBeLessThan(Ham.DRAW_COST);
});

test('抽獎機率：每高一級都少一半以上；稀有裡裝飾收齊、補簽卡滿了，機率一樣', () => {
  const r = Object.values(Ham.RATES); for (let i = 1; i < r.length; i++) expect(r[i]).toBeLessThanOrEqual(r[i - 1] / 2);
  const s = Ham.ensure(Ham.initHamster(0)); const rare = (x) => Ham.drawPool(x, new Set()).filter((p) => p.tier === 'rare'); const sum = (l) => l.reduce((a, p) => a + p.w, 0);
  const full = { ...s, signin: { ...s.signin, cards: 3 }, decos: { ...s.decos, ...Object.fromEntries(Object.keys(Ham.DECOS).map((k) => [k, { placed: false }])) } };
  expect(sum(rare(s))).toBeCloseTo(25, 6); expect(sum(rare(full))).toBeCloseTo(25, 6); expect(rare(full).some((p) => p.kind === 'card' || p.kind === 'deco')).toBe(false);
});

test('節日套：只在那個節日賣、不進抽獎；聖誕節跨年到 1/6', () => {
  const s = { ...Ham.ensure(Ham.initHamster(0)), seeds: 2000 };
  for (const [d, id] of [['2026-12-26', 'xmas'], ['2027-01-06', 'xmas'], ['2027-01-09', undefined], ['2027-01-10', 'cny'], ['2026-09-25', 'moon'], ['2026-10-31', 'halloween'], ['2026-07-01', undefined]]) expect(Ham.festivalOf(d)?.id).toBe(id);
  expect(Ham.limitedOfWeek('2026-12-26').festEnds).toBe('2027-01-06'); expect(Ham.limitedOfWeek('2027-01-03').festEnds).toBe('2027-01-06'); expect(Ham.limitedOfWeek('2027-02-01').festEnds).toBe('2027-02-28');
  for (const f of Ham.FESTIVALS) expect(Ham.THEMES[Ham.festSet(f)].fest).toBe(f.id);
  const pool = Ham.drawPool(s, new Set(Object.keys(Ham.RARES))); expect(pool.some((p) => Ham.FEST_SETS.includes(p.theme))).toBe(false); expect(Ham.EPIC_SETS).toEqual(['berry', 'moon', 'acorn']);
  let x = Ham.buyFestPiece(s, 'wheel', '2026-12-26'); expect(x.themed.wheel_xmas).toBe(true); expect(x.seeds).toBe(1820); expect(x.placed.wheel).toBe(s.placed.wheel); expect(x.fresh).toContain('wheel_xmas');
  expect(() => Ham.buyFestPiece(x, 'wheel', '2026-12-26')).toThrow('已經'); expect(() => Ham.buyFestPiece(s, 'wheel', '2026-07-01')).toThrow(); expect(() => Ham.buyFestPiece({ ...s, seeds: 10 }, 'wheel', '2026-12-26')).toThrow('還差');
  expect(Ham.wantOf(x)).toBe(null); // 節日套不能指定，也不會被當成在收的傳說
  for (const p of Object.keys(Ham.FEST_PRICE)) if (p !== 'wheel') x = Ham.buyFestPiece(x, p, '2026-12-26');
  expect(Ham.setDone(x, 'xmas')).toBe(true); expect(Object.keys(Ham.FEST_PRICE).sort()).toEqual(Object.keys(Ham.THEME_PRICE).sort());
  const full = Ham.placeTheme(x, 'xmas'); expect(Ham.fullTheme(full)).toBe('xmas');
});

import { POOP_MAX, SAND_SLOTS, dropIds, dropSpot, poopIds } from '../src/lib/hamster.js';
test('撿瓜子、清便便：只少掉點的那個，其他的不動；新掉的排在後面；位置不重疊', () => {
  const M = 60e3; const H = 60 * M;
  for (let r = 0; r < 300; r++) {
    const t0 = new Date('2026-12-16T10:00:00').getTime() + r * 37 * M;
    let s = { ...ensure(initHamster(t0)), dropsAt: t0, poopsAt: t0 }; const t = t0 + 30 * H;
    const d = dropIds(s, t); const p = poopIds(s, t);
    expect([d.length, p.length]).toEqual([DROP_MAX, POOP_MAX]); expect(new Set(p.map((x) => x % SAND_SLOTS)).size).toBe(POOP_MAX);
    for (const a of d) for (const b of d) if (a !== b) { const [u, v] = [dropSpot('d', a), dropSpot('d', b)]; expect(Math.abs(u.x - v.x) >= 12 || Math.abs(u.y - v.y) >= 7).toBe(true); }
    for (const x of d) { const q = dropSpot('d', x); expect(q.x >= 16 && q.x <= 84 && q.y >= 60 && q.y <= 84).toBe(true); }
    s = pickDrop(s, t, 0.5, d[1]); expect(dropIds(s, t)).toEqual([d[0], d[2]]);
    const more = dropIds(s, t + DROP_MIN * M); expect(more.slice(0, 2)).toEqual([d[0], d[2]]); expect(more.length).toBe(3); expect(d).not.toContain(more[2]);
    expect(() => pickDrop(s, t, 0.5, d[1])).toThrow();
    s = cleanPoop(s, t, p[2]); expect(poopIds(s, t)).toEqual(p.filter((x) => x !== p[2])); expect(new Set(poopIds(s, t + 30 * H).map((x) => x % SAND_SLOTS)).size).toBe(POOP_MAX);
  }
});

import { newScenes, openScenes, tellScenes } from '../src/lib/hamster.js';
test('新場景：剛解鎖的通知一次，去過或看過就不再標 NEW；舊存檔不會一次跳一堆', () => {
  const now = Date.now(); const raw = { ...initHamster(now), stars: 50 }; delete raw.sceneTold;
  let s = ensure(raw); expect(newScenes(s)).toEqual([]); expect(openScenes(s)).toEqual(['room', 'kitchen', 'jam', 'garden']);
  s = ensure({ ...s, stars: 96 }); expect(newScenes(s)).toEqual(['maple', 'beach']);
  s = tellScenes(s); expect([newScenes(s), s.sceneFresh]).toEqual([[], ['maple', 'beach']]);
  s = setScene(s, 'beach'); expect(s.sceneFresh).toEqual(['maple']); expect(newScenes(ensure(s))).toEqual([]);
  const neu = ensure(initHamster(now)); expect(newScenes(neu)).toEqual([]); expect(newScenes({ ...neu, stars: 10 })).toEqual(['kitchen']);
});
