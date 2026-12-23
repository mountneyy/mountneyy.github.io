// 分帳本和自己帳本的橋：哪些記過了、哪些還沒、用哪個帳戶和分類記。分帳本頁和旅行頁共用
import { useMemo, useState } from 'react';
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
  home: [/住宿|旅館|飯店/, /旅遊|旅行|出去玩/], bus: [/大眾運輸|捷運|車票/, /交通/], plane: [/機票/, /旅遊|旅行|出去玩/, /交通/], film: [/娛樂|門票|玩/], receipt: [/旅遊|旅行/, /其他/],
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
  const usable = (a) => a.id !== foId && a.type !== 'brokerage' && a.type !== 'loan';
  const okAcc = (id) => { const a = id && data.accById.get(id); return a && !a.hidden && usable(a) ? id : null; };
  const accountOf = (item) => {
    for (const t of item ? rowsOf(item.id) : []) for (const id of [t.account_id, t.to_account_id]) if (id && id !== foId) return id;
    return okAcc(entry?.acc) ?? okAcc(data.settings.defaultAccountId) ?? okAcc(remember.get('lastAccount'));
  };
  /** 這本最近用過的付款方式（最多 4 個），一筆換一個時按一下就好 */
  const recentAccs = () => {
    const ids = new Set(entry?.rec ?? []); const last = new Map();
    for (const t of data.transactions) if (t.group_id && ids.has(t.group_id)) for (const id of [t.account_id, t.to_account_id]) if (okAcc(id) && (last.get(id) ?? '') < t.occurred_at) last.set(id, t.occurred_at);
    const out = [...last].sort((a, b) => (a[1] < b[1] ? 1 : -1)).map(([id]) => id);
    const first = accountOf(null); if (first && !out.includes(first)) out.push(first);
    return out.slice(0, 4).map((id) => data.accById.get(id));
  };
  const okCat = (id) => { const n = id && data.tree.byId.get(id); return n && !n.archived ? id : null; };
  const categoryOf = (item) => (item?.id && rowsOf(item.id).find((t) => t.type === 'expense')?.category_id) || okCat(data.settings.splitCats?.[item?.cat]) || findCat(data.tree, ...(GUESS[item?.cat] ?? GUESS.receipt)) || null;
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
      if (p.accountId) acc = p.accountId;
    }
    if (changed) await actions.updateSettings({ splitCats: cats });
    if (acc && acc !== entry?.acc) await actions.patchBook(token, { acc });
  }
  const mark = (it) => {
    if (!meId || !involves(it, meId)) return '';
    if (rowsOf(it.id).length) return '已記帳';
    return entry?.sig?.[it.id] === '-' ? '' : entry?.rec?.includes(it.id) ? '已記帳' : '還沒記進帳本';
  };
  const Notice = (b) => {
    const list = pending(b);
    if (!list.length) return null;
    const n = (s) => list.filter((x) => x.state === s).length;
    const text = [n('new') && `${n('new')} 筆還沒記進你的帳本`, n('changed') && `${n('changed')} 筆被改過`, n('gone') && `${n('gone')} 筆被刪了`].filter(Boolean).join('、');
    return (
      <>
        <button type="button" className="notice row-flex split-notice" onClick={() => setSheet(list)}><span className="grow">{text}</span><b>{n('new') ? '記進來' : '更新'}</b><Icon name="chev" className="chev" /></button>
        {sheet && <SyncSheet b={b} list={sheet} bridge={{ meId, noteOf: (id) => rowsOf(id)[0]?.note, accountOf, categoryOf, shareTwd, sync, usable }} onClose={() => setSheet(null)} />}
      </>
    );
  };
  return { entry, meId, has: (id) => rowsOf(id).length > 0, usable, recentAccs, accountOf, categoryOf, shareTwd, pending, sync, mark, Notice };
}

/** 一次把分帳本裡還沒記的都記進來；不想記的取消勾選，之後不會再問 */
function SyncSheet({ b, list, bridge, onClose }) {
  const [run, busy] = useAction();
  const { meId } = bridge;
  const nameOf = (id) => b.people.find((p) => p.id === id)?.name ?? '';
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
  }, '帳本更新好了');
  return (
    <Sheet title="記進我的帳本" onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        {paidRows.length > 1 && <div className="formlist"><div className="frow"><span className="lbl">全部都用</span><div className="ctrl"><AccountSelect className="" value={same} placeholder="每筆不一樣" filter={bridge.usable} onChange={(id) => id && setAccs((m) => ({ ...m, ...Object.fromEntries(paidRows.map((x) => [x.id, id])) }))} /></div></div></div>}
        <div className="list">
          {list.map((x) => {
            const it = x.item; const yes = on.has(x.id);
            const share = it ? Math.round(bridge.shareTwd(b, it)) : 0;
            return (
              <div key={x.id} className="item sync-row">
                <button type="button" className="plain tickbtn" role="checkbox" aria-checked={yes} aria-label={it?.title || '這筆'} onClick={() => toggle(x.id)}><span className={`tick ${yes ? 'on' : ''}`}>{yes && <Icon name="check" />}</span></button>
                <div className="main">
                  <div className="title">{!it ? bridge.noteOf(x.id) || '一筆分帳' : it.kind === 'pay' ? `${nameOf(it.payer)} → ${nameOf(Object.keys(it.shares)[0])}` : it.title}</div>
                  <div className="sub">{!it ? '分帳本裡刪掉了，你的也拿掉' : `${dayLabel(it.date)} · ${it.kind === 'pay' ? '還款' : `${payerText(it, nameOf, meId)}付`}${x.state === 'changed' ? ' · 改過' : ''}`}</div>
                  {it && it.kind !== 'pay' && yes && share > 0 && <CategoryButton kind="expense" value={cats[x.id]} onChange={(id) => setCats((c) => ({ ...c, [x.id]: id }))} />}
                  {yes && mine(it) && <label className="pay-with">{it.kind === 'pay' && it.payer !== meId ? '收到' : '用'}<AccountSelect className="" value={accs[x.id]} filter={bridge.usable} onChange={(id) => setAccs((m) => ({ ...m, [x.id]: id }))} /></label>}
                </div>
                {it && <div className="value"><b className="num">{fmt(it.kind === 'pay' ? it.amount : share, it.kind === 'pay' ? it.currency : 'TWD')}</b>{it.kind !== 'pay' && myPart(it, meId).paid > 0 && <span className="sub">付了 {fmt(myPart(it, meId).paid, it.currency)}</span>}</div>}
              </div>
            );
          })}
        </div>
        <p className="small muted" style={{ margin: 0 }}>金額是你自己的部分。沒勾的不會動，之後也不會再問。</p>
      </div>
    </Sheet>
  );
}
