import { test, expect } from 'bun:test';
import { HOUR, buyDeco, buyFood, buyFurniture, claim, feed, fullNow, initHamster, moodOf, pet, place, recordDays, streakOf, tasksOf } from '../src/lib/hamster.js';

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
  expect(t[0].reward).toBe(14); // 10 + (3-1)*2
  const s2 = claim(s, 'daily', days, '2026-12-16');
  expect(s2.seeds).toBe(s.seeds + 14);
  expect(() => claim(s2, 'daily', days, '2026-12-16')).toThrow();
  const s3 = claim(s2, 'streak:3', days, '2026-12-16');
  expect(s3.seeds).toBe(s2.seeds + 20);
  expect(() => claim(s3, 'streak:7', days, '2026-12-16')).toThrow();
});

test('飽足度隨時間下降，餵食會加回來、上限 100', () => {
  const t0 = at('2026-12-16', 8);
  const s = { ...initHamster(t0), full: 50 };
  expect(fullNow(s, t0 + 15 * HOUR)).toBeCloseTo(40);
  expect(fullNow(s, t0 + 1000 * HOUR)).toBe(0);
  const s2 = feed(buyFood(s, 'mealworm'), 'mealworm', t0 + 15 * HOUR);
  expect(s2.full).toBe(75);
  expect(s2.stars).toBe(2);
  expect(() => feed(s2, 'mealworm')).toThrow();
  expect(moodOf({ ...s2, full: 10, fullAt: t0 }, t0)).toBe('sad');
  expect(moodOf(s2, at('2026-12-16', 2))).toBe('sleep');
});

test('家具一級一級買、要星星；摸摸每天最多 5 顆星', () => {
  let s = { ...initHamster(), seeds: 2000 };
  expect(() => buyFurniture(s, 'wheel', 2)).toThrow('前一級');
  s = buyFurniture(s, 'wheel', 1);
  expect(s.placed.wheel).toBe(1);
  expect(() => buyFurniture(s, 'wheel', 2)).toThrow('星');
  for (let i = 0; i < 8; i++) s = pet(s, '2026-12-16');
  expect(s.stars).toBe(5);
  s = pet(s, '2026-12-17');
  expect(s.stars).toBe(6);
  s = { ...s, stars: 10 };
  s = buyFurniture(s, 'wheel', 2);
  s = place(s, 'wheel', 1);
  expect(s.placed.wheel).toBe(1);
  expect(() => place(s, 'bed', 1)).toThrow();
  s = buyDeco(s, 'rug');
  expect(() => buyDeco(s, 'rug')).toThrow();
});
