// 刷卡通知猜分類。通知只有店名（國泰常常連店名都沒有，只寫「餐飲」「超市/量販」）、金額、時間，不知道買了什麼。
//  吃的店（含超商、超市）：看自己這個時間、這個金額通常記什麼；餐別跟時段不合的打折。紀錄還少就直接照時段猜早午晚餐
//  其他店：看在同一個品牌以前記什麼；第一次去的，常見品牌對到名稱相近的分類
import { MEALS } from './guess.js';
import { tms } from './dates.js';

export const shopNorm = (s) => String(s ?? '').normalize('NFKC').toUpperCase().replace(/\s+/g, '');
const EAT = /飲食|食物|食品|餐|飲料|早餐|午餐|晚餐|宵夜|點心|下午茶|零食|咖啡|甜點/;
/** [品牌（店名裡有這些字就是同一家）, 種類] */
const BRANDS = [
  [/統一超商|7-?ELEVEN|7-11|OPEN錢包|OP錢包/, 'eat'], [/全家便利|^全家|FAMILYMART|全盈/, 'eat'], [/萊爾富|HI-?LIFE/, 'eat'], [/OK超商|OKMART|來來超商/, 'eat'],
  [/全聯|PXMART|全支付/, 'eat'], [/家樂福|CARREFOUR/, 'eat'], [/美廉社/, 'eat'], [/好市多|COSTCO/, 'eat'], [/大潤發|愛買/, 'eat'],
  [/麥當勞|MCDONALD/, 'eat'], [/肯德基|KFC/, 'eat'], [/摩斯|MOS/, 'eat'], [/漢堡王|BURGERKING/, 'eat'], [/SUBWAY|賽百味/, 'eat'], [/必勝客|達美樂|PIZZA/, 'eat'], [/丹丹|頂呱呱|拿坡里/, 'eat'],
  [/壽司郎|藏壽司|爭鮮|SUSHI/, 'eat'], [/八方雲集|四海遊龍/, 'eat'], [/鼎泰豐|王品|築間|石二鍋|海底撈|吉野家|SUKIYA|すき家|丸龜/, 'eat'], [/拉亞|麥味登|早安美芝城|弘爺|Q-?BURGER/, 'eat'], [/UBER\*?EATS|UBEREATS|FOODPANDA|富胖達/, 'eat'],
  [/星巴克|STARBUCKS|路易莎|LOUISA|CAMA|85度C|丹堤/, 'drink'], [/50嵐|五十嵐|清心|可不可|迷客夏|麻古|得正|茶湯會|鶴茶樓|大苑子|珍煮丹|春水堂|COCO都可|萬波|龜記|一沐日/, 'drink'],
  [/捷運|METRO/, '捷運|交通'], [/高鐵|THSR/, '高鐵|交通'], [/台灣鐵路|臺灣鐵路|台鐵|臺鐵|國營臺灣鐵路/, '火車|台鐵|交通'], [/客運|公車/, '客運|公車|交通'], [/UBER|計程車|TAXI|LINEGO|YOXI/, '計程車|UBER|交通'], [/YOUBIKE|微笑單車/, 'UBIKE|YOUBIKE|交通'],
  [/中油|台塑|加油站|全國加油/, '加油|油錢|交通'], [/停車|PARKING|車麻吉|USPACE/, '停車|交通'],
  [/NETFLIX/, 'NETFLIX|訂閱|影音'], [/SPOTIFY/, 'SPOTIFY|訂閱|音樂'], [/YOUTUBE/, 'YOUTUBE|訂閱|影音'], [/OPENAI|CHATGPT/, 'GPT|訂閱'], [/ANTHROPIC|CLAUDE/, 'CLAUDE|訂閱'],
  [/蝦皮/, null], [/MOMO/, null], [/PCHOME|網路家庭/, null], [/樂購/, null], [/屈臣氏|WATSONS/, '藥妝|美妝|日用|日常用品'], [/康是美/, '藥妝|美妝|日用|日常用品'], [/寶雅/, '日用|日常用品|美妝'], [/無印|MUJI|大創|DAISO/, '日用|日常用品'], [/UNIQLO|優衣庫|GU\b|ZARA|H&M/, '服飾|衣物|衣服'],
  [/IKEA|宜家|特力屋/, '家具|居家|日用'], [/威秀|秀泰|國賓|影城/, '電影|娛樂'], [/誠品|博客來|金石堂/, '書'],
  [/醫院|診所/, '看醫生|醫療|健康'], [/藥局|大樹|杏一/, '拿藥|藥|醫療|健康'],
];
/** 銀行只給類別、沒給店名的 */
const KINDS = [[/餐飲|餐廳|美食|超商|便利商店|超市|量販|食品/, 'eat'], [/交通|運輸/, '交通'], [/加油/, '加油|油錢|交通'], [/停車/, '停車|交通']];

const brandOf = (m) => BRANDS.findIndex(([re]) => re.test(m));
/** 同一家的判斷：認得的品牌用品牌，不認得的把「○○店／分公司」拿掉。算過的記起來（幾千筆帳每筆都要比） */
const keys = new Map();
export function shopKey(name) {
  if (!name) return null;
  if (!keys.has(name)) { if (keys.size > 20000) keys.clear(); keys.set(name, makeKey(name)); }
  return keys.get(name);
}
function makeKey(name) {
  const m = shopNorm(String(name).split('・')[0]); if (!m) return null; // 「店名・品項」只看店名
  const b = brandOf(m);
if (b >= 0) return `#${b}`;
  const n = m.replace(/股份有限公司?.*$|有限公司.*$/, '') || m;
  // 有分隔的整段拿掉；沒分隔的只拿兩個字的地名，前面至少留三個字，免得不同的店被當成同一家
  return n.replace(/[-－(（][^-－(（)）]{1,8}(門市|分店|店)[)）]?$/, '').replace(/^(.{3,})..(門市|分店|店)$/, '$1') || n;
}

const hourOf = (ms) => { const d = new Date(ms); return d.getHours() + d.getMinutes() / 60; };
const slot = (h) => MEALS.find(([a, b]) => { const x = h < 5 ? h + 24 : h; return x >= a && x < b; })?.[2];
const isMeal = /早餐|午餐|下午茶|晚餐|宵夜/;

/** 回傳猜的分類 id，最可能的在前（最多 3 個）；猜不出來是空的。tree＝分類樹（byId 有 parent_id、children） */
/** hint：從發票品項看出來的種類（'drink'、'eat' 或分類名稱），比店名準 */
export function guessShop({ merchant, bankCategory, amount, at, txns, tree, hint }) {
  const m = shopNorm(merchant); const kind = shopNorm(bankCategory); const key = shopKey(merchant);
  const live = (id) => { const n = tree.byId.get(id); return n && !n.archived && !n.system_key && n.kind === 'expense' ? n : null; };
  const memo = new Map();
  const eats = (id) => { if (!memo.has(id)) { let s = ''; for (let n = tree.byId.get(id); n; n = tree.byId.get(n.parent_id)) s += `|${n.name}`; memo.set(id, EAT.test(s)); } return memo.get(id); };
  const b = m ? brandOf(m) : -1;
  const type = hint ?? (b >= 0 ? BRANDS[b][1] : KINDS.find(([re]) => re.test(m) || re.test(kind))?.[1]);
  const now = tms(at); const known = Number.isFinite(now); const base = known ? now : Date.now();
  const same = []; const food = [];
  for (const t of txns) {
    if (t.type !== 'expense' || t.refund_of || t.parent_id || !live(t.category_id)) continue;
    const age = (base - tms(t.occurred_at)) / 864e5; if (!(age > -1 && age < 400)) continue;
    const mine = !!key && (shopKey(t.note) === key || shopKey(t.counterparty) === key);
    if (mine) same.push([t, age]);
    if (eats(t.category_id) || mine) food.push([t, age, mine]);
  }
  // 沒聽過的店，但以前大多記吃的（巷口小吃店）：也照時間猜
  const eat = type === 'eat' || type === 'drink' || (type === undefined && same.length > 0 && same.filter(([t]) => eats(t.category_id)).length * 2 > same.length);
  let must = null; // 這個時段的那一餐：不一定排第一，但一定列出來
  const score = new Map(); const add = (id, w) => score.set(id, (score.get(id) ?? 0) + w);
  const near = (t) => (Number(amount) > 0 && Number(t.amount) > 0 ? 0.08 + Math.exp(-Math.abs(Math.log((Number(t.amount) * Number(t.fx_rate || 1)) / Number(amount))) * 2.5) : 0.5);
  const h = known ? hourOf(now) : 0; const timed = known && h !== 0; const sl = timed ? slot(h) : null;
  if (eat) {
    let sum = 0;
    for (const [t, age, mine] of food) {
      const th = hourOf(tms(t.occurred_at)); let w = Math.exp(-Math.max(0, age) / 30) * near(t) * (mine ? 1.5 : 1);
      // 這陣子固定買的：同一家、金額一樣（例如每天一杯 25 元的紅茶）
      if (mine && age < 30 && Math.abs(Number(t.amount) - Number(amount)) < 0.5) w *= 8;
      if (timed) { const g = Math.min(Math.abs(th - h), 24 - Math.abs(th - h)); w *= th === 0 ? 0.12 : Math.exp(-(g * g) / 2.4); }
      const n = tree.byId.get(t.category_id).name; if (type === 'drink' && /飲料|咖啡|手搖/.test(n)) w *= 4;
      if (sl && isMeal.test(n) && !sl.test(n)) w *= 0.7;
      sum += w; if (w > 1e-6) add(t.category_id, w);
    }
    const find = (re) => re && [...tree.byId.values()].find((n) => live(n.id) && !n.children?.length && eats(n.id) && re.test(n.name) && !/健康/.test(n.name));
    const meal = (type === 'drink' && find(/飲料|咖啡|手搖/)) || find(sl);
    // 紀錄不夠看：照時段（飲料店就是飲料）
    if (sum < 0.5) {
      const n = meal || find(/^(飲食|餐飲|食物|吃的?)$/) || [...tree.byId.values()].find((x) => live(x.id) && !x.parent_id && eats(x.id));
      if (n) add(n.id, 0.6);
    }
    must = meal?.id;
  } else {
    for (const [t, age] of same) add(t.category_id, Math.exp(-Math.max(0, age) / 90) * (0.3 + near(t)));
    if (!score.size && type) for (const w of type.split('|')) { const n = [...tree.byId.values()].find((x) => live(x.id) && shopNorm(x.name).includes(w)); if (n) { add(n.id, 1); break; } }
  }
  const list = [...score].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([id]) => id);
  return must && !list.includes(must) ? [...list.slice(0, 2), must] : list;
}
