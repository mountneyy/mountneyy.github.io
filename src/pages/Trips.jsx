// 旅行：一趟花了多少。日期內的支出自動算，先付的機票自己加進來；跟別人去的話接一本分帳本，兩邊一起看
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Item, Page, Section, Seg, Sheet, Tile, accountIcon, addOverride, back, categoryIcon, go, useAction, useAddOverride, useUI } from '../ui/kit.jsx';
import { Meter } from './Budget.jsx';
import { BookBody, createBook, shareBook, useBook } from './SplitBook.jsx';
import { useSplitLedger } from '../ui/useSplitLedger.jsx';
import { bookSettles, inBook, payerText } from '../lib/splitbook.js';
import { inTrip, readTrips, tripDays, tripLinks, tripState, tripSummary } from '../lib/trips.js';
import { addDays, dayLabel, localDate, sortByTime, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { twdOf, uid } from '../lib/ledger.js';

const range = (t) => `${t.from.replaceAll('-', '/')} – ${t.to.slice(0, 4) === t.from.slice(0, 4) ? t.to.slice(5).replace('-', '/') : t.to.replaceAll('-', '/')}`;
const stateText = (t, today) => { const s = tripState(t, today); return s.s === 'before' ? (s.n === 1 ? '明天出發' : `${s.n} 天後出發`) : s.s === 'now' ? `第 ${s.n} 天` : `${tripDays(t)} 天`; };

/** 一個人去還是跟別人。value：'' 一個人｜'new' 新的分帳本｜邀請碼（用已經有的） */
function BookFields({ value, onChange, me, setMe }) {
  const { data } = useLedger();
  const books = data.settings.splitBooks ?? [];
  return (
    <>
      {books.length > 0 && value && (
        <Field label="分帳本">
          <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="new">開一本新的</option>
            {books.map((b) => <option key={b.token} value={b.token}>用「{b.name || '分帳本'}」</option>)}
          </select>
        </Field>
      )}
      {value === 'new' && <Field label="你的名字" hint="朋友會看到"><input className="input" maxLength={20} value={me} onChange={(e) => setMe(e.target.value)} /></Field>}
    </>
  );
}
/** 建立（或選好）分帳本，回傳 { book, books? }：要寫進設定的 */
async function pickBook({ value, me, name, backend, settings }) {
  if (value !== 'new') return { book: value || null };
  if (!me.trim()) throw new Error('請填你的名字');
  const r = await createBook(backend.split, { name, currency: 'TWD', me: me.trim() });
  return { book: r.token, patch: { splitBooks: [...(settings.splitBooks ?? []), { token: r.token, me: r.me, name, rec: [], auto: true }], splitName: me.trim() } };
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
    if (!(await confirm(`刪除「${original.name}」？記好的帳${original.book ? '和朋友那邊的' : ''}不會被刪。`, { ok: '刪除', danger: true }))) return;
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
        {shared && !original?.book && <Seg label="跟誰去" value={book ? 'us' : 'me'} onChange={(v) => setBook(v === 'us' ? 'new' : '')} options={[{ value: 'us', label: '跟別人去，要分帳' }, { value: 'me', label: '自己付自己的' }]} />}
        {shared && !original?.book && <BookFields value={book} onChange={setBook} me={me} setMe={setMe} />}
        <Field label="我的預算" hint="可不填"><input className="input num" inputMode="numeric" value={f.budget} placeholder="25000" onChange={set('budget')} /></Field>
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
  return <Sheet title="跟別人分帳" onClose={onClose} onSave={save} saving={busy}><div className="form"><BookFields value={book} onChange={setBook} me={me} setMe={setMe} /></div></Sheet>;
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
    <Sheet title="挑哪些要算" onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        <Seg label="範圍" value={tab} onChange={(v) => { setTab(v); setN(60); }} options={[{ value: 'in', label: '旅行期間' }, { value: 'out', label: '出發前後' }]} />
        <input className="input" type="search" value={q} placeholder="找分類或備註，例如：機票" aria-label="找分類或備註" onChange={(e) => setQ(e.target.value)} />
        {rows.length ? (
          <div className="list">
            {rows.slice(0, n).map((x) => {
              const on = inTrip(t, x, links); const fixed = !inside(x) && links?.has(x.group_id);
              return (
                <button key={x.id} type="button" className="item" role="checkbox" aria-checked={on} disabled={fixed} onClick={() => toggle(x)}>
                  <span className={`tick ${on ? 'on' : ''}`}>{on && <Icon name="check" />}</span>
                  <div className="main"><div className="title">{data.tree.byId.get(x.category_id)?.name ?? '未分類'}</div><div className="sub">{dayLabel(localDate(x.occurred_at))}{fixed ? ' · 分帳' : ''}{x.note ? ` · ${x.note}` : ''}</div></div>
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

/** 更多：不常用的收在這裡 */
function MenuSheet({ items, onClose }) {
  return <Sheet title="更多" onClose={onClose}><div className="list">{items.map(([icon, title, sub, fn]) => <Item key={title} left={<Tile name={icon} />} title={title} sub={sub} onClick={fn} />)}</div></Sheet>;
}

const Bars = ({ rows }) => {
  const top = Math.max(1, ...rows.map((r) => r.total));
  return <div className="card trip-cats">{rows.map((r) => <div key={r.key}><Tile name={r.icon} size={30} /><span>{r.name}</span><i><u style={{ width: `${Math.max(2, Math.round(r.total / top * 100))}%` }} /></i><b className="num">{fmt(r.total)}</b></div>)}</div>;
};

function Detail({ trip, b = null, ledger = null }) {
  const { data, backend, user, actions } = useLedger();
  const { openEntry, toast } = useUI();
  const [sheet, setSheet] = useState(null);
  const [bookSheet, setBookSheet] = useState(null);
  const [tab, setTab] = useState('list');
  const today = todayStr();
  const links = useMemo(() => tripLinks(data.settings, trip), [data.settings, trip]);
  const ready = b?.status === 'ok';
  const me = ledger?.meId; const live = ready && b.people.some((p) => p.id === me);
  // 剛記好、還在同步的也先算進來，數字不會慢半拍
  const pending = live ? ledger.pending(b).filter((x) => x.state === 'new').reduce((a, x) => a + ledger.shareTwd(b, x.item), 0) : 0;
  const foId = data.friendsOwe?.id;
  const s = useMemo(() => tripSummary(trip, data.transactions, data.tree, today, { links, pending, foId }), [trip, data.transactions, data.tree, today, links, pending, foId]);
  const st = tripState(trip, today);
  const nameOf = (id) => (id === me ? '我' : b.people.find((p) => p.id === id)?.name ?? '？');
  const items = live ? b.items : [];
  const spent = items.filter((i) => i.kind === 'expense');
  const owes = live ? bookSettles(b.people, b.items).filter((x) => x.from === me || x.to === me) : [];
  const group = spent.reduce((a, i) => a + inBook(i, i.amount), 0);
  const accName = (id) => data.accById.get(id)?.name ?? '';

  // 一條清單：大家的和自己的照日期排在一起
  const shared = new Set(items.map((i) => i.id));
  const days = new Map();
  const put = (d, x) => { if (!days.has(d)) days.set(d, []); days.get(d).push(x); };
  for (const it of items) put(it.date, { key: it.id, it });
  for (const t of s.list) if (!(live && t.group_id && shared.has(t.group_id))) put(localDate(t.occurred_at), { key: t.id, t });
  const list = [...days].sort((x, y) => (x[0] < y[0] ? 1 : -1));

  const row = ({ key, it, t }) => {
    if (t) {
      const v = twdOf(t) * (t.refund_of ? -1 : 1);
      return <Item key={key} left={<Tile name={categoryIcon(data.tree, t.category_id)} round size={38} />} title={t.note || data.tree.byId.get(t.category_id)?.name || '花費'} sub={`${b ? '只有我 · ' : ''}${accName(t.account_id)}`} value={<b className="num">{fmt(v)}</b>} chevron={false} onClick={() => openEntry({ original: t })} />;
    }
    if (it.kind === 'pay') return <Item key={key} left={<Tile name="coins" round size={38} />} title={`${nameOf(it.payer)} 給 ${nameOf(Object.keys(it.shares)[0])}`} sub="還錢" value={<span className="num muted">{fmt(it.amount, it.currency)}</span>} chevron={false} onClick={() => setBookSheet({ type: 'item', it })} />;
    const mine = ledger.shareTwd(b, it); const n = Object.keys(it.shares).length; const acc = ledger.nameOfAcc(it.id);
    return <Item key={key} left={<Tile name={it.cat || 'receipt'} round size={38} />} title={it.title} sub={`${payerText(it, nameOf)}付${acc ? `（${acc}）` : ''} · ${n} 人分`} chevron={false}
      value={mine > 0 ? <b className="num">{fmt(Math.round(mine))}</b> : <span className="small muted">沒有我</span>} valueSub={`共 ${fmt(it.amount, it.currency)}`} onClick={() => setBookSheet({ type: 'item', it })} />;
  };
  const invite = () => shareBook(trip.book, b.book.name, toast);
  const own = (id, date) => { if (date < trip.from || date > trip.to) actions.updateSettings({ trips: readTrips(data.settings).map((x) => (x.id === trip.id ? { ...x, add: [...(x.add ?? []), id] } : x)) }).catch(() => {}); };
  const canShare = !trip.book && backend.split && !user.demo;
  useAddOverride(live ? () => setBookSheet({ type: 'item' }) : null);
  useEffect(() => { if (live && addOverride.want === trip.id) { addOverride.want = null; setBookSheet({ type: 'item' }); } }, [live, trip.id]);
  const menu = [
    ...(live ? [['gift', '邀請朋友', '傳連結，不用註冊也能記', () => { setSheet(null); invite(); }], ['people', '一起去的人', b.people.map((p) => p.name).join('、'), () => { setSheet(null); setBookSheet({ type: 'members' }); }], ['coins', '誰要給誰', '全部的人', () => { setSheet(null); setBookSheet({ type: 'settle' }); }]] : []),
    ...(canShare ? [['people', '跟別人分帳', '一起記，算好誰要給誰', () => setSheet('connect')]] : []),
    ['list', '挑哪些要算', '把之前記過的機票加進來，或拿掉不相關的', () => setSheet('out')],
    ['gear', '修改旅行', '名稱、日期、預算', () => setSheet('edit')],
  ];
  return (
    <Page title={trip.name} onBack={() => back('trips')} right={<button className="iconbtn" aria-label="更多" onClick={() => setSheet('menu')}><Icon name="more" /></button>}>
      <div className="card bill-hero">
        <span className="small muted">{range(trip)} · {stateText(trip, today)}</span>
        <b className="num">{fmt(s.total)}</b>
        <span className="small muted">我花的{s.perDay != null && s.total > 0 ? `，一天 ${fmt(s.perDay)}` : ''}</span>
        {trip.budget > 0 && <Meter label="預算" m={{ spent: s.total, limit: trip.budget, left: trip.budget - s.total, ratio: s.total / trip.budget, over: s.total > trip.budget, level: s.total > trip.budget ? 'over' : s.total > trip.budget * 0.8 ? 'warn' : '' }}
          per={st.s === 'now' ? { n: tripDays(trip) - st.n + 1, text: '一天還能花' } : null} />}
      </div>
      {owes.map((x) => (
        <div key={x.from + x.to} className="card trip-owe">
          <span className="grow">{x.to === me ? `${nameOf(x.from)} 要給你` : `你要給 ${nameOf(x.to)}`}</span>
          <b className={`num ${x.to === me ? 'income' : 'expense'}`}>{fmt(x.amount, b.book.currency)}</b>
          <button type="button" className="btn small" onClick={() => setBookSheet({ type: 'settle' })}>{x.to === me ? '收到了' : '給了'}</button>
        </div>
      ))}
      <button type="button" className="btn primary block" onClick={() => (live ? setBookSheet({ type: 'item' }) : openEntry({}))} disabled={b?.status === 'loading'}>記一筆</button>
      {live && ledger.Notice(b)}
      {live && b.people.length < 2 && <div className="list"><Item left={<Tile name="people" />} title="邀請一起去的人" sub="傳連結給他們，不用註冊也能記" onClick={invite} /></div>}
      {b && !ready && b.status !== 'loading' && <div className="notice warn">{b.status === 'missing' ? '找不到朋友那邊的紀錄' : '沒連上網路，先顯示你自己記的'}</div>}
      {ready && <BookBody b={b} api={backend.split} token={trip.book} me={me} setMe={(id) => actions.patchBook(trip.book, { me: id })} ledger={ledger} sheet={bookSheet} setSheet={setBookSheet} own={own} sheetsOnly />}
      {(list.length > 0 || !ready) && s.total > 0 && <Seg label="看哪個" value={tab} onChange={setTab} options={[{ value: 'list', label: '明細' }, { value: 'stat', label: '統計' }]} />}
      {tab === 'stat' && s.total > 0 ? (
        <>
          {spent.length > 0 && <div className="card trip-owe"><span className="grow">{b.people.length} 個人一共花了</span><b className="num">{fmt(group, b.book.currency)}</b></div>}
          <Section title="我花在哪裡"><Bars rows={s.cats.map((c) => ({ key: c.id ?? 'none', icon: categoryIcon(data.tree, c.id), name: c.name, total: c.total }))} /></Section>
          {s.pays.length > 1 && <Section title="怎麼付的"><Bars rows={s.pays.map((c) => ({ key: c.id, icon: c.id === foId ? 'people' : accountIcon(data.accById.get(c.id)), name: c.id === foId ? '別人先付' : accName(c.id), total: c.total }))} />{trip.book && <p className="small muted" style={{ margin: '6px 4px 0' }}>包含幫別人先付的</p>}</Section>}
          {s.on > 0 && s.days.length > 1 && s.days.length <= 31 && (() => { const top = Math.max(1, ...s.days.map((d) => d.total)); return (
            <Section title="每天">
              <div className="card bill-hist">
                {s.days.map((d) => <div key={d.d} className={d.d === today ? 'on' : ''}>{s.days.length <= 8 && <small className="num">{d.total ? fmt(d.total, 'TWD', { symbol: false }) : ''}</small>}<i style={{ height: `${d.total ? Math.max(4, Math.round(d.total / top * 56)) : 2}px` }} />{(s.days.length <= 10 || Number(d.d.slice(8)) % 5 === 1) && <small className="muted num">{Number(d.d.slice(5, 7))}/{Number(d.d.slice(8))}</small>}</div>)}
              </div>
            </Section>
          ); })()}
        </>
      ) : list.length ? list.map(([d, xs]) => <Section key={d} title={dayLabel(d)}><div className="list">{xs.map(row)}</div></Section>)
        : b?.status !== 'loading' && (!ready || live) && <Empty pose="a_carry_1" title={st.s === 'before' ? '還沒出發' : '還沒有花費'}>{st.s === 'before' ? '先訂好的機票、住宿也可以先記' : '按「記一筆」開始'}</Empty>}
      {sheet === 'menu' && <MenuSheet items={menu} onClose={() => setSheet(null)} />}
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
