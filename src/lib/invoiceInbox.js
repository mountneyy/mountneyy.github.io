// 查帳機器人從信件送來的電子發票（待確認 source='email'、payload.bank='einvoice'）。
// 跟帳本比對後，只有「像是付現金、又沒記到」的才拿出來問；記過的、別人繳的、線上扣款的都自己處理掉，不打擾。
import { localDate } from './dates.js';
import { guessInvoice, invoiceNote, matchInvoices, noteFor, shopName } from './invoice.js';

export const isInvoice = (p) => p?.source === 'email' && p.payload?.bank === 'einvoice';

/** 機器人把發票塞進 subject：「號碼|旗標|品項=小計|品項=小計…」。旗標 t＝有幾點幾分、c＝發票上寫了不是付現 */
export function readInvoice(p) {
  const x = p.payload ?? {}; const [no = '', flags = '', ...rest] = String(x.subject ?? '').split('|');
  const items = rest.map((s) => { const i = s.lastIndexOf('='); const sub = i < 0 ? NaN : Number(s.slice(i + 1)); return { name: i < 0 ? s : s.slice(0, i), price: sub, qty: 1, sub }; }).filter((i) => i.name);
  return { no: no || p.id, at: x.at, timed: flags.includes('t'), cashless: flags.includes('c'), seller: x.merchant ?? '', tax: x.card ?? '', total: Number(x.amount), items: items.length ? items : [{ name: '', price: NaN, qty: 1, sub: NaN }] };
}

// 不會在櫃台付現金的：線上服務、網購、電信水電瓦斯、保險
const ONLINE = /^(Apple|Google|Netflix|Spotify|Steam|LINE|Uber|蝦皮|momo|PChome|樂購|foodpanda)|電信|電力|自來水|瓦斯|天然氣|保險|人壽|產險|數位|網路|線上|支付/i;
const BILL = /月租費|電信費|電費|水費|瓦斯費|訂閱|會員費|subscription|premium|保費/i;
const PAID = /信用卡|LINE\s?PAY|APPLE\s?PAY|GOOGLE\s?PAY|街口|悠遊付|全支付|PX\s?PAY|悠遊卡|一卡通|外送/i;
export const looksCash = (inv) => !inv.cashless && !ONLINE.test(inv.seller) && !ONLINE.test(shopName(inv.seller)) && !inv.items.some((i) => BILL.test(i.name) || PAID.test(i.name));

/**
 * 回傳 { pending, done }：
 *  pending 是要顯示的待確認（發票只剩沒記到的現金，補好帳戶、分類、備註）
 *  done 是可以自己收掉的 [{ p, txn, note }]，note 有值就補進 txn 的備註
 */
export function sortInvoices(pending, { transactions, pending_items = [], settings = {}, accounts = [], tree, friendsOweId }) {
  const list = pending.filter(isInvoice); if (!list.length) return { pending, done: [] };
  // 還沒確認的刷卡也算記到了，不然同一筆會問兩次
  const cards = pending.filter((p) => p.source === 'card' && Number(p.payload?.amount) > 0 && p.payload.at)
    .map((p) => ({ id: p.id, type: 'expense', occurred_at: p.payload.at, account_id: p.payload.account_id, amount: Number(p.payload.amount), fx_rate: 1, category_id: null, note: p.payload.merchant ?? '', waiting: true }));
  const used = new Set(transactions.map((t) => t.pending_item_id).filter(Boolean));
  const rows0 = list.filter((p) => !used.has(p.id)).map((p) => ({ p, inv: readInvoice(p) })).filter((r) => r.inv.total > 0 && r.inv.at);
  const of = new Map(rows0.map((r) => [r.inv, r.p]));
  const rows = matchInvoices(rows0.map((r) => r.inv), { txns: [...transactions, ...cards], friendsOweId, known: settings.invoices, tree });
  const muted = settings.invoiceMuted ?? [];
  const cash = accounts.find((a) => a.type === 'cash' && !a.hidden && a.currency === 'TWD');
  const show = new Map(); const done = [];
  for (const r of rows) {
    const p = of.get(r.inv);
    if (r.state === 'new' && looksCash(r.inv) && !muted.includes(shopName(r.inv.seller))) {
      // 只知道日期的（機器人放中午 12 點）：猜分類時當作不知道幾點，不要都猜午餐
      const guesses = guessInvoice(r.inv.timed ? r.inv : { ...r.inv, at: new Date(`${localDate(r.inv.at)}T00:00:00`).toISOString() }, rows, { txns: transactions, tree });
      show.set(p.id, { ...p, invoice: true, payload: { ...p.payload, merchant: shopName(r.inv.seller), note: invoiceNote(r.inv), timed: r.inv.timed, account_id: cash?.id, guesses, category_id: guesses[0] } });
    } else if (r.txn?.waiting) continue; // 刷卡那筆還在等確認：先收著不顯示，確認後再補品項
    else done.push({ p, txn: r.txn, note: r.state === 'done' && !r.loose ? noteFor(r.txn, r.inv, pending_items) : null });
  }
  return { pending: pending.flatMap((p) => (isInvoice(p) ? (show.has(p.id) ? [show.get(p.id)] : []) : [p])), done };
}
