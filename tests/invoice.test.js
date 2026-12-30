// 匯入電子發票。店名、號碼、金額都是假的
import { describe, expect, test } from 'bun:test';
import { goodsKind, guessInvoice, invoiceNote, itemsText, matchInvoices, noteFor, parseInvoices, remember, shopName } from '../src/lib/invoice.js';
import { shopKey } from '../src/lib/shopGuess.js';

const HEAD = '消費時間,發票號碼,店家名稱,賣方統編,消費品項,單價,個數,小計,總計,備註';
const csv = (...l) => `\uFEFF${[HEAD, ...l].join('\r\n')}\r\n`;
const one = (at, no, total, item = '測試飯糰', shop = '好吃小館有限公司') => `${at},${no},${shop},12345678,${item},${total},1,${total},${total},`;
const C = [['F', '飲食'], ['l', '午餐', 'F'], ['d', '晚餐', 'F'], ['k', '飲料', 'F'], ['T', '交通'], ['g', '加油', 'T'], ['P', '各式繳費'], ['S', '日常用品'], ['y', 'YouTube premium', 'P']];
const byId = new Map(C.map(([id, name, parent_id = null]) => [id, { id, name, parent_id, kind: 'expense', archived: false, children: [] }])); byId.forEach((c) => byId.get(c.parent_id)?.children.push(c));
const tree = { byId }; const tw = (s) => new Date(`${s}+08:00`).toISOString(); let k = 0;
const tx = (at, amount, o = {}) => ({ id: `${String(++k).padStart(8, '0')}-0000-4000-8000-000000000000`, type: 'expense', occurred_at: tw(at), account_id: 'c', amount, fx_rate: 1, category_id: 'l', note: '', source: 'manual', group_id: null, parent_id: null, refund_of: null, ...o });
const match = (lines, txns, o) => matchInvoices(parseInvoices(csv(...lines)), { txns, friendsOweId: 'fo', tree, ...o });
const states = (r) => r.map((x) => (x.loose ? 'loose' : x.state));

describe('讀檔', () => {
  test('一張發票多個品項、折扣、台灣時間', () => {
    const [v] = parseInvoices(csv('2026/03/05 12:31:05,AB12345678,好吃小館有限公司,12345678,紅茶,30,1,30,25,', '2026/03/05 12:31:05,AB12345678,好吃小館有限公司,12345678,折扣,-5,1,-5,,'));
    expect([v.no, v.at, v.total, v.items.length, itemsText(v)]).toEqual(['AB12345678', '2026-03-05T04:31:05.000Z', 25, 2, '紅茶']);
  });
  test('品項、店名有逗號或引號，欄位不會歪掉', () => {
    const v = parseInvoices(csv('2026/03/05 12:00:00,AB12345671,Foo Pte., Ltd,12345678,27"螢幕,黑色,900,1,900,900,', '2026/03/05 12:00:00,AB12345672,"小店, 甲",12345678,"餅,乾",20,2,40,40,', '2026/03/05 12:00:00,AB12345673,小店,12345678,糖,10,1,10,10,'));
    expect(v.map((x) => [x.seller, x.items[0].name, x.total])).toEqual([['Foo Pte., Ltd', '27"螢幕,黑色', 900], ['小店, 甲', '餅,乾', 40], ['小店', '糖', 10]]);
  });
  test('不是這種檔案就講清楚；壞掉的列、0 元的跳過', () => {
    expect(() => parseInvoices('日期,金額\n2026/1/1,5')).toThrow('檔案格式不符');
    expect(parseInvoices(csv('亂寫一通', one('2026/03/05 12:00:00', 'AB12345671', 0), one('2026/13/45 12:00:00', 'AB12345672', 9))).length).toBe(0);
  });
  test('店名用平常叫的；品項去掉折扣和備註列；飲料、日用品分得出來', () => {
    expect(['統一超商股份有限公司某某門市', '好吃小館有限公司', '甲', 'Google Asia Pacific Pte Ltd'].map(shopName)).toEqual(['7-ELEVEN', '好吃小館', '甲', 'Google']);
    const v = parseInvoices(csv(...['===以下為備註===', '套餐內容', '蛋餅', '麵線', '奶茶', '湯'].map((x, i) => `2026/03/05 12:00:00,AB12345678,甲,12345678,${x},${i > 1 ? 10 : 0},1,${i > 1 ? 10 : 0},${i ? '' : 40},`)))[0];
    expect(itemsText(v)).toBe('蛋餅、麵線、奶茶等 4 項');
    const kind = (item) => goodsKind(parseInvoices(csv(one('2026/03/05 12:00:00', 'AB12345678', 40, item)))[0]);
    expect(['冰釀綠茶590ml', '茶葉蛋', '抽取式衛生紙', '綠茶洗髮乳', '九二無鉛汽油'].map(kind)).toEqual(['drink', 'eat', '日用|日常用品', '日用|日常用品', '加油|油錢|交通']);
    expect(shopKey('全家・綠茶')).toBe(shopKey('全家便利商店'));
  });
});

describe('比對', () => {
  test('同一天同金額是同一筆；同金額有好幾筆時時間最近的先配，一筆只配一張', () => {
    const t = [tx('2026-03-05T10:00:00', 25), tx('2026-03-05T18:02:00', 25)];
    const r = match([one('2026/03/05 18:00:00', 'AB12345671', 25), one('2026/03/05 10:03:00', 'AB12345672', 25), one('2026/03/05 21:00:00', 'AB12345673', 25)], t);
    expect(r.map((x) => [x.inv.no.slice(-1), x.state, x.txn?.id])).toEqual([['2', 'done', t[0].id], ['1', 'done', t[1].id], ['3', 'new', undefined]]);
  });
  test('半夜記的、差幾天的：近的算同一筆，隔天以上也當記過（loose）；固定扣款名稱對得上就是同一筆', () => {
    expect(states(match([one('2026/03/05 23:58:00', 'AB12345671', 60)], [tx('2026-03-06T00:10:00', 60)]))).toEqual(['done']);
    expect(states(match([one('2026/03/05 12:00:00', 'AB12345671', 60)], [tx('2026-03-07T12:30:00', 60)]))).toEqual(['loose']);
    expect(states(match([one('2026/03/05 12:00:00', 'AB12345671', 60)], [tx('2026-03-12T12:30:00', 60)]))).toEqual(['new']);
    expect(states(match([one('2026/03/05 12:00:00', 'AB12345671', 199, 'YouTube', 'Google Asia Pacific Pte Ltd')], [tx('2026-03-03T00:00:00', 199, { category_id: 'y' })]))).toEqual(['done']);
  });
  test('分帳加起來才是發票金額；只幫別人付的也算；還款、退款不算', () => {
    const g = { group_id: 'g1' }; const lend = { type: 'transfer', to_account_id: 'fo', to_amount: 200, category_id: null };
    const main = tx('2026-03-05T12:05:00', 100, g);
    const r = match([one('2026/03/05 12:00:00', 'AB12345671', 300), one('2026/03/05 13:00:00', 'AB12345672', 80), one('2026/03/05 14:00:00', 'AB12345673', 70)],
      [tx('2026-03-05T12:05:00', 200, { ...g, ...lend }), main, tx('2026-03-05T13:01:00', 80, lend), tx('2026-03-05T14:00:00', 70, { type: 'transfer', account_id: 'fo', to_account_id: 'b' }), tx('2026-03-05T14:00:00', 70, { refund_of: 'x' })]);
    expect([r[0].state, r[0].txn, r[1].state]).toEqual(['done', main, 'done']); expect([r[2].state, r[2].loose]).toEqual(['done', true]); // 同一天同金額的轉帳：先墊錢再收現金
  });
  test('同一分鐘但只有一部分金額：兩人各付一半，當記過；金額不同又差很久：沒記', () => {
    expect(states(match([one('2026/03/05 18:51:00', 'AB12345671', 2000)], [tx('2026-03-05T18:51:30', 1000)]))).toEqual(['loose']);
    expect(states(match([one('2026/03/05 18:51:00', 'AB12345671', 2000)], [tx('2026-03-05T20:51:30', 1000)]))).toEqual(['new']);
  });
  test('以前匯入過的：改過金額也認得；那筆刪掉了就重新列出來；選過不記的不再問；太舊的丟掉', () => {
    const t = tx('2026-03-05T12:00:00', 999); const v = parseInvoices(csv(one('2026/03/05 12:00:00', 'AB12345671', 60), one('2026/03/05 13:00:00', 'AB12345672', 61)));
    const known = remember({ ZZ00000000: '2412x' }, [{ inv: v[0], id: t.id }, { inv: v[1] }], new Date(2026, 3, 1)); expect(Object.keys(known)).toEqual(['AB12345671', 'AB12345672']);
    expect(states(matchInvoices(v, { txns: [t], friendsOweId: 'fo', known }))).toEqual(['loose', 'skip']); expect(states(matchInvoices(v, { txns: [], friendsOweId: 'fo', known }))).toEqual(['new', 'skip']);
  });
});

describe('備註和分類', () => {
  const v = parseInvoices(csv(one('2026/03/05 12:00:00', 'AB12345671', 60)))[0];
  test('只補空白的、銀行寫的；自己打的不動；補過不重複', () => {
    expect(invoiceNote(v)).toBe('好吃小館・測試飯糰');
    expect(['', '餐飲', '跟同學吃'].map((note) => noteFor({ type: 'expense', note }, v))).toEqual(['好吃小館・測試飯糰', '好吃小館・測試飯糰', null]);
    const p = [{ id: 'p', payload: { merchant: '某某商店', bank_category: '特殊類' } }]; const t = { type: 'expense', pending_item_id: 'p' };
    expect([noteFor({ ...t, note: '某某商店' }, v, p), noteFor({ ...t, note: '特殊類' }, v, p), noteFor({ ...t, note: '好吃小館・測試飯糰' }, v, p), noteFor({ type: 'transfer', note: '' }, v)]).toEqual(['某某商店・測試飯糰', '好吃小館・測試飯糰', null, null]);
  });
  test('喝的猜飲料、月租費猜繳費；同一家店已經對到的拿來當紀錄', () => {
    const g = (line, txns = [], rows = []) => guessInvoice(parseInvoices(csv(line))[0], rows, { txns, tree });
    expect(g(one('2026/03/05 12:00:00', 'AB12345671', 25, '冰釀綠茶'))[0]).toBe('k'); expect(g(one('2026/03/05 23:00:00', 'AB12345671', 500, '﹝行動月租費﹞', '某電信股份有限公司'))).toEqual(['P']);
    const t = tx('2026-03-04T15:00:00', 80, { category_id: 'S', note: '百貨公司' }); const rows = match([one('2026/03/04 15:00:00', 'AB12345670', 80, '鉛筆', '好文具有限公司')], [t]);
    expect(g(one('2026/03/05 15:00:00', 'AB12345671', 30, '尺', '好文具有限公司'), [t], rows)[0]).toBe('S');
  });
});
