// 旅行：一趟花了多少。日期內的支出自動算，先付的機票自己加進來
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Item, Page, Section, Seg, Sheet, Tile, back, categoryIcon, go, useAction, useUI } from '../ui/kit.jsx';
import { Meter } from './Budget.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { inTrip, readTrips, tripDays, tripState, tripSummary } from '../lib/trips.js';
import { addDays, dayLabel, localDate, sortByTime, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { twdOf, uid } from '../lib/ledger.js';

const range = (t) => `${t.from.replaceAll('-', '/')} – ${t.to.slice(0, 4) === t.from.slice(0, 4) ? t.to.slice(5).replace('-', '/') : t.to.replaceAll('-', '/')}`;
const stateText = (t, today) => { const s = tripState(t, today); return s.s === 'before' ? (s.n === 1 ? '明天出發' : `${s.n} 天後出發`) : s.s === 'now' ? `第 ${s.n} 天` : `${tripDays(t)} 天`; };

function TripSheet({ original, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const list = readTrips(data.settings);
  const today = todayStr();
  const [f, setF] = useState(() => (original ? { ...original, budget: original.budget ? String(original.budget) : '' } : { name: '', from: today, to: addDays(today, 3), budget: '' }));
  const [err, setErr] = useState('');
  const set = (k) => (e) => { const v = e.target.value; setErr(''); setF((x) => ({ ...x, [k]: v, ...(k === 'from' && v > x.to ? { to: v } : {}) })); };
  async function save() {
    const budget = Number(String(f.budget).replace(/[,\s$]/g, '')) || 0;
    if (!f.name.trim()) return setErr('請輸入名稱');
    if (!f.from || !f.to) return setErr('請選日期');
    if (f.to < f.from) return setErr('回來的日期在出發之前');
    const row = { id: f.id ?? uid(), name: f.name.trim().slice(0, 30), from: f.from, to: f.to, budget: Math.max(0, budget), add: f.add ?? [], skip: f.skip ?? [] };
    if (!(await run(() => actions.updateSettings({ trips: original ? list.map((t) => (t.id === row.id ? row : t)) : [...list, row] }), '已儲存'))) return;
    onClose(); if (!original) go('trips', row.id);
  }
  async function remove() {
    if (!(await confirm(`刪除「${original.name}」？記好的帳不會被刪。`, { ok: '刪除', danger: true }))) return;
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
        <Field label="預算" hint="可不填"><input className="input num" inputMode="numeric" value={f.budget} placeholder="25000" onChange={set('budget')} /></Field>
        {err && <div className="error" role="alert">{err}</div>}
        {original && <button type="button" className="btn danger block" onClick={remove} disabled={busy}>刪除這趟</button>}
      </div>
    </Sheet>
  );
}

/** 挑哪些要算：期間內的可以拿掉，前後的可以加進來 */
function PickSheet({ trip, start, onClose }) {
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
    const on = inTrip(o, x); const k = inside(x) ? 'skip' : 'add'; const want = inside(x) ? on : !on;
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
              const on = inTrip(t, x);
              return (
                <button key={x.id} type="button" className="item" role="checkbox" aria-checked={on} onClick={() => toggle(x)}>
                  <span className={`tick ${on ? 'on' : ''}`}>{on && <Icon name="check" />}</span>
                  <div className="main"><div className="title">{data.tree.byId.get(x.category_id)?.name ?? '未分類'}</div><div className="sub">{dayLabel(localDate(x.occurred_at))}{x.note ? ` · ${x.note}` : ''}</div></div>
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

function Detail({ trip }) {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [sheet, setSheet] = useState(null);
  const today = todayStr();
  const s = useMemo(() => tripSummary(trip, data.transactions, data.tree, today), [trip, data.transactions, data.tree, today]);
  const st = tripState(trip, today);
  const top = Math.max(1, ...s.days.map((d) => d.total)); const catTop = Math.max(1, ...s.cats.map((c) => c.total));
  return (
    <Page title={trip.name} onBack={() => back('trips')} right={<button className="iconbtn" aria-label="修改" onClick={() => setSheet('edit')}><Icon name="gear" /></button>}>
      <div className="card bill-hero">
        <span className="small muted">{range(trip)} · {stateText(trip, today)}</span>
        <b className="num">{fmt(s.total)}</b>
        <span className="small muted">{[s.before ? `先付的 ${fmt(s.before)}` : null, s.perDay != null ? `平均一天 ${fmt(s.perDay)}` : null].filter(Boolean).join(' · ') || '還沒有花費'}</span>
        {trip.budget > 0 && <Meter label="預算" m={{ spent: s.total, limit: trip.budget, left: trip.budget - s.total, ratio: s.total / trip.budget, over: s.total > trip.budget, level: s.total > trip.budget ? 'over' : s.total > trip.budget * 0.8 ? 'warn' : '' }}
          per={st.s === 'now' ? { n: tripDays(trip) - st.n + 1, text: '每天還能花' } : null} />}
      </div>
      <div className="grid2">
        <button type="button" className="btn" onClick={() => setSheet('out')}>加先付的</button>
        <button type="button" className="btn" onClick={() => setSheet('in')}>調整哪些要算</button>
      </div>
      {s.cats.length > 0 && (
        <Section title="花在哪裡">
          <div className="card trip-cats">
            {s.cats.map((c) => (
              <div key={c.id ?? 'none'}><Tile name={categoryIcon(data.tree, c.id)} size={30} /><span>{c.name}</span><i><u style={{ width: `${Math.max(2, Math.round(c.total / catTop * 100))}%` }} /></i><b className="num">{fmt(c.total)}</b></div>
            ))}
          </div>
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
      {st.s === 'now' && <button type="button" className="btn primary block" onClick={() => openEntry({})}>記一筆</button>}
      {sheet === 'edit' && <TripSheet original={trip} onClose={() => setSheet(null)} />}
      {(sheet === 'in' || sheet === 'out') && <PickSheet trip={trip} start={sheet} onClose={() => setSheet(null)} />}
    </Page>
  );
}

export default function Trips({ id }) {
  const { data } = useLedger();
  const [add, setAdd] = useState(false);
  const today = todayStr();
  const trips = readTrips(data.settings);
  const rows = useMemo(() => [...trips].sort((a, b) => (a.from < b.from ? 1 : -1)).map((t) => ({ t, s: tripSummary(t, data.transactions, data.tree, today) })), [trips, data.transactions, data.tree, today]);
  const one = id && trips.find((t) => t.id === id);
  if (one) return <Detail trip={one} />;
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
