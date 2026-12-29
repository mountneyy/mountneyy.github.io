// 刷卡通知猜分類。資料都是假的
import { describe, expect, test } from 'bun:test';
import { guessShop, shopKey } from '../src/lib/shopGuess.js';

const C = [['F', '飲食'], ['b', '早餐', 'F'], ['l', '午餐', 'F'], ['t', '下午茶', 'F'], ['d', '晚餐', 'F'], ['n', '宵夜', 'F'], ['k', '飲料', 'F'], ['T', '交通'], ['m', '捷運', 'T'], ['g', '加油', 'T'], ['S', '日常用品'], ['r', '紅茶', 'S']];
const byId = new Map(C.map(([id, name, parent_id = null]) => [id, { id, name, parent_id, kind: 'expense', archived: false, children: [] }])); byId.forEach((c) => byId.get(c.parent_id)?.children.push(c));
const at = (h, day = 20) => new Date(2026, 11, day, h, 30).toISOString();
const tx = (category_id, h, amount, note = '', day = 15) => ({ type: 'expense', category_id, amount, fx_rate: 1, note, occurred_at: at(h, day) });
const go = (merchant, h, amount, txns = [], bankCategory) => guessShop({ merchant, bankCategory, amount, at: at(h), txns, tree: { byId } });

describe('吃的店看時間', () => {
  test('還沒有紀錄：照時段猜早午晚餐，超商、銀行只寫「餐飲」也一樣；飲料店是飲料', () => {
    expect([['麥當勞民雄店', 8], ['統一超商', 12], ['餐飲', 15], ['全家便利商店', 19], ['7-ELEVEN', 23], ['全聯', 1]].map(([m, h]) => go(m, h, 120)[0])).toEqual(['b', 'l', 't', 'd', 'n', 'n']);
    expect(go('50嵐中正店', 19, 60)[0]).toBe('k'); expect(go(null, 19, 120, [], '餐飲')[0]).toBe('d');
  });
  test('有紀錄：看自己這個時間、這個金額通常記什麼', () => {
    const past = [10, 12, 14, 16, 18].flatMap((x) => [tx('d', 19, 140, '', x), tx('k', 19, 30, '', x), tx('l', 16, 120, '', x)]);
    expect(go('統一超商', 19, 150, past)[0]).toBe('d'); expect(go('統一超商', 19, 25, past)[0]).toBe('k'); expect(go('餐飲', 16, 120, past)[0]).toBe('l'); // 習慣四點多吃午餐
    expect(go('統一超商', 19, 150, past).length).toBeLessThanOrEqual(3);
  });
  test('這陣子天天買一樣的：同一家同金額優先，就算分類不在飲食底下', () => {
    expect(go('餐飲', 12, 25, [tx('r', 12, 25, '餐飲', 18), tx('r', 14, 25, '餐飲', 19), tx('l', 12, 90, '', 18), tx('l', 12, 100, '', 19)])[0]).toBe('r');
  });
  test('沒聽過的小店，以前記吃的：晚上去就猜晚餐', () => { expect(go('阿明小吃', 19, 90, [tx('l', 12, 90, '阿明小吃'), tx('d', 19, 95), tx('d', 19, 85)])[0]).toBe('d'); });
});
describe('其他店', () => {
  test('不同分店算同一家；第一次去的常見品牌；猜不到就空白', () => {
    expect(shopKey('全聯民雄店')).toBe(shopKey('全聯福利中心-中正店')); expect(shopKey('好好文具民雄店')).toBe(shopKey('好好文具嘉義店')); expect(shopKey('OP錢包統一超商')).toBe(shopKey('7-ELEVEN'));
    expect(go('好好文具民雄店', 15, 50, [tx('S', 10, 80, '好好文具嘉義店')])).toEqual(['S']);
    expect(go('台灣中油-錢包支付', 10, 160)).toEqual(['g']); expect(go('臺北大眾捷運股份有限公司', 19, 30)).toEqual(['m']);
    expect(go('蝦皮購物', 19, 300)).toEqual([]); expect(go('奇怪公司', 12, 100)).toEqual([]); expect(go(null, 12, 100)).toEqual([]);
  });
  test('封存的分類不會猜', () => { byId.get('g').archived = true; expect(go('台灣中油', 10, 160)).toEqual(['T']); byId.get('g').archived = false; });
});
