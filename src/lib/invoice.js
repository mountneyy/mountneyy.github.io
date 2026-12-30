// 財政部「消費紀錄」匯出的電子發票明細（CSV）：讀檔 → 跟已經記的帳比對 → 沒記過的猜分類、記過的補上買了什麼。
// 檔案一列是一個品項，同一張發票只有第一列有總計。品項和店名裡可能有逗號又沒加引號，所以不能直接用一般的 CSV 讀法。
import { localDate, tms } from './dates.js';
import { round2 } from './money.js';
import { twdOf } from './ledger.js';
import { guessShop } from './shopGuess.js';
import { sameName } from './cardMatch.js';

const HEAD = ['消費時間', '發票號碼', '店家名稱', '賣方統編', '消費品項', '單價', '個數', '小計', '總計', '備註'];
const TAIL = 5; // 品項後面還有幾欄
const n = (s) => (String(s ?? '').trim() === '' ? NaN : Number(String(s).replace(/,/g, '')));
const unq = (s) => (/^\s*".*"\s*$/s.test(s) ? s.trim().slice(1, -1).replace(/""/g, '"') : s);

/** 切一列：整格用引號包起來的照引號切，其他引號（例如 27"螢幕）當一般的字 */
function cells(line) {
  const out = []; let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      const m = /^"((?:[^"]|"")*)"(?=,|$)/.exec(line.slice(i));
      if (m) { out.push(m[0]); i += m[0].length + 1; continue; }
    }
    const j = line.indexOf(',', i); const end = j < 0 ? line.length : j;
    out.push(line.slice(i, end)); i = end + 1;
  }
  return out.map(unq);
}

/** 讀檔案內容 → [{ no, at（ISO）, timed, seller, tax, total, items: [{ name, price, qty, sub }] }]，舊的在前 */
export function parseInvoices(text) {
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/);
  const h = lines.findIndex((l) => HEAD.every((x, i) => cells(l)[i]?.trim() === x));
  if (h < 0) throw new Error('檔案格式不符，請選擇財政部平台匯出的消費紀錄（CSV）');
  const map = new Map();
  for (const line of lines.slice(h + 1)) {
    if (!line.trim()) continue;
    const c = cells(line); const tax = c.findIndex((x, i) => i >= 3 && /^\d{8}$/.test(x.trim()));
    const no = (c[1] ?? '').trim().toUpperCase(); const d = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec((c[0] ?? '').trim());
    if (!/^[A-Z]{2}\d{8}$/.test(no) || !d || tax < 0 || c.length < tax + 2 + TAIL) continue;
    const p = (x) => String(x ?? 0).padStart(2, '0'); const end = c.length - TAIL;
    const [price, qty, sub, total] = c.slice(end).map(n);
    const at = new Date(`${d[1]}-${p(d[2])}-${p(d[3])}T${p(d[4])}:${p(d[5])}:${p(d[6])}+08:00`); if (Number.isNaN(at.getTime())) continue;
    const x = map.get(no) ?? { no, at: at.toISOString(), timed: d[4] !== undefined, seller: c.slice(2, tax).join(',').trim(), tax: c[tax].trim(), total: NaN, items: [] };
    if (Number.isFinite(total)) x.total = total;
    x.items.push({ name: c.slice(tax + 1, end).join(',').trim(), price, qty, sub }); map.set(no, x);
  }
  for (const x of map.values()) if (!Number.isFinite(x.total)) x.total = round2(x.items.reduce((a, i) => a + (i.sub || 0), 0));
  return [...map.values()].filter((x) => x.total > 0).sort((a, b) => tms(a.at) - tms(b.at));
}

// 發票上是公司登記的名字，換成平常叫的店名
const LEGAL = [[/^和德昌/, '麥當勞'], [/^台灣善商/, 'すき家'], [/^三商家購/, '美廉社'], [/^安心食品/, '摩斯漢堡'], [/^悠旅生活/, '星巴克'], [/^來來超商/, 'OK 超商'], [/^家福/, '家樂福'], [/^遠百企業/, '愛買'], [/^富邦媒體/, 'momo'], [/^網路家庭/, 'PChome'], [/優食/, 'Uber Eats'], [/蝦皮/, '蝦皮'], [/^(台灣|臺灣)連線/, 'LINE'], [/^統一超商/, '7-ELEVEN'], [/^全家便利/, '全家'], [/^萊爾富/, '萊爾富'], [/^(台灣|臺灣)中油/, '台灣中油'], [/^全聯實業/, '全聯'], [/^統一生活/, '康是美'], [/^Apple\b/i, 'Apple'], [/^Google\b/i, 'Google']];
export function shopName(seller) {
  const s = String(seller ?? '').normalize('NFKC').trim(); const hit = LEGAL.find(([re]) => re.test(s)); if (hit) return hit[1];
  return (/^(.{2,}?)(股份有限公司|有限公司|企業社|商行$|Pte\.?,? Ltd)/i.exec(s)?.[1] ?? s).trim().slice(0, 30);
}

const NOISE = /折扣|折抵|優惠|抵用|備註|載具|付款|統編|不需收費/;
const tidy = (s) => s.normalize('NFKC').replace(/【[\dA-Z ]+】/g, '').replace(/^\d{4,}-/, '').replace(/^[〔[(]+(.*?)[〕\])]+$/, '$1').replace(/\s+/g, ' ').trim();
/** 真正買的東西：折扣、備註那種列不算；0 元的（套餐內容）只有全部都 0 元才列 */
export function goods(inv) {
  const ok = inv.items.filter((i) => !(i.price < 0 || i.sub < 0) && !NOISE.test(i.name) && tidy(i.name));
  const paid = ok.filter((i) => i.sub > 0);
  return [...new Set((paid.length ? paid : ok).map((i) => tidy(i.name)))];
}
export function itemsText(inv, max = 3) {
  const g = goods(inv); return g.slice(0, max).map((x) => x.slice(0, 24)).join('、') + (g.length > max ? `等 ${g.length} 項` : '');
}
/** 備註：店名・品項。「・」前面是店名，之後猜分類認得出是同一家 */
export const invoiceNote = (inv) => [shopName(inv.seller), itemsText(inv)].filter(Boolean).join('・');

// 從買的東西看是哪一種：全部都是喝的才算飲料
const DRINK = /茶(?!葉蛋|碗蒸|包)|咖啡|拿鐵|美式(?!軟|餅)|可樂|汽水|七喜|雪碧|果汁|鮮奶|牛奶|豆漿|飲料|啤酒|氣泡水|礦泉水|多多|奶昔|冰沙/;
const KINDS = [[/月租費|電信|通話費|網路費/, '電話|手機|電信|網路|繳費|帳單'], [/汽油|柴油/, '加油|油錢|交通'], [/停車/, '停車|交通'], [/貼圖/, '貼圖'], [/衛生紙|衛生棉|抽取式|濕紙巾|洗衣|洗髮|沐浴|洗面|牙膏|牙刷|電池|垃圾袋|清潔|洗碗/, '日用|日常用品'],
  [/餐|飯|麵|便當|丼|鍋|壽司|堡|雞|牛|豬|羊|魚|蛋|餃|貼|湯|滷|炸|烤|餅|包|吐司|糕|糬|甜|冰|腿|排|沙拉|水果|薯|盤|肉/, 'eat']];
export function goodsKind(inv) {
  const g = goods(inv); if (!g.length) return undefined;
  const wash = KINDS[4][0];
  if (g.every((x) => DRINK.test(x) && !wash.test(x))) return 'drink';
  // 金額最大的那樣決定
  const top = [...inv.items].filter((i) => i.sub > 0).sort((a, b) => b.sub - a.sub)[0];
  return KINDS.find(([re]) => re.test(tidy(top?.name ?? g[0])))?.[1];
}

const DAY = 864e5; const MIN = 6e4;
/** 帳上付出去的錢：分帳的幾筆（自己的＋幫別人付的）加起來才是發票上的金額 */
function outlays(txns, foId) {
  const map = new Map();
  for (const t of txns) {
    const lend = t.type === 'transfer' && !!foId && t.to_account_id === foId && t.account_id !== foId;
    if (!(lend || (t.type === 'expense' && !t.refund_of && !t.parent_id))) continue;
    const k = t.group_id ? `g${t.group_id}` : t.id;
    const x = map.get(k) ?? { ms: tms(t.occurred_at), amount: 0, txn: t };
    x.amount += twdOf(t); if (t.type === 'expense') x.txn = t; map.set(k, x);
  }
  return [...map.values()];
}
const bare = (ms) => { const d = new Date(ms); return d.getMinutes() === 0 && (d.getHours() === 0 || d.getHours() === 12); }; // 只記了日期、沒記幾點

/**
 * 每張發票跟帳上的哪一筆是同一筆。回傳 [{ inv, state, txn, loose }]：
 *  'done' 記過了；'new' 還沒記；'skip' 之前選了不用記
 * loose＝金額或日期不完全一樣，但看得出是同一件事（晚幾天才開發票、先墊錢再收現金記成轉帳、兩個人各付一半）。
 * 帳是自己記的，比發票準，所以一律當作記過，不拿來問；畫面上可以改成另外記。這種的不補備註。
 * known＝以前匯入時記下的 { 發票號碼: 'YYMM' + 帳的 id 前 8 碼 或 'x' }
 */
export function matchInvoices(invs, { txns, friendsOweId, known = {}, tree }) {
  const outs = outlays(txns, friendsOweId); const used = new Set(); const res = new Map();
  const byId = new Map(outs.map((o) => [o.txn.id.slice(0, 8), o]));
  for (const v of invs) {
    const k = known[v.no]?.slice(4); if (!k) continue;
    if (k === 'x') res.set(v.no, { inv: v, state: 'skip', txn: null });
    else if (byId.has(k)) {
      const o = byId.get(k); used.add(o);
      const loose = Math.abs(o.amount - v.total) >= 1 || (localDate(o.txn.occurred_at) !== localDate(v.at) && Math.abs(o.ms - tms(v.at)) >= DAY / 4);
      res.set(v.no, { inv: v, state: 'done', txn: o.txn, loose });
    }
  }
  const lone = (o) => o.txn.type === 'transfer';
  const pairs = [];
  for (const v of invs) {
    if (res.has(v.no)) continue;
    const at = tms(v.at); const day = localDate(v.at);
    for (const o of outs) {
      const gap = Math.abs(o.ms - at);
      if (gap > 4 * DAY || Math.abs(o.amount - v.total) >= 1) continue;
      const same = localDate(o.txn.occurred_at) === day;
      // 同一天優先；只有日期的排在時間吻合的後面
      pairs.push({ v, o, cost: (same ? 0 : DAY) + (bare(o.ms) && gap > 10 * MIN ? DAY / 2 : gap), sure: same || gap < DAY / 4 || (!lone(o) && sameName(`${v.seller} ${v.items[0].name}`, { note: o.txn.note }, tree?.byId.get(o.txn.category_id)?.name)) });
    }
  }
  const settle = (list, loose = false) => { for (const p of list.sort((a, b) => a.cost - b.cost)) if (!res.has(p.v.no) && !used.has(p.o)) { used.add(p.o); res.set(p.v.no, { inv: p.v, state: 'done', txn: p.o.txn, loose }); } };
  settle(pairs.filter((p) => p.sure)); settle(pairs.filter((p) => !p.sure), true);
  // 同一天、同金額的轉帳：先墊錢、之後收現金的會記成轉帳
  const moves = txns.filter((t) => t.type === 'transfer' && !t.group_id).map((t) => ({ txn: t, ms: tms(t.occurred_at), amount: twdOf(t) })).filter((o) => !outs.some((x) => x.txn === o.txn));
  settle(invs.filter((v) => !res.has(v.no)).flatMap((v) => moves.filter((o) => Math.abs(o.amount - v.total) < 1 && localDate(o.txn.occurred_at) === localDate(v.at)).map((o) => ({ v, o, cost: Math.abs(o.ms - tms(v.at)) }))), true);
  // 幾乎同一分鐘、金額只有一部分：各付一半
  const part = [];
  for (const v of invs) if (!res.has(v.no) && v.timed) for (const o of outs) { const gap = Math.abs(o.ms - tms(v.at)); if (!used.has(o) && !bare(o.ms) && gap < 5 * MIN && o.amount < v.total && o.amount >= v.total * 0.2) part.push({ v, o, cost: gap }); }
  // 只知道哪一天的：剛好是整張的二分之一到六分之一，也是各付各的
  for (const v of invs) if (!res.has(v.no) && !v.timed) for (const o of outs) if (!used.has(o) && localDate(o.txn.occurred_at) === localDate(v.at) && [2, 3, 4, 5, 6].some((k) => Math.abs(o.amount * k - v.total) <= k / 2)) part.push({ v, o, cost: 0 });
  settle(part, true);
  return invs.map((v) => res.get(v.no) ?? { inv: v, state: 'new', txn: null });
}

const GENERIC = /^(餐飲|餐廳|超市\/量販|便利商店|百貨公司|休閒用品|交通\/運輸|其他|刷卡)$/;
/** 要不要把品項補進這筆的備註：只補空白的、銀行寫的類別、銀行給的店名；自己打的不動。不用補就回 null */
export function noteFor(txn, inv, pendingItems = []) {
  if (!txn || txn.type !== 'expense') return null;
  const items = itemsText(inv); const old = (txn.note ?? '').trim(); if (!items || old.includes(items)) return null;
  const p = txn.pending_item_id ? pendingItems.find((x) => x.id === txn.pending_item_id)?.payload : null;
  if (!old || GENERIC.test(old) || (p?.bank_category && old === p.bank_category)) return invoiceNote(inv);
  return p?.merchant && old === p.merchant.trim() ? `${old}・${items}`.slice(0, 500) : null;
}

/** 沒記過的發票猜分類（最多 3 個）。同一份檔案裡已經對到的，也拿來當這家店的紀錄 */
export function guessInvoice(inv, rows, { txns, tree }) {
  const mine = new Map(rows.filter((r) => r.state === 'done' && !r.loose && r.txn && r.inv !== inv).map((r) => [r.txn.id, invoiceNote(r.inv)]));
  const list = txns.map((t) => (mine.has(t.id) ? { ...t, note: mine.get(t.id) } : t));
  return guessShop({ merchant: shopName(inv.seller), amount: inv.total, at: inv.at, txns: list, tree, hint: goodsKind(inv) });
}

/** 處理完要記住的發票號碼：平台最多查得到半年，超過 14 個月的就丟掉 */
export function remember(known, marks, today = new Date()) {
  const ym = (d) => `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const cut = ym(new Date(today.getFullYear(), today.getMonth() - 14, 1));
  const all = { ...known, ...Object.fromEntries(marks.map(({ inv, id }) => [inv.no, ym(new Date(inv.at)) + (id ? id.slice(0, 8) : 'x')])) };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v.slice(0, 4) >= cut));
}
