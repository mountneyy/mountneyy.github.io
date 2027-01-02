// 群組畫面（登入的人和拿連結進來的訪客共用）：餘額、邀請／結算／統計／設定、照日期排的明細
import { useEffect, useMemo, useState } from 'react';
import { Empty, Field, Group, Icon, Item, Page, Section, Seg, Sheet, Tile, UIProvider, accountIcon, addOverride, categoryIcon, useAction, useAddOverride, useUI } from '../ui/kit.jsx';
import { Avatar, AvatarPick, AvatarStack } from '../ui/Avatar.jsx';
import { AutoSync, PayWith } from '../ui/useSplitLedger.jsx';
import { CATS, CURRENCIES, shareBook, useBook, uuid } from '../ui/useBook.js';
import { ItemSheet } from './SplitItem.jsx';
import { Meter } from './Budget.jsx';
import { bookNets, bookSettles, editPerson, inBook, involves, myPart, newPerson, payerText, paysOf } from '../lib/splitbook.js';
import { fmt, round2 } from '../lib/money.js';
import { dayLabel, todayStr } from '../lib/dates.js';
import { tripLine } from '../lib/trips.js';
import { nameDo, oweText } from '../lib/grouplist.js';

const X = <Icon name="x" />;
const sum = (list, f) => round2(list.reduce((a, x) => a + f(x), 0));

/** 載入中、找不到、離線：b 還不能用的時候 */
function NotReady({ b, title, onBack, right }) {
  return (
    <Page title={title} onBack={onBack} right={right}>
      {b.status === 'loading' ? <div className="gp-wait" aria-label="載入中"><i /><i /><i /></div>
        : b.status === 'missing' ? <Empty pose="a_sad_1" title="找不到此群組">請確認連結是否完整，或請朋友重新傳送</Empty>
          : <Empty pose="a_sad_1" title="無法載入" action={<button type="button" className="btn" onClick={b.reload}>重試</button>}>請確認網路連線</Empty>}
    </Page>
  );
}

/** 第一次打開連結：選自己是誰。onPick(id) 記住 */
export function JoinScreen({ b, onPick, suggest = '', onBack }) {
  const { book, people, items } = b;
  const [run, busy] = useAction();
  const waiting = people.filter((p) => !p.on); const joined = people.filter((p) => p.on);
  const [name, setName] = useState(suggest);
  const [again, setAgain] = useState(false);
  const n = name.trim();
  const same = people.find((p) => p.name === n);
  const pick = (p) => run(async () => { if (!p.on) await b.put('person', p.id, editPerson(p, { on: true })).catch(() => {}); onPick(p.id, p.name); });
  const add = () => run(async () => {
    if (same) { await (same.on ? Promise.reject(new Error(`「${n}」已經加入過。如果是你，請點「我加入過了」`)) : pick(same)); return; }
    const id = uuid(); await b.put('person', id, newPerson(people, n, { on: true })); onPick(id, n);
  });
  const count = items.filter((i) => i.kind === 'expense').length;
  return (
    <Page title="加入分帳" onBack={onBack}>
      <div className="gp-join">
        <img src="./hamster/a_carry_1.webp" alt="" />
        <h2>{book.name}</h2>
        <p className="muted">{book.by ? `${book.by} 邀請你一起分帳` : '邀請你一起分帳'}</p>
        <div className="row-flex" style={{ gap: 8, justifyContent: 'center' }}><AvatarStack people={people} size={30} /><span className="small muted">{people.length} 人{count ? ` · ${count} 筆花費` : ''}</span></div>
      </div>
      {waiting.length > 0 && (
        <div className="card gp-who">
          <b>你是哪一位？</b>
          <AvatarPick people={people} label="選擇你的名字" nameOf={(id) => people.find((p) => p.id === id).name} on={() => false} only={(p) => !p.on} onPick={(id) => pick(people.find((p) => p.id === id))} />
        </div>
      )}
      <form className="card gp-who" onSubmit={(e) => { e.preventDefault(); if (n && !busy) add(); }}>
        <b>{waiting.length ? '不在上面？' : '輸入你的名字'}</b>
        <input className="input" maxLength={20} value={name} placeholder="你的名字" aria-label="你的名字" onChange={(e) => setName(e.target.value)} />
        <button type="submit" className="btn primary block" disabled={busy || !n}>加入</button>
      </form>
      {joined.length > 0 && (again ? (
        <div className="list">{joined.map((p) => <Item key={p.id} left={<Avatar people={people} id={p.id} size={36} />} title={p.name} onClick={() => pick(p)} />)}</div>
      ) : <button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={() => setAgain(true)}>我加入過了（換手機或重新開啟）</button>)}
      <p className="small muted center" style={{ margin: 0 }}>免註冊、免下載，內容只有拿到連結的人看得到</p>
    </Page>
  );
}

/**
 * 群組頁。
 * b：共用的內容（useBook；沒有＝還沒跟別人分的旅行）、me / setMe：我是誰、ledger：登入才有，把跟我有關的記進自己的帳
 * trip：旅行才有 { id, line（日期那行）, s（tripSummary）, budget, per, before }
 * settings(close, go)：設定視窗，不給就用訪客版；extra：選單外的視窗
 */
export function GroupView({ b = null, api, token, me, setMe, ledger = null, trip = null, title, onBack, settings, own, onInvite, onAddSolo, onTxn, joinName, guest = false, footer }) {
  const { toast } = useUI();
  const [sheet, setSheet] = useState(null);
  const [q, setQ] = useState('');
  const ready = b?.status === 'ok'; const meP = ready && b.people.find((p) => p.id === me); const live = !!meP;
  const canAdd = live ? () => setSheet({ type: 'item' }) : null;
  useAddOverride(guest ? null : canAdd);
  const want = trip?.id ?? token;
  useEffect(() => { if (live && addOverride.want === want) { addOverride.want = null; setSheet({ type: 'item' }); } }, [live, want]);

  const offline = b && !ready && b.status !== 'loading' && trip; // 旅行：連不上也還看得到自己的
  if (b && !ready && !offline) return <NotReady b={b} title={title || '群組'} onBack={onBack} right={settings && b.status === 'missing' ? <button type="button" className="link" onClick={() => settings.onMissing?.()}>移除</button> : undefined} />;
  if (ready && !live) return <JoinScreen b={b} suggest={joinName} onBack={onBack} onPick={setMe} />;

  const people = live ? b.people : []; const items = live ? b.items : []; const cur = live ? b.book.currency : 'TWD';
  const nameOf = (id) => (id === me ? '我' : people.find((p) => p.id === id)?.name ?? '（已移除）');
  const spent = items.filter((i) => i.kind === 'expense');
  const owes = live ? bookSettles(people, items).filter((x) => x.from === me || x.to === me) : [];
  const group = sum(spent, (i) => inBook(i, i.amount));
  const myTotal = trip ? trip.s.total : sum(spent, (i) => inBook(i, myPart(i, me).share));
  const invite = onInvite ?? (() => shareBook(token, b.book.name, toast));

  // 一條清單：大家的和自己的照日期排在一起
  const shared = new Set(items.map((i) => i.id)); const days = new Map(); const key = q.trim().toLowerCase();
  const put = (d, x, text) => { if (key && !text.toLowerCase().includes(key)) return; if (!days.has(d)) days.set(d, []); days.get(d).push(x); };
  for (const it of items) put(it.date, { it }, `${it.title ?? '還款'} ${it.note ?? ''} ${payerText(it, nameOf)}`);
  for (const t of trip?.list ?? []) if (!(live && t.t.group_id && shared.has(t.t.group_id))) put(t.date, { t }, `${t.title} ${t.sub}`);
  const list = [...days].sort((x, y) => (x[0] < y[0] ? 1 : -1));
  const many = items.length + (trip?.list.length ?? 0) > 12;

  const row = ({ it, t }) => {
    if (t) return <Item key={t.t.id} left={<Tile name={t.icon} tone={`c-${t.icon}`} round size={40} />} title={t.title} sub={t.sub} value={<b className="num">{fmt(t.v)}</b>} chevron={false} onClick={() => onTxn(t.t)} />;
    const open = () => setSheet({ type: 'item', it });
    if (it.kind === 'pay') return <Item key={it.id} left={<Tile name="coins" round size={40} />} title={nameDo(nameDo(nameOf(it.payer), '還款給'), nameOf(Object.keys(it.shares)[0]))} sub="還款" value={<span className="num muted">{fmt(it.amount, it.currency)}</span>} chevron={false} onClick={open} />;
    const share = Number(it.shares?.[me] ?? 0); const acc = ledger?.nameOfAcc(it.id);
    return <Item key={it.id} left={<Tile name={it.cat || 'receipt'} tone={`c-${it.cat || 'receipt'}`} round size={40} />} title={it.title} sub={`${nameDo(payerText(it, nameOf), '付')} ${fmt(it.amount, it.currency)}${acc ? ` · ${acc}` : ''}`} chevron={false}
      value={share > 0 ? <b className="num expense">{fmt(share, it.currency)}</b> : <span className="small muted">未參與</span>} valueSub={share > 0 ? it.currency !== cur ? `約 ${fmt(inBook(it, share), cur)}` : '我的花費' : undefined} onClick={open} />;
  };
  const acts = [['userplus', '邀請', invite], ...(b ? [['coins', '結算', () => setSheet({ type: 'settle' })]] : []), ['pie', '統計', () => setSheet({ type: 'stat' })], ['gear', '設定', () => setSheet({ type: 'book' })]];
  const noData = !spent.length && !(trip?.s.total > 0);

  return (
    <Page title={title || b.book.name} onBack={onBack} right={live && people.length > 1 ? <button type="button" className="plain gp-faces" aria-label="成員" onClick={() => setSheet({ type: 'members' })}><AvatarStack people={people} size={30} max={4} /></button> : undefined}>
      <div className="card gp-hero">
        {(trip || b?.book?.from) && <span className="small muted">{trip ? trip.line : tripLine(b.book, todayStr())}</span>}
        {live && people.length > 1 && items.length > 0 ? (
          <>
            <div className="gp-two">
              <div><span>共同花費</span><b className="num">{fmt(group, cur)}</b></div>
              <div><span>我的花費</span><b className="num">{fmt(myTotal, trip ? 'TWD' : cur)}</b></div>
            </div>
            <div className="gp-owes">
              {owes.slice(0, owes.length > 5 ? 4 : 5).map((x) => { const get = x.to === me; const id = get ? x.from : x.to; return (
                <button key={id} type="button" onClick={() => setSheet({ type: 'settle' })}>
                  <Avatar people={people} id={id} size={30} /><span>{oweText(get ? 1 : -1, [nameOf(id)])}</span><b className={`num ${get ? 'income' : 'expense'}`}>{fmt(x.amount, cur)}</b><Icon name="chev" className="chev" />
                </button>
              ); })}
              {owes.length > 5 && <button type="button" onClick={() => setSheet({ type: 'settle' })}><span>其他 {owes.length - 4} 人</span><b className="num">{fmt(sum(owes.slice(4), (x) => x.amount), cur)}</b><Icon name="chev" className="chev" /></button>}
              {!owes.length && <p><Icon name="check" className="chev" />我已結清</p>}
            </div>
          </>
        ) : (
          <>
            <span className="gp-lbl">我的花費</span>
            <b className="num big">{fmt(myTotal, trip ? 'TWD' : cur)}</b>
            {trip?.s.perDay != null && trip.s.total > 0 && <span className="small muted">日均 {fmt(trip.s.perDay)}</span>}
          </>
        )}
        {trip?.budget > 0 && <Meter label="預算" m={{ spent: trip.s.total, limit: trip.budget, left: trip.budget - trip.s.total, ratio: trip.s.total / trip.budget, over: trip.s.total > trip.budget, level: trip.s.total > trip.budget ? 'over' : trip.s.total > trip.budget * 0.8 ? 'warn' : '' }} per={trip.per} />}
      </div>
      <div className="gp-acts" style={{ gridTemplateColumns: `repeat(${acts.length}, 1fr)` }}>{acts.map(([icon, label, fn]) => <button key={label} type="button" onClick={fn} disabled={b?.status === 'loading'}><Tile name={icon} size={50} /><span>{label}</span></button>)}</div>
      {guest ? null : <button type="button" className="btn primary block" disabled={b?.status === 'loading'} onClick={canAdd ?? onAddSolo}><Icon name="plus" className="chev" />新增花費</button>}
      {offline && <div className="notice warn">{b.status === 'missing' ? '找不到共用的分帳紀錄' : '目前離線，僅顯示你的紀錄'}</div>}
      {live && ledger && <><AutoSync b={b} ledger={ledger} />{ledger.Notice(b)}</>}
      {live && people.length < 2 && <div className="list"><Item left={<Tile name="userplus" />} title="邀請成員" sub="傳送連結，朋友免註冊就能一起記" onClick={invite} /></div>}

      {many && <input className="input" type="search" value={q} placeholder="搜尋項目或付款人" aria-label="搜尋項目或付款人" onChange={(e) => setQ(e.target.value)} />}
      {list.length ? list.map(([d, xs]) => <Section key={d} title={dayLabel(d)}><div className="list">{xs.map(row)}</div></Section>)
        : key ? <Empty>沒有符合的紀錄</Empty> : b?.status !== 'loading' && <Empty pose="a_carry_1" title={noData ? '尚無花費' : '沒有紀錄'}>{trip?.before ? '機票、住宿等行前花費也可以先記' : '新增第一筆，自動計算每個人的分攤'}</Empty>}
      {footer}
      {guest && <div className="gp-dock-room" />}
      {guest && <div className="gp-dock"><button type="button" className="btn primary block" onClick={canAdd}><Icon name="plus" className="chev" />新增花費</button></div>}

      {live && sheet?.type === 'item' && <ItemSheet b={b} me={me} original={sheet.it} ledger={ledger} nameOf={nameOf} api={api} own={own} onClose={() => setSheet(null)} />}
      {live && sheet?.type === 'settle' && <SettleSheet b={b} me={me} nameOf={nameOf} ledger={ledger} token={token} onClose={() => setSheet(null)} />}
      {live && sheet?.type === 'members' && <MembersSheet b={b} me={me} onInvite={invite} onSwitch={() => { setSheet(null); setMe(null); }} onClose={() => setSheet(null)} />}
      {sheet?.type === 'stat' && <StatSheet b={live ? b : null} me={me} nameOf={nameOf} trip={trip} onClose={() => setSheet(null)} />}
      {sheet?.type === 'book' && (settings ? settings.render({ close: () => setSheet(null), members: live ? () => setSheet({ type: 'members' }) : null }) : <GuestSettings b={b} onMembers={() => setSheet({ type: 'members' })} onClose={() => setSheet(null)} />)}
    </Page>
  );
}

/** 結算：上面看每個人多了還是少了，下面是最少次數的還款方式 */
function SettleSheet({ b, me, nameOf, ledger, token, onClose }) {
  const [run, busy] = useAction();
  const { toast } = useUI();
  const { book, people, items } = b;
  const nets = bookNets(people, items); const top = Math.max(1, ...Object.values(nets).map(Math.abs));
  const rows = [...people].sort((x, y) => (nets[x.id] ?? 0) - (nets[y.id] ?? 0));
  const list = [...bookSettles(people, items)].sort((x, y) => Number(y.from === me || y.to === me) - Number(x.from === me || x.to === me));
  const getting = (nets[me] ?? 0) > 0; // 我只會是收的那邊或付的那邊
  const [acc, setAcc] = useState(() => (getting ? ledger?.receiveAcc() : ledger?.accountOf(null)) ?? null);
  const mineIn = !!ledger && list.some((s) => s.from === me || s.to === me);
  const pay = (s) => run(async () => {
    const id = uuid();
    const it = { kind: 'pay', date: todayStr(), currency: book.currency, rate: 1, amount: s.amount, payer: s.from, shares: { [s.to]: s.amount }, note: '' };
    const work = async () => {
      await b.put('item', id, it);
      if (ledger && acc && involves(it, me)) await ledger.sync(b, [{ id, item: { ...it, id }, accountId: acc }]);
    };
    await (ledger ? ledger.busyWith(work) : work());
  }, '已記錄');
  const real = (id) => people.find((p) => p.id === id)?.name ?? '';
  const remind = () => shareBook(token, book.name, toast, `「${book.name}」分帳結算\n${list.map((s) => `${real(s.from)} → ${real(s.to)} ${fmt(s.amount, book.currency)}`).join('\n')}`, '已複製結算內容');
  return (
    <Sheet title="結算" onClose={onClose} closeX={X} full>
      <div className="form">
        <div className="card gp-nets">
          {rows.map((p) => { const v = nets[p.id] ?? 0; const plus = v > 0.005; const minus = v < -0.005; const w = `${Math.max(34, Math.round(Math.abs(v) / top * 100))}%`; return (
            <div key={p.id} className={plus ? 'plus' : minus ? 'minus' : 'zero'}>
              <span className="l">{minus ? <i style={{ width: w }}><b className="num">−{fmt(-v, book.currency)}</b></i> : <><span className="nm">{nameOf(p.id)}</span><Avatar people={people} id={p.id} size={34} /></>}</span>
              <span className="r">{plus ? <i style={{ width: w }}><b className="num">+{fmt(v, book.currency)}</b></i> : minus ? <><Avatar people={people} id={p.id} size={34} /><span className="nm">{nameOf(p.id)}</span></> : <span className="small muted">已結清</span>}</span>
            </div>
          ); })}
        </div>
        {list.length ? (
          <>
            <div className="row-flex"><span className="grow"><b>還款方式</b><small className="muted" style={{ display: 'block' }}>最少轉帳次數</small></span><button type="button" className="btn small" onClick={remind}>提醒成員</button></div>
            {mineIn && <Group label={getting ? '我的入帳帳戶' : '我的付款帳戶'}><PayWith ledger={ledger} value={acc} currency={book.currency} receive={getting} onChange={setAcc} /></Group>}
            {list.map((s) => { const my = s.from === me || s.to === me; return (
              <div key={`${s.from}${s.to}`} className="card gp-pay">
                <div className="who"><span><Avatar people={people} id={s.from} size={46} /><small>{nameOf(s.from)}</small></span><span className="arrow"><b className="num">{fmt(s.amount, book.currency)}</b><i /></span><span><Avatar people={people} id={s.to} size={46} /><small>{nameOf(s.to)}</small></span></div>
                <button type="button" className={`btn block ${my ? 'primary' : ''}`} disabled={busy} onClick={() => pay(s)}>{s.to === me ? '確認已收款' : s.from === me ? '確認已還款' : '標記為已還款'}</button>
              </div>
            ); })}
          </>
        ) : <Empty pose="a_idle_1" title="已全部結清">目前沒有待結算的款項</Empty>}
      </div>
    </Sheet>
  );
}

const Bars = ({ rows, cur = 'TWD' }) => {
  const top = Math.max(1, ...rows.map((r) => r.total));
  return <div className="card trip-cats">{rows.map((r) => <div key={r.key}>{r.left ?? <Tile name={r.icon} tone={`c-${r.icon}`} size={30} />}<span>{r.name}</span><i><u style={{ width: `${r.total > 0 ? Math.max(2, Math.round(r.total / top * 100)) : 0}%` }} /></i><b className="num">{fmt(r.total, cur)}</b></div>)}</div>;
};
/** 依圖示分類加總。f(item)＝這筆要算多少（群組幣別） */
const byCat = (items, f) => {
  const m = new Map(); for (const i of items) { const v = f(i); if (v > 0) m.set(i.cat || 'receipt', round2((m.get(i.cat || 'receipt') ?? 0) + v)); }
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, total]) => ({ key: k, icon: k, name: CATS.find((c) => c[0] === k)?.[1] ?? '其他', total }));
};

/** 統計：整個群組、我的 */
function StatSheet({ b, me, nameOf, trip, onClose }) {
  const [tab, setTab] = useState(b && b.people.length > 1 ? 'all' : 'me');
  const items = b ? b.items.filter((i) => i.kind === 'expense') : []; const cur = b?.book.currency ?? 'TWD';
  const total = sum(items, (i) => inBook(i, i.amount)); const mine = sum(items, (i) => inBook(i, myPart(i, me).share));
  const per = b ? b.people.map((p) => ({ key: p.id, left: <Avatar people={b.people} id={p.id} size={30} />, name: nameOf(p.id), total: sum(items, (i) => inBook(i, i.shares?.[p.id] ?? 0)), paid: sum(items, (i) => inBook(i, paysOf(i)[p.id] ?? 0)) })) : [];
  return (
    <Sheet title="統計" onClose={onClose} closeX={X} full>
      <div className="form">
        {b && b.people.length > 1 && <Seg label="範圍" value={tab} onChange={setTab} options={[{ value: 'all', label: '全部成員' }, { value: 'me', label: '我的' }]} />}
        {tab === 'all' ? (
          <>
            <div className="card bill-hero"><span className="small muted">共同花費</span><b className="num">{fmt(total, cur)}</b><span className="small muted">{b.people.length} 人 · {items.length} 筆</span></div>
            {total > 0 && <><Section title="每人分攤"><Bars rows={per} cur={cur} /></Section><Section title="每人已付"><Bars rows={per.map((p) => ({ ...p, total: p.paid }))} cur={cur} /></Section><Section title="分類"><Bars rows={byCat(items, (i) => inBook(i, i.amount))} cur={cur} /></Section></>}
          </>
        ) : trip ? trip.stats : (
          <>
            <div className="card bill-hero"><span className="small muted">我的花費</span><b className="num">{fmt(mine, cur)}</b></div>
            {mine > 0 && <Section title="分類"><Bars rows={byCat(items, (i) => inBook(i, myPart(i, me).share))} cur={cur} /></Section>}
          </>
        )}
      </div>
    </Sheet>
  );
}

/** 旅行「我的」統計：連同沒有跟別人分的 */
export function TripStats({ s, data, foId, today, shared }) {
  return (
    <>
      <div className="card bill-hero"><span className="small muted">我的花費</span><b className="num">{fmt(s.total)}</b>{s.perDay != null && s.total > 0 && <span className="small muted">日均 {fmt(s.perDay)}</span>}</div>
      {s.cats.length > 0 && <Section title="分類"><Bars rows={s.cats.map((c) => ({ key: c.id ?? 'none', icon: categoryIcon(data.tree, c.id), name: c.name, total: c.total }))} /></Section>}
      {s.pays.length > 0 && <Section title="付款方式"><Bars rows={s.pays.map((c) => ({ key: c.id, icon: c.id === foId ? 'people' : accountIcon(data.accById.get(c.id)), name: c.id === foId ? '他人代付' : data.accById.get(c.id)?.name ?? '', total: c.total }))} />{shared && <p className="small muted" style={{ margin: '6px 4px 0' }}>含為他人代墊的金額</p>}</Section>}
      {s.on > 0 && s.days.length > 1 && s.days.length <= 31 && (() => { const top = Math.max(1, ...s.days.map((d) => d.total)); return (
        <Section title="每日花費">
          <div className="card bill-hist">
            {s.days.map((d) => <div key={d.d} className={d.d === today ? 'on' : ''}>{s.days.length <= 8 && <small className="num">{d.total ? fmt(d.total, 'TWD', { symbol: false }) : ''}</small>}<i style={{ height: `${d.total ? Math.max(4, Math.round(d.total / top * 56)) : 2}px` }} />{(s.days.length <= 10 || Number(d.d.slice(8)) % 5 === 1) && <small className="muted num">{Number(d.d.slice(5, 7))}/{Number(d.d.slice(8))}</small>}</div>)}
          </div>
        </Section>
      ); })()}
    </>
  );
}

function MembersSheet({ b, me, onInvite, onSwitch, onClose }) {
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  const used = useMemo(() => new Set(b.items.flatMap((i) => [...Object.keys(paysOf(i)), ...Object.keys(i.shares ?? {})])), [b.items]);
  const { prompt, confirm } = useUI();
  const add = () => run(async () => { await b.put('person', uuid(), newPerson(b.people, name)); setName(''); });
  return (
    <Sheet title="成員" onClose={onClose} closeX={X}>
      <div className="form">
        <div className="list">
          {b.people.map((p) => (
            <div key={p.id} className="item">
              <Avatar people={b.people} id={p.id} size={38} />
              <div className="main"><div className="title">{p.name}{p.id === me ? '（你）' : ''}</div></div>
              <button type="button" className="link small" onClick={async () => {
                const n = await prompt('編輯名稱', { value: p.name });
                if (n && n.trim()) run(() => b.put('person', p.id, editPerson(p, { name: n.trim().slice(0, 20) })));
              }}>編輯</button>
              {!used.has(p.id) && p.id !== me && (
                <button type="button" className="link small" style={{ marginLeft: 10 }} onClick={async () => {
                  if (await confirm(`移除「${p.name}」？`, { ok: '移除', danger: true })) run(() => b.put('person', p.id, null, true));
                }}>移除</button>
              )}
            </div>
          ))}
        </div>
        <form className="row-flex" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); if (name.trim() && !busy) add(); }}>
          <input className="input grow" maxLength={20} value={name} placeholder="直接新增名字" aria-label="新增成員" onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn" disabled={busy || !name.trim()}>新增</button>
        </form>
        <button type="button" className="btn primary block" onClick={onInvite}>傳送邀請連結</button>
        <button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={onSwitch}>我選錯名字了</button>
      </div>
    </Sheet>
  );
}

function GuestSettings({ b, onMembers, onClose }) {
  const [run, busy] = useAction();
  const [name, setName] = useState(b.book.name);
  const [currency, setCurrency] = useState(b.book.currency);
  const save = () => run(async () => { await b.rename({ ...b.book, name: name.trim() || b.book.name, currency }); onClose(); });
  return (
    <Sheet title="群組設定" onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <div className="list"><Item left={<Tile name="people" />} title="成員" sub={b.people.map((p) => p.name).join('、')} onClick={onMembers} /></div>
        <Field label="名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <CurrencyField value={currency} was={b.book.currency} onChange={setCurrency} />
      </div>
    </Sheet>
  );
}
export function CurrencyField({ value, was, onChange }) {
  return (
    <>
      <Field label="結算幣別" hint="每筆花費可使用不同幣別"><select className="input" value={value} onChange={(e) => onChange(e.target.value)}>{[...new Set([value, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}</select></Field>
      {was && value !== was && <p className="small muted" style={{ margin: 0 }}>變更後，既有外幣花費的匯率不會重新計算。</p>}
    </>
  );
}

const GUEST_KEY = 'mountney.split.guest';
const guestMap = () => { try { return JSON.parse(localStorage.getItem(GUEST_KEY) || '{}'); } catch { return {}; } };

/** 沒登入的訪客：我是誰記在這台手機 */
export function GuestSplit({ api, token }) {
  const [me, setMeState] = useState(() => guestMap()[token] ?? null);
  const setMe = (id) => {
    const m = guestMap();
    if (id) m[token] = id; else delete m[token];
    try { localStorage.setItem(GUEST_KEY, JSON.stringify(m)); } catch { /* ignore */ }
    setMeState(id);
  };
  return (
    <UIProvider>
      <div className="app"><GuestGroup api={api} token={token} me={me} setMe={setMe} /></div>
    </UIProvider>
  );
}
function GuestGroup({ api, token, me, setMe }) {
  const b = useBook(api, token);
  const name = b.book?.name;
  useEffect(() => { if (name) document.title = `${name} · 分帳`; }, [name]);
  return <GroupView guest b={b} api={api} token={token} me={me} setMe={setMe} title={name}
    footer={<button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={() => { location.hash = ''; location.reload(); }}>用 Mountney 記自己的帳</button>} />;
}
