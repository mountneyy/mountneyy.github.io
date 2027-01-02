// 分帳頁的清單：旅行、室友、聚會都是「群組」。旅行只是多了日期的群組
//   settings.trips       有日期的（book＝接的那本共用帳，沒有就是自己一個人的）
//   settings.splitBooks  共用的那本帳（type＝群組類型）
//   settings.splitGroups 很早以前只有自己看得到的
import { groupNets, ME } from './groups.js';
import { readTrips, tripState } from './trips.js';

export const GROUP_TYPES = [
  { key: 'trip', label: '旅行', icon: 'plane', eg: '例如：大阪' },
  { key: 'home', label: '室友', icon: 'home', eg: '例如：租屋處' },
  { key: 'couple', label: '情侶', icon: 'heart', eg: '例如：我們' },
  { key: 'party', label: '聚會', icon: 'food', eg: '例如：系烤' },
  { key: 'other', label: '其他', icon: 'people', eg: '群組名稱' },
];
export const typeOf = (key) => GROUP_TYPES.find((t) => t.key === key) ?? GROUP_TYPES[GROUP_TYPES.length - 1];

/** 所有群組：進行中和快出發的旅行 → 平常的群組 → 去過的旅行。to＝點了去哪一頁 */
export function groupList(settings, today) {
  const books = settings?.splitBooks ?? []; const trips = readTrips(settings);
  const used = new Set(trips.map((t) => t.book).filter(Boolean));
  const over = (t) => tripState(t, today).s === 'after';
  const row = (t) => ({ id: t.id, trip: t, token: t.book ?? null, name: t.name, owe: books.find((b) => b.token === t.book)?.name ?? t.name, type: 'trip', to: ['trips', t.id] });
  return [
    ...trips.filter((t) => !over(t)).sort((a, b) => (a.from < b.from ? -1 : 1)).map(row),
    ...books.filter((b) => !used.has(b.token)).map((b) => ({ id: b.token, token: b.token, name: b.name || '群組', owe: b.name, type: b.type ?? 'other', needMe: !b.me, to: ['split', b.token] })),
    ...(settings?.splitGroups ?? []).map((g) => ({ id: g.id, local: g, token: null, name: g.name, owe: g.name, type: 'other', to: ['group', g.id] })),
    ...trips.filter(over).sort((a, b) => (a.from < b.from ? 1 : -1)).map(row),
  ];
}

/** 應收款分成「群組」和「個人」：對象跟群組同名的算那個群組。people＝friendBalances() */
export function splitOwes(people, groups) {
  const names = new Map(); for (const g of groups) if (g.owe && (g.token || g.local) && !names.has(g.owe)) names.set(g.owe, g.id);
  const byGroup = new Map(); const persons = [];
  for (const p of people) { const id = p.noName ? null : names.get(p.name); if (id) byGroup.set(id, p.balance); else persons.push(p); }
  for (const g of groups) if (g.local && !byGroup.has(g.id)) byGroup.set(g.id, groupNets(g.local)[ME] ?? 0);
  return { byGroup, persons };
}

/** 中文跟英文名字中間留一格：「小明要還我」「Amy 要還我」 */
const glue = (a, b) => (/[\w)]$/.test(a) || /^[\w(]/.test(b) ? `${a} ${b}` : `${a}${b}`);
/** 名字接動詞，例如「我付」「Amy 付」 */
export const nameDo = (name, verb) => glue(String(name ?? '').trim(), verb);
/** 誰要還誰，整個 app 同一種說法。v＞0＝別人要還我；names 沒給就只寫方向 */
export function oweText(v, names = []) {
  const ns = names.map((n) => String(n ?? '').trim()).filter(Boolean); const who = ns.length > 2 ? `${ns.length} 人` : ns.join('、');
  if (v > 0) return who ? glue(who, '要還我') : '要還我';
  return who ? glue('我要還', who) : '我要還';
}
