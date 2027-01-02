// 分帳本和自己帳本的橋：我的部分自動算進自己的帳，只有「我用什麼付」需要問。分帳本頁和旅行頁共用
import { useEffect, useMemo, useRef, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Icon, Sheet, useAction } from './kit.jsx';
import { AccountSelect, CategoryButton } from './pickers.jsx';
import { findCat } from '../lib/bills.js';
import { inBook, involves, myPart, outOfSync, payerText } from '../lib/splitbook.js';
import { dayLabel } from '../lib/dates.js';
import { fmt } from '../lib/money.js';

/** 分帳本的圖示分類 → 自己的分類（照名字找，選過一次就記住） */
const GUESS = {
  food: [/^(飲食|餐飲|吃)$/, /午餐|晚餐|餐|飲食/], coffee: [/飲料|咖啡/, /飲食/], bag: [/購物|伴手禮|紀念品/, /日常|用品/], shirt: [/衣|服飾/, /購物/],
  home: [/住宿|旅館|飯店/, /旅遊|旅行|出去玩/], bus: [/大眾運輸|捷運|車票/, /交通/], plane: [/機票/, /旅遊|旅行|出去玩/, /交通/], film: [/娛樂|門票|玩/, /旅遊|旅行/], receipt: [/旅遊|旅行/, /其他/],
};

export function useSplitLedger(token) {
  const { data, actions } = useLedger();
  const entry = (data.settings.splitBooks ?? []).find((b) => b.token === token);
  const meId = entry?.me ?? null;
  const [sheet, setSheet] = useState(null);
  const byGroup = useMemo(() => {
    const m = new Map();
    for (const t of data.transactions) if (t.group_id) { if (!m.has(t.group_id)) m.set(t.group_id, []); m.get(t.group_id).push(t); }
    return m;
  }, [data.transactions]);
  const rowsOf = (id) => byGroup.get(id) ?? [];
  const foId = data.friendsOwe?.id;
  const usable = (a) => a.id !== foId && !['brokerage', 'loan', 'asset'].includes(a.type);
  const okAcc = (id) => { const a = id && data.accById.get(id); return a && !a.hidden && usable(a) ? id : null; };
  const accountOf = (item) => {
    for (const t of item ? rowsOf(item.id) : []) for (const id of [t.account_id, t.to_account_id]) if (id && id !== foId) return id;
    return okAcc(entry?.acc) ?? okAcc(data.settings.defaultAccountId) ?? okAcc(remember.get('lastAccount'));
  };
  /** 付款方式的按鈕（最多 5 個）：這本最近用過的、跟這筆同幣別的、平常最常用的 */
  /** 收錢的帳戶：上次收款用的，沒有就銀行或現金。信用卡不能收錢 */
  const canReceive = (a) => usable(a) && a.type !== 'credit_card';
  const okIn = (id) => { const a = okAcc(id) && data.accById.get(id); return a && canReceive(a) ? id : null; };
  const receiveAcc = () => okIn(remember.get('lastBack')) ?? okIn(entry?.acc) ?? okIn(data.settings.defaultAccountId) ?? data.accounts.find((a) => a.type === 'bank' && okIn(a.id))?.id ?? data.accounts.find((a) => okIn(a.id))?.id ?? null;
  const quickAccs = (currency, value, receive = false) => {
    const ids = new Set(entry?.rec ?? []); const last = new Map(); const often = new Map(); const since = new Date(Date.now() - 90 * 864e5).toISOString();
    for (const t of data.transactions) {
      if (t.group_id && ids.has(t.group_id)) for (const id of [t.account_id, t.to_account_id]) if ((last.get(id) ?? '') < t.occurred_at) last.set(id, t.occurred_at);
      if (t.type === 'expense' && t.occurred_at > since) often.set(t.account_id, (often.get(t.account_id) ?? 0) + 1);
    }
    const ok = receive ? okIn : okAcc;
    const out = [value, receive ? receiveAcc() : accountOf(null), ...[...last].sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([id]) => id),
      ...(currency !== 'TWD' ? data.accounts.filter((a) => a.currency === currency).map((a) => a.id) : []), ...[...often].sort((a, b) => b[1] - a[1]).map(([id]) => id)];
    const list = [...new Set(out)].filter((id) => ok(id) || (id && id === value)).slice(0, 5).map((id) => data.accById.get(id)).filter(Boolean);
    return list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)); // 位置固定，不會每次跳來跳去
  };
  const okCat = (id) => { const n = id && data.tree.byId.get(id); return n && !n.archived ? id : null; };
  const categoryOf = (item) => (item?.id && rowsOf(item.id).find((t) => t.type === 'expense')?.category_id) || okCat(data.settings.splitCats?.[item?.cat]) || findCat(data.tree, ...(GUESS[item?.cat] ?? GUESS.receipt)) || [...data.tree.byId.values()].find((n) => n.system_key === 'other_expense')?.id || null;
  const toTwd = (book, date) => (book.currency === 'TWD' ? 1 : data.rateFor(book.currency, date) ?? data.fx.latest(book.currency) ?? 0);
  /** 我的部分（台幣）；還款不算花費 */
  const shareTwd = (b, it) => (it.kind === 'pay' ? 0 : inBook(it, myPart(it, meId).share) * toTwd(b.book, it.date));
  const pending = (b) => (b?.status === 'ok' && meId ? outOfSync({ items: b.items, meId, entry, rowsOf }) : []);
  async function sync(b, plans) {
    await actions.syncSplit({ token, book: b.book, people: b.people, meId, plans });
    // 記住這次用的帳戶和分類，下次直接帶
    const cats = { ...(data.settings.splitCats ?? {}) }; let changed = false; let acc = null;
    for (const p of plans) {
      if (p.item?.cat && p.categoryId && cats[p.item.cat] !== p.categoryId) { cats[p.item.cat] = p.categoryId; changed = true; }
      if (p.accountId && p.item?.kind === 'pay' && p.item.payer !== meId) remember.set('lastBack', p.accountId); // 收款用的不影響下次付款的預設
      else if (p.accountId) acc = p.accountId;
    }
    if (changed) await actions.updateSettings({ splitCats: cats });
    if (acc && acc !== entry?.acc) await actions.patchBook(token, { acc });
  }
  const hold = useRef(0); // 畫面自己正在存的時候，自動更新先等一下
  const busyWith = async (fn) => { hold.current++; try { return await fn(); } finally { hold.current--; } };
  const needsAcc = (it) => it && (it.kind === 'pay' || myPart(it, meId).paid > 0);
  /** 可以自己處理的：別人付的、改過的、刪掉的。只剩「我付的，不知道用什麼付」要問 */
  const autoPlans = (b) => pending(b).filter((x) => x.state === 'gone' || !needsAcc(x.item) || (x.state === 'changed' && payAcc(x.id)))
    .map((x) => ({ id: x.id, item: x.item, accountId: needsAcc(x.item) ? payAcc(x.id) : null, categoryId: x.item ? categoryOf(x.item) : null }));
  const payAcc = (id) => rowsOf(id).flatMap((t) => [t.account_id, t.to_account_id]).find((a) => a && a !== foId) ?? null;
  const Notice = (b) => {
    const auto = new Set(entry?.auto ? autoPlans(b).map((p) => p.id) : []);
    const list = pending(b).filter((x) => !auto.has(x.id));
    if (!list.length && !sheet) return null;
    return (
      <>
        {list.length > 0 && <button type="button" className="notice row-flex split-notice" onClick={() => setSheet(list)}><span className="grow">{entry?.auto ? `有 ${list.length} 筆由你付款，請選擇付款帳戶` : `${list.length} 筆尚未記入你的帳目`}</span><b>{entry?.auto ? '選擇' : '記入'}</b><Icon name="chev" className="chev" /></button>}
        {sheet && <SyncSheet b={b} list={sheet} simple={!!entry?.auto} bridge={{ meId, noteOf: (id) => rowsOf(id)[0]?.note, accountOf, categoryOf, shareTwd, sync: (...x) => busyWith(() => sync(...x)), usable }} onClose={() => setSheet(null)} />}
      </>
    );
  };
  const saveOwn = (b, item, accountId, categoryId) => actions.saveOwnItem({ book: b.book, people: b.people, meId, item, accountId, categoryId });
  const setAuto = () => actions.patchBook(token, { auto: true });
  return { entry, meId, has: (id) => rowsOf(id).length > 0, usable, canReceive, receiveAcc, quickAccs, accountOf, categoryOf, shareTwd, toTwd, pending, autoPlans, sync, saveOwn, setAuto, hold, busyWith, Notice, nameOfAcc: (id) => data.accById.get(payAcc(id))?.name };
}

/** 背景：別人記的、改的、刪的，自動更新到我的帳。之前就有的舊帳本先問過一次才開始 */
export function AutoSync({ b, ledger }) {
  const tried = useRef(''); const running = useRef(false);
  useEffect(() => {
    if (b?.status !== 'ok' || !ledger.meId || !ledger.entry || running.current || ledger.hold.current) return;
    const go = (key, fn) => { if (tried.current === key) return; tried.current = key; running.current = true; fn().catch(() => {}).finally(() => { running.current = false; }); };
    if (!ledger.entry.auto) { if (!ledger.pending(b).some((x) => x.state === 'new')) go('auto', ledger.setAuto); return; }
    const plans = ledger.autoPlans(b);
    if (plans.length) go(plans.map((p) => `${p.id}${p.item ? JSON.stringify([p.item.amount, p.item.shares, p.item.date, p.item.title]) : ''}`).join(), () => ledger.sync(b, plans));
  });
  return null;
}

/** 付款方式：常用的一按就換，其他的從選單挑 */
export function PayWith({ ledger, value, currency = 'TWD', onChange, receive = false, label = receive ? '入帳帳戶' : '付款帳戶' }) {
  return (
    <div className="chips wrap" role="group" aria-label={label}>
      {ledger.quickAccs(currency, value, receive).map((a) => <button key={a.id} type="button" className="chip" aria-pressed={value === a.id} onClick={() => onChange(a.id)}>{a.name}</button>)}
      <label className="chip more-acc">其他<AccountSelect className="overlay-select" value={value} filter={receive ? ledger.canReceive : ledger.usable} onChange={onChange} /></label>
    </div>
  );
}

/** simple：只問用什麼付。不然是舊帳本第一次加進來，可以挑哪些要、改分類 */
function SyncSheet({ b, list, bridge, simple, onClose }) {
  const [run, busy] = useAction();
  const { meId } = bridge;
  const nameOf = (id) => (id === meId ? '我' : b.people.find((p) => p.id === id)?.name ?? '');
  const [on, setOn] = useState(() => new Set(list.map((x) => x.id)));
  const [cats, setCats] = useState(() => Object.fromEntries(list.filter((x) => x.item && x.item.kind !== 'pay').map((x) => [x.id, bridge.categoryOf(x.item)])));
  // 每筆可以用不同的帳戶付；上面那個是一次全部換
  const [accs, setAccs] = useState(() => Object.fromEntries(list.filter((x) => x.item).map((x) => [x.id, bridge.accountOf(x.item)])));
  const mine = (it) => it && (it.kind === 'pay' || myPart(it, meId).paid > 0);
  const paidRows = list.filter((x) => on.has(x.id) && mine(x.item));
  const same = new Set(paidRows.map((x) => accs[x.id])).size === 1 ? accs[paidRows[0].id] : null;
  const toggle = (id) => setOn((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = () => run(async () => {
    const plans = list.map((x) => ({
      id: x.id, item: x.item, off: !on.has(x.id) && x.state === 'new', keep: !on.has(x.id) && x.state !== 'new', categoryId: cats[x.id] ?? null,
      accountId: x.item && mine(x.item) ? accs[x.id] : null,
    }));
    await bridge.sync(b, plans);
    onClose();
  }, '已完成');
  return (
    <Sheet title={simple ? '選擇付款帳戶' : '記入我的帳目'} onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        {paidRows.length > 1 && <div className="formlist"><div className="frow"><span className="lbl">全部套用</span><div className="ctrl"><AccountSelect className="" value={same} placeholder="個別設定" filter={bridge.usable} onChange={(id) => id && setAccs((m) => ({ ...m, ...Object.fromEntries(paidRows.map((x) => [x.id, id])) }))} /></div></div></div>}
        <div className="list">
          {list.map((x) => {
            const it = x.item; const yes = on.has(x.id);
            const share = it ? Math.round(bridge.shareTwd(b, it)) : 0;
            return (
              <div key={x.id} className="item sync-row">
                {!simple && <button type="button" className="plain tickbtn" role="checkbox" aria-checked={yes} aria-label={it?.title || '花費'} onClick={() => toggle(x.id)}><span className={`tick ${yes ? 'on' : ''}`}>{yes && <Icon name="check" />}</span></button>}
                <div className="main">
                  <div className="title">{!it ? bridge.noteOf(x.id) || '一筆分帳' : it.kind === 'pay' ? `${nameOf(it.payer)} 給 ${nameOf(Object.keys(it.shares)[0])}` : it.title}</div>
                  <div className="sub">{!it ? '已從群組刪除，將同步移除' : `${dayLabel(it.date)} · ${it.kind === 'pay' ? '還款' : `${payerText(it, nameOf, meId)}付`}${x.state === 'changed' ? ' · 已變更' : ''}`}</div>
                  {!simple && it && it.kind !== 'pay' && yes && share > 0 && <CategoryButton kind="expense" value={cats[x.id]} onChange={(id) => setCats((c) => ({ ...c, [x.id]: id }))} />}
                  {yes && mine(it) && <label className="pay-with">{it.kind === 'pay' && it.payer !== meId ? '入帳' : '付款'}<AccountSelect className="" value={accs[x.id]} filter={bridge.usable} onChange={(id) => setAccs((m) => ({ ...m, [x.id]: id }))} /></label>}
                </div>
                {it && <div className="value"><b className="num">{fmt(it.kind === 'pay' ? it.amount : simple ? myPart(it, meId).paid : share, it.kind === 'pay' || simple ? it.currency : 'TWD')}</b>{!simple && it.kind !== 'pay' && myPart(it, meId).paid > 0 && <span className="sub">已付 {fmt(myPart(it, meId).paid, it.currency)}</span>}</div>}
              </div>
            );
          })}
        </div>
        {!simple && <p className="small muted" style={{ margin: 0 }}>金額為你的分攤。取消勾選可排除，後續新增的花費會自動記入。</p>}
      </div>
    </Sheet>
  );
}
