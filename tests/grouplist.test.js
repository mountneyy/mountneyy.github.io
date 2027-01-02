import { test, expect } from 'bun:test';
import { GROUP_TYPES, groupList, nameDo, oweText, splitOwes, typeOf } from '../src/lib/grouplist.js';
import { catOfTitle } from '../src/lib/splitbook.js';
import { colorsOf, initials } from '../src/ui/Avatar.jsx';

const T = '2027-01-03';
const S = {
  trips: [
    { id: 'a', name: '京都', from: '2026-10-01', to: '2026-10-05', book: 'tokA' },
    { id: 'b', name: '大阪', from: '2027-01-13', to: '2027-01-19', book: 'tokB' },
    { id: 'c', name: '台南', from: '2027-01-02', to: '2027-01-04' },
  ],
  splitBooks: [{ token: 'tokA', name: '京都', me: 'x' }, { token: 'tokB', name: '大阪', me: 'x' }, { token: 'tokC', name: '租屋處', me: 'x', type: 'home' }, { token: 'tokD', name: '舊的', me: null }],
  splitGroups: [{ id: 'g', name: '很舊', members: ['我', '小明'], expenses: [{ id: 'e', amount: 100, payer: '我', shares: { 我: 50, 小明: 50 } }], settles: [] }],
};

test('旅行和它接的那本只列一次；進行中、快出發在前，去過的在最後', () => {
  const g = groupList(S, T);
  expect(g.map((x) => x.name)).toEqual(['台南', '大阪', '租屋處', '舊的', '很舊', '京都']);
  expect(g.map((x) => x.type)).toEqual(['trip', 'trip', 'home', 'other', 'other', 'trip']);
  expect(g[1].to).toEqual(['trips', 'b']); expect(g[2].to).toEqual(['split', 'tokC']); expect(g[3].needMe).toBe(true);
  expect(groupList({}, T)).toEqual([]);
});
test('應收款分成群組和個人：同名的算群組，沒跟別人分的旅行不會搶走同名的朋友', () => {
  const p = (name, balance, o) => ({ name, balance, ...o });
  const { byGroup, persons } = splitOwes([p('大阪', 300), p('阿華', 50), p('台南', 20), p('沒寫名字 · 01/02', 80, { noName: true })], groupList(S, T));
  expect(byGroup.get('b')).toBe(300); expect(byGroup.get('c')).toBeUndefined(); expect(byGroup.get('g')).toBe(50);
  expect(persons.map((x) => x.name)).toEqual(['阿華', '台南', '沒寫名字 · 01/02']);
});
test('類型：不認得的當其他', () => { expect(typeOf('home').label).toBe('室友'); expect(typeOf(undefined).key).toBe('other'); expect(GROUP_TYPES.length).toBe(5); });
test('項目名稱猜圖示，看不出來就不動', () => {
  for (const [t, k] of [['壽喜燒', 'food'], ['晚餐', 'food'], ['地鐵', 'bus'], ['飯店', 'home'], ['來回機票', 'plane'], ['環球影城門票', 'film'], ['全家', 'bag'], ['手搖飲料', 'coffee'], ['UNIQLO', 'shirt'], ['Uber', 'bus']]) expect([t, catOfTitle(t)]).toEqual([t, k]);
  expect(catOfTitle('xyz')).toBeNull(); expect(catOfTitle('')).toBeNull();
});
test('頭像：中文取後兩字、英文取第一個字母；顏色跟順序無關、不撞色', () => {
  expect(initials('王小明')).toBe('小明'); expect(initials('小明', 1)).toBe('明'); expect(initials('yi')).toBe('Y'); expect(initials('')).toBe('？');
  const a = Array.from({ length: 8 }, (_, i) => ({ id: `id-${i}` })); const c = colorsOf(a); const d = colorsOf([...a].reverse());
  expect(new Set(c.values()).size).toBe(8); for (const x of a) expect(c.get(x.id)).toBe(d.get(x.id));
});

test('誰要還誰：說法一致，英文名字留一格', () => {
  expect(oweText(5)).toBe('要還我'); expect(oweText(-5)).toBe('我要還');
  expect(oweText(5, ['小明'])).toBe('小明要還我'); expect(oweText(5, ['Amy'])).toBe('Amy 要還我');
  expect(oweText(-5, ['小明'])).toBe('我要還小明'); expect(oweText(-5, ['Amy'])).toBe('我要還 Amy');
  expect(oweText(5, ['小明', '小華'])).toBe('小明、小華要還我'); expect(oweText(5, ['小明', '小華', '阿德'])).toBe('3 人要還我');
  expect(nameDo('我', '付')).toBe('我付'); expect(nameDo('Amy', '付')).toBe('Amy 付');
});
