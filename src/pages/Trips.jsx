// 旅行：一趟花了多少。日期內的支出自動算，先付的機票自己加進來；跟別人去的話接一本分帳本，兩邊一起看
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Item, Page, Section, Seg, Sheet, Tile, accountIcon, back, categoryIcon, go, useAction, useUI } from '../ui/kit.jsx';
import { Meter } from './Budget.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { BookBody, createBook, shareBook, useBook } from './SplitBook.jsx';
import { useSplitLedger } from '../ui/useSplitLedger.jsx';
import { bookNets, inBook } from '../lib/splitbook.js';
import { inTrip, readTrips, tripDays, tripLinks, tripState, tripSummary } from '../lib/trips.js';
import { addDays, dayLabel, localDate, sortByTime, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { twdOf, uid } from '../lib/ledger.js';

const range = (t) => `${t.from.replaceAll('-', '/')} – ${t.to.slice(0, 4) === t.from.slice(0, 4) ? t.to.slice(5).replace('-', '/') : t.to.replaceAll('-', '/')}`;
const stateText = (t, today) => { const s = tripState(t, today); return s.s === 'before' ? (s.n === 1 ? '明天出發' : `${s.n} 天後出發`) : s.s === 'now' ? `第 ${s.n} 天` : `${tripDays(t)} 天`; };

/** 選分帳本：新的、已經有的、不用。value：'new' | '' | 邀請碼 */
function BookFields({ value, onChange, me, setMe }) {
  const { data } = useLedger();
  const books = data.settings.splitBooks ?? [];
  return (
    <>
      <Field label="跟別人一起分帳">
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="new">建立新的分帳本</option>
          {books.map((b) => <option key={b.token} value={b.token}>用「{b.name || '分帳本'}」</option>)}
          <option value="">不用，自己付自己的</option>
        </select>
      </Field>
      {value === 'new' && <Field label="你的名字" hint="一起去的人會看到"><input className="input" maxLength={20} value={me} onChange={(e) => setMe(e.target.value)} /></Field>}
    </>
  );
}
/** 建立（或選好）分帳本，回傳 { book, books? }：要寫進設定的 */
async function pickBook({ value, me, name, backend, settings }) {
  if (value !== 'new') return { book: value || null };
  if (!me.trim()) throw new Error('請填你在分帳本裡的名字');
  const r = await createBook(backend.split, { name, currency: 'TWD', me: me.trim() });
  return { book: r.token, patch: { splitBooks: [...(settings.splitBooks ?? []), { token: r.token, me: r.me, name, rec: [] }], splitName: me.trim() } };
}

function TripSheet({ original, onClose }) {
  const { data, actions, backend, user } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const list = readTrips(data.settings);
  const today = todayStr();
  const shared = !!backend.split && !user.demo;
  const [f, setF] = useState(() => (original ? { ...original, budget: original.budget ? String(original.budget) : '' } : { name: '', from: today, to: addDays(today, 3), budget: '' }));
  const [book, setBook] = useState(original ? original.book ?? '' : shared ? 'new' : '');
  const [me, setMe] = useState(data.settings.splitName ?? '');
  const [err, setErr] = useState('');
  const set = (k) => (e) => { const v = e.target.value; setErr(''); setF((x) => ({ ...x, [k]: v, ...(k === 'from' && v > x.to ? { to: v } : {}) })); };
  async function save() {
    const budget = Number(String(f.budget).replace(/[,\s$]/g, '')) || 0;
    if (!f.name.trim()) return setErr('請輸入名稱');
    if (!f.from || !f.to) return setErr('請選日期');
    if (f.to < f.from) return setErr('回來的日期在出發之前');
    const name = f.name.trim().slice(0, 30); const id = f.id ?? uid();
    const ok = await run(async () => {
      const b = shared ? await pickBook({ value: book, me, name, backend, settings: data.settings }) : { book: original?.book ?? null };
      const row = { id, name, from: f.from, to: f.to, budget: Math.max(0, budget), add: f.add ?? [], skip: f.skip ?? [], ...(b.book ? { book: b.book } : {}) };
      await actions.updateSettings({ ...(b.patch ?? {}), trips: original ? list.map((t) => (t.id === id ? row : t)) : [...list, row] });
    }, '已儲存');
    if (!ok) return;
    onClose(); if (!original) go('trips', id);
  }
  async function remove() {
    if (!(await confirm(`刪除「${original.name}」？記好的帳${original.book ? '和分帳本' : ''}不會被刪。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.updateSettings({ trips: list.filter((t) => t.id !== original.id) }), '已刪除')) { onClose(); back('trips'); }
  }
  return (
    <Sheet title={original ? '修改旅行' : '新增旅行'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" value={f.name} maxLength={30} placeholder="例如：福岡" onChange={set('name')} /></Field>
        <div className="grid2">
          <Field label="出發"><input className="input" type="date" value={f.from} onChange={set('from')} /></Field>
          <Field label="回來"><input className="input" type="date" value={f.to} min={f.from} onChange={set('to')} /></Field>
        </div>
        {shared && <BookFields value={book} onChange={setBook} me={me} setMe={setMe} />}
        <Field label={book ? '自己的預算' : '預算'} hint="可不填"><input className="input num" inputMode="numeric" value={f.budget} placeholder="25000" onChange={set('budget')} /></Field>
        {err && <div className="error" role="alert">{err}</div>}
        {original && <button type="button" className="btn danger block" onClick={remove} disabled={busy}>刪除這趟</button>}
      </div>
    </Sheet>
  );
}

/** 原本自己記的旅行，之後才要分帳 */
function ConnectSheet({ trip, onClose }) {
  const { data, actions, backend } = useLedger();
  const [run, busy] = useAction();
  const [book, setBook] = useState('new');
  const [me, setMe] = useState(data.settings.splitName ?? '');
  const save = () => run(async () => {
    const b = await pickBook({ value: book, me, name: trip.name, backend, settings: data.settings });
    await actions.updateSettings({ ...(b.patch ?? {}), trips: readTrips(data.settings).map((t) => (t.id === trip.id ? { ...t, book: b.book } : t)) });
    onClose();
  });
  return <Sheet title="一起分帳" onClose={onClose} onSave={save} saving={busy}><div className="form"><BookFields value={book} onChange={setBook} me={me} setMe={setMe} /></div></Sheet>;
}

/** 挑哪些要算：期間內的可以拿掉，前後的可以加進來 */
function PickSheet({ trip, start, links, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const [tab, setTab] = useState(start);
  const [q, setQ] = useState('');
  const [n, setN] = useState(60);
  const [t, setT] = useState({ ...trip, add: trip.add ?? [], skip: trip.skip ?? [] });
  const inside = (x) => { const d = localDate(x.occurred_at); return d >= trip.from && d <= trip.to; };
  const all = useMemo(() => sortByTime(data.transactions.filter((x) => x.type === 'expense'), true), [data.transactions]);
  const text = (x) => `${data.tree.path(x.category_id)} ${x.note ?? ''}`;
  const rows = all.filter((x) => (tab === 'in' ? inside(x) : !inside(x) && localDate(x.occurred_at) >= addDays(trip.from, -365) && localDate(x.occurred_at) <= addDays(trip.to, 60)) && (!q.trim() || text(x).toLowerCase().includes(q.trim().toLowerCase())));
  const toggle = (x) => setT((o) => {
    const on = inTrip(o, x, links); const k = inside(x) ? 'skip' : 'add'; const want = inside(x) ? on : !on;
    return { ...o, [k]: want ? [...o[k], x.id] : o[k].filter((i) => i !== x.id) };
  });
  async function save() {
    const next = readTrips(data.settings).map((x) => (x.id === t.id ? { ...x, add: t.add, skip: t.skip } : x));
    if (await run(() => actions.updateSettings({ trips: next }), '已儲存')) onClose();
  }
  return (
    <Sheet title="哪些要算" onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        <Seg label="範圍" value={tab} onChange={(v) => { setTab(v); setN(60); }} options={[{ value: 'in', label: '旅行期間' }, { value: 'out', label: '前後先付的' }]} />
        <input className="input" type="search" value={q} placeholder="找分類或備註，例如：機票" aria-label="找分類或備註" onChange={(e) => setQ(e.target.value)} />
        {rows.length ? (
          <div className="list">
            {rows.slice(0, n).map((x) => {
              const on = inTrip(t, x, links); const fixed = !inside(x) && links?.has(x.group_id);
              return (
                <button key={x.id} type="button" className="item" role="checkbox" aria-checked={on} disabled={fixed} onClick={() => toggle(x)}>
                  <span className={`tick ${on ? 'on' : ''}`}>{on && <Icon name="check" />}</span>
                  <div className="main"><div className="title">{data.tree.byId.get(x.category_id)?.name ?? '未分類'}</div><div className="sub">{dayLabel(localDate(x.occurred_at))}{fixed ? ' · 分帳本' : ''}{x.note ? ` · ${x.note}` : ''}</div></div>
                  <span className="num">{fmt(twdOf(x))}</span>
                </button>
              );
            })}
          </div>
        ) : <Empty>{q ? '找不到' : tab === 'in' ? '這幾天還沒有支出' : '沒有可以加的'}</Empty>}
        {rows.length > n && <button type="button" className="btn block" onClick={() => setN(n + 100)}>再看更早的</button>}
      </div>
    </Sheet>
  );
}

/** 接了分帳本：把那本一起載進來 */
function SharedDetail({ trip }) {
  const { backend, actions } = useLedger();
  const b = useBook(backend.split, trip.book);
  const ledger = useSplitLedger(trip.book);
  const { entry } = ledger; const name = b.book?.name;
  useEffect(() => { if (b.status === 'ok' && entry && entry.name !== name) actions.patchBook(trip.book, { name }).catch(() => {}); }, [b.status, name]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Detail trip={trip} b={b} ledger={ledger} />;
}

function Detail({ trip, b = null, ledger = null }) {
  const { data, backend, user, actions } = useLedger();
  const { openEntry, toast } = useUI();
  const [sheet, setSheet] = useState(null);
  const [bookSheet, setBookSheet] = useState(null);
  const [tab, setTab] = useState('mine');
  const today = todayStr();
  const links = useMemo(() => tripLinks(data.settings, trip), [data.settings, trip]);
  const live = b?.status === 'ok' && b.people.some((p) => p.id === ledger.meId);
  const waiting = live ? ledger.pending(b).filter((x) => x.state === 'new') : [];
  const pending = waiting.reduce((a, x) => a + ledger.shareTwd(b, x.item), 0);
  const s = useMemo(() => tripSummary(trip, data.transactions, data.tree, today, { links, pending, foId: data.friendsOwe?.id }), [trip, data.transactions, data.tree, today, links, pending]);
  const spent = live ? b.items.filter((i) => i.kind === 'expense') : [];
  const group = spent.reduce((a, i) => a + inBook(i, i.amount), 0);
  const net = live ? bookNets(b.people, b.items)[ledger.meId] ?? 0 : 0;
  const st = tripState(trip, today);
  const top = Math.max(1, ...s.days.map((d) => d.total)); const catTop = Math.max(1, ...s.cats.map((c) => c.total));
  return (
    <Page title={trip.name} onBack={() => back('trips')} right={<button className="iconbtn" aria-label="修改" onClick={() => setSheet('edit')}><Icon name="gear" /></button>}>
      <div className="card bill-hero">
        <span className="small muted">{range(trip)} · {stateText(trip, today)}</span>
        {trip.book && <span className="small muted">我花了</span>}
        <b className="num">{fmt(s.total)}</b>
        <span className="small muted">{[s.before ? `先付的 ${fmt(s.before)}` : null, s.pending ? `${waiting.length} 筆還沒記進帳本 ${fmt(s.pending)}` : null, s.perDay != null ? `平均一天 ${fmt(s.perDay)}` : null].filter(Boolean).join(' · ') || '還沒有花費'}</span>
        {trip.budget > 0 && <Meter label="預算" m={{ spent: s.total, limit: trip.budget, left: trip.budget - s.total, ratio: s.total / trip.budget, over: s.total > trip.budget, level: s.total > trip.budget ? 'over' : s.total > trip.budget * 0.8 ? 'warn' : '' }}
          per={st.s === 'now' ? { n: tripDays(trip) - st.n + 1, text: '每天還能花' } : null} />}
      </div>
      {live && b.people.length < 2 ? (
        <div className="list"><Item left={<Tile name="people" />} title="邀請一起去的人" sub="傳連結給他們，不用註冊也能記" onClick={() => shareBook(trip.book, b.book.name, toast)} /></div>
      ) : live && (
        <button type="button" className="card trip-group" onClick={() => setTab('book')}>
          <span><small>{b.people.length} 個人一共</small><b className="num">{fmt(group, b.book.currency)}</b></span>
          <span><small>{net > 0.005 ? '別人要給你' : net < -0.005 ? '你要給別人' : '分帳'}</small><b className={`num ${net > 0.005 ? 'income' : net < -0.005 ? 'expense' : ''}`}>{Math.abs(net) > 0.005 ? fmt(Math.abs(net), b.book.currency) : '結清了'}</b></span>
        </button>
      )}
      {live ? (
        <div className="grid2">
          <button type="button" className="btn primary" onClick={() => setBookSheet({ type: 'item' })}>記一起的</button>
          <button type="button" className="btn" onClick={() => openEntry({})}>記自己的</button>
        </div>
      ) : st.s === 'now' && !b && <button type="button" className="btn primary block" onClick={() => openEntry({})}>記一筆</button>}
      {!trip.book && backend.split && !user.demo && <div className="list"><Item left={<Tile name="people" />} title="跟別人一起去？" sub="一起記、最後算誰給誰多少" onClick={() => setSheet('connect')} /></div>}
      {b && !live && b.status !== 'loading' && b.status !== 'ok' && <div className="notice warn">{b.status === 'missing' ? '找不到這趟的分帳本' : '分帳本讀不到，先顯示你自己記的'}</div>}
      {live && ledger.Notice(b)}
      {b?.status === 'ok' && <Seg label="看哪個" value={live ? tab : 'book'} onChange={setTab} options={[{ value: 'mine', label: '我花的' }, { value: 'book', label: `分帳${spent.length ? `（${spent.length}）` : ''}` }]} />}
      {b?.status === 'ok' && (tab === 'book' || !live)
        ? <BookBody b={b} api={backend.split} token={trip.book} me={ledger.meId} setMe={(id) => actions.patchBook(trip.book, { me: id })} ledger={ledger} sheet={bookSheet} setSheet={setBookSheet} embed />
        : (
          <>
      {s.cats.length > 0 && (
        <Section title="花在哪裡">
          <div className="card trip-cats">
            {s.cats.map((c) => (
              <div key={c.id ?? 'none'}><Tile name={categoryIcon(data.tree, c.id)} size={30} /><span>{c.name}</span><i><u style={{ width: `${Math.max(2, Math.round(c.total / catTop * 100))}%` }} /></i><b className="num">{fmt(c.total)}</b></div>
            ))}
          </div>
        </Section>
      )}
      {s.pays.length > 1 && (
        <Section title="怎麼付的">
          <div className="card trip-cats">
            {s.pays.map((c) => { const a = data.accById.get(c.id); const fo = c.id === data.friendsOwe?.id; return (
              <div key={c.id}><Tile name={fo ? 'people' : accountIcon(a)} size={30} /><span>{fo ? '別人先付' : a?.name ?? '？'}</span><i><u style={{ width: `${Math.max(2, Math.round(c.total / s.pays[0].total * 100))}%` }} /></i><b className="num">{fmt(c.total)}</b></div>
            ); })}
          </div>
          {s.pays.some((c) => c.id !== data.friendsOwe?.id) && trip.book && <p className="small muted" style={{ margin: '6px 4px 0' }}>包含先幫別人付的</p>}
        </Section>
      )}
      {s.on > 0 && s.days.length > 1 && s.days.length <= 31 && (
        <Section title="每天">
          <div className="card bill-hist">
            {s.days.map((d) => <div key={d.d} className={d.d === today ? 'on' : ''}>{s.days.length <= 8 && <small className="num">{d.total ? fmt(d.total, 'TWD', { symbol: false }) : ''}</small>}<i style={{ height: `${d.total ? Math.max(4, Math.round(d.total / top * 56)) : 2}px` }} />{(s.days.length <= 10 || Number(d.d.slice(8)) % 5 === 1) && <small className="muted num">{Number(d.d.slice(5, 7))}/{Number(d.d.slice(8))}</small>}</div>)}
          </div>
        </Section>
      )}
      <Section title={`明細${s.list.length ? `（${s.list.length}）` : ''}`}>
        {s.list.length ? <TxnList txns={s.list} /> : <Empty pose="a_carry_1" title={st.s === 'before' ? '還沒出發' : '還沒有花費'}>{st.s === 'before' ? '先訂好的機票、住宿按「加先付的」' : '這幾天記的支出會自動出現在這裡'}</Empty>}
      </Section>
            <div className="grid2">
              <button type="button" className="btn" onClick={() => setSheet('out')}>加先付的</button>
              <button type="button" className="btn" onClick={() => setSheet('in')}>調整哪些要算</button>
            </div>
            {bookSheet && live && <BookBody b={b} api={backend.split} token={trip.book} me={ledger.meId} ledger={ledger} sheet={bookSheet} setSheet={setBookSheet} sheetsOnly />}
          </>
        )}
      {sheet === 'edit' && <TripSheet original={trip} onClose={() => setSheet(null)} />}
      {sheet === 'connect' && <ConnectSheet trip={trip} onClose={() => setSheet(null)} />}
      {(sheet === 'in' || sheet === 'out') && <PickSheet trip={trip} start={sheet} links={links} onClose={() => setSheet(null)} />}
    </Page>
  );
}

export default function Trips({ id }) {
  const { data, backend, user } = useLedger();
  const [add, setAdd] = useState(false);
  const today = todayStr();
  const trips = readTrips(data.settings);
  const rows = useMemo(() => [...trips].sort((a, b) => (a.from < b.from ? 1 : -1)).map((t) => ({ t, s: tripSummary(t, data.transactions, data.tree, today, { links: tripLinks(data.settings, t) }) })), [trips, data.transactions, data.tree, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const one = id && trips.find((t) => t.id === id);
  if (one) return one.book && backend.split && !user.demo ? <SharedDetail trip={one} key={one.book} /> : <Detail trip={one} />;
  return (
    <Page title="旅行" onBack={() => back('more')} right={<button className="iconbtn" aria-label="新增旅行" onClick={() => setAdd(true)}><Icon name="plus" /></button>}>
      {rows.length ? (
        <div className="list">
          {rows.map(({ t, s }) => <Item key={t.id} left={<Tile name="plane" />} title={t.name} sub={`${range(t)} · ${stateText(t, today)}`} value={<span className="num">{fmt(s.total)}</span>} valueSub={s.perDay != null ? `一天 ${fmt(s.perDay)}` : undefined} onClick={() => go('trips', t.id)} />)}
        </div>
      ) : <Empty pose="a_walk_1" title="去哪裡玩？" action={<button type="button" className="btn primary" onClick={() => setAdd(true)}>新增旅行</button>}>設好日期，那幾天花的錢會自動算在一起。以前去過的也可以補</Empty>}
      {add && <TripSheet onClose={() => setAdd(false)} />}
    </Page>
  );
}
