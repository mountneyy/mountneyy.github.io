// 一個群組（登入的人）：旅行、室友、聚會都是同一頁。旅行多了日期，期間內自己的支出也一起算
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Group, Icon, Item, Page, Seg, Sheet, Tile, back, categoryIcon, go, useAction, useUI } from '../ui/kit.jsx';
import { CurrencyField, GroupView, TripStats } from './SplitBook.jsx';
import { createBook, shareBook, useBook } from '../ui/useBook.js';
import { useSplitLedger } from '../ui/useSplitLedger.jsx';
import { GROUP_TYPES, typeOf } from '../lib/grouplist.js';
import { isToken } from '../lib/splitbook.js';
import { inTrip, readTrips, tripDays, tripLine, tripLinks, tripState, tripSummary } from '../lib/trips.js';
import { addDays, dayLabel, localDate, sortByTime, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { twdOf, uid } from '../lib/ledger.js';

const canShareOf = (backend, user) => !!backend.split && !user.demo;

/** 群組類型：選旅行才有日期 */
function TypePick({ value, onChange, types = GROUP_TYPES }) {
  return <div className="gp-types" role="group" aria-label="群組類型">{types.map((t) => <button key={t.key} type="button" aria-pressed={value === t.key} onClick={() => onChange(t.key)}><Tile name={t.icon} size={42} /><span>{t.label}</span></button>)}</div>;
}
function DateRange({ from, to, onChange }) {
  return (
    <div className="grid2">
      <Field label="出發日期"><input className="input" type="date" value={from} onChange={(e) => { const v = e.target.value; if (v) onChange({ from: v, to: v > to ? v : to }); }} /></Field>
      <Field label="回程日期"><input className="input" type="date" value={to} min={from} onChange={(e) => e.target.value && onChange({ from, to: e.target.value })} /></Field>
    </div>
  );
}

/** 建立群組：先選類型，再填名稱。朋友可以先打名字，也可以之後傳連結 */
export function NewGroupSheet({ onClose }) {
  const { backend, data, actions, user } = useLedger();
  const [run, busy] = useAction();
  const shared = canShareOf(backend, user); const today = todayStr();
  const [type, setType] = useState('trip');
  const [name, setName] = useState('');
  const [me, setMe] = useState(data.settings.splitName ?? '');
  const [d, setD] = useState({ from: today, to: addDays(today, 3) });
  const [mates, setMates] = useState([]); const [mate, setMate] = useState('');
  const addMate = () => { const n = mate.trim().slice(0, 20); if (n && !mates.includes(n) && n !== me.trim()) setMates([...mates, n]); setMate(''); };
  const trip = type === 'trip';
  const save = () => run(async () => {
    const title = name.trim().slice(0, 30); const my = me.trim().slice(0, 20);
    if (!title) throw new Error('請輸入群組名稱');
    if (shared && !my) throw new Error('請輸入你的名字');
    if (trip && d.to < d.from) throw new Error('回程日期不可早於出發日期');
    const extra = mate.trim() && !mates.includes(mate.trim()) ? [mate.trim().slice(0, 20)] : []; // 打好了但忘記按新增
    const r = shared ? await createBook(backend.split, { name: title, me: my, mates: [...mates, ...extra], type, ...(trip ? d : {}) }) : null;
    const id = uid();
    await actions.updateSettings({
      ...(r ? { splitName: my, splitBooks: [...(data.settings.splitBooks ?? []), { token: r.token, me: r.me, name: title, type, rec: [], auto: true }] } : {}),
      ...(trip ? { trips: [...readTrips(data.settings), { id, name: title, ...d, budget: 0, add: [], skip: [], ...(r ? { book: r.token } : {}) }] } : {}),
    });
    onClose(); go(...(trip ? ['trips', id] : ['split', r.token]));
  });
  return (
    <Sheet title="建立群組" onClose={onClose} onSave={save} saving={busy} saveLabel="建立">
      <div className="form">
        {shared ? <TypePick value={type} onChange={setType} /> : <p className="small muted" style={{ margin: 0 }}>登入後可以邀請朋友一起分帳。</p>}
        <Field label="群組名稱"><input className="input" maxLength={30} value={name} placeholder={typeOf(type).eg} onChange={(e) => setName(e.target.value)} /></Field>
        {trip && <DateRange {...d} onChange={setD} />}
        {shared && !data.settings.splitName && <Field label="你的名字" hint="顯示給其他成員"><input className="input" maxLength={20} value={me} onChange={(e) => setMe(e.target.value)} /></Field>}
        {shared && (
          <Group label="其他成員" hint="選填，也可以之後傳連結邀請">
            {mates.length > 0 && <div className="chips wrap" style={{ marginBottom: 8 }}>{mates.map((n) => <button key={n} type="button" className="chip" aria-label={`移除${n}`} onClick={() => setMates(mates.filter((x) => x !== n))}>{n}　×</button>)}</div>}
            <div className="row-flex" style={{ gap: 8 }}>
              <input className="input grow" maxLength={20} value={mate} placeholder="朋友的名字" aria-label="朋友的名字" onChange={(e) => setMate(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addMate(); } }} />
              <button type="button" className="btn" disabled={!mate.trim()} onClick={addMate}>新增</button>
            </div>
          </Group>
        )}
        <button type="button" className="btn primary block" disabled={busy} onClick={save}>建立群組</button>
      </div>
    </Sheet>
  );
}

/** 貼朋友傳來的連結 */
export function JoinSheet({ onClose }) {
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const join = () => {
    const t = (link.match(/split\/([A-Za-z0-9_-]+)/) ?? [])[1] ?? link.trim();
    if (!isToken(t)) { setErr('邀請連結格式不正確'); return; }
    onClose(); go('split', t);
  };
  return (
    <Sheet title="加入朋友的群組" onClose={onClose} onSave={join} saveLabel="加入">
      <div className="form">
        <Field label="邀請連結" hint={err || '直接點開連結也能加入'}><input className="input" value={link} placeholder="https://…#split/…" onChange={(e) => setLink(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

/** 群組設定：名稱、類型、日期、預算、幣別、成員、刪除 */
function SettingsSheet({ b, token, entry, trip, onMembers, onPick, onDelete, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const today = todayStr(); const book = b?.status === 'ok' ? b.book : null;
  const was = trip ? 'trip' : entry?.type ?? book?.type ?? 'other';
  const [type, setType] = useState(was);
  const [name, setName] = useState(trip?.name ?? book?.name ?? entry?.name ?? '');
  const [d, setD] = useState({ from: trip?.from ?? today, to: trip?.to ?? addDays(today, 3) });
  const [budget, setBudget] = useState(trip?.budget ? String(trip.budget) : '');
  const [currency, setCurrency] = useState(book?.currency ?? 'TWD');
  const isTrip = type === 'trip';
  const save = () => run(async () => {
    const title = name.trim().slice(0, 30); if (!title) throw new Error('請輸入群組名稱');
    if (isTrip && d.to < d.from) throw new Error('回程日期不可早於出發日期');
    if (book) {
      const { type: _t, from: _f, to: _o, ...rest } = book; const next = { ...rest, name: title, currency, type, ...(isTrip ? d : {}) };
      if (JSON.stringify(next) !== JSON.stringify({ ...rest, type: book.type, ...(book.from ? { from: book.from, to: book.to } : {}) })) await b.rename(next);
      await actions.patchBook(token, { name: title, type });
    }
    const trips = readTrips(data.settings);
    if (isTrip) {
      const row = { add: [], skip: [], ...trip, id: trip?.id ?? uid(), name: title, ...d, budget: Math.max(0, Number(budget.replace(/[,\s$]/g, '')) || 0), ...(token ? { book: token } : {}) };
      await actions.updateSettings({ trips: trip ? trips.map((t) => (t.id === trip.id ? row : t)) : [...trips, row] });
    } else if (trip) { onClose(); go('split', token); await actions.updateSettings({ trips: trips.filter((t) => t.id !== trip.id) }); return; }
    onClose();
  }, '已儲存');
  return (
    <Sheet title="群組設定" onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        {(onMembers || onPick) && <div className="list">
          {onMembers && <Item left={<Tile name="people" />} title="成員" sub={b.people.map((p) => p.name).join('、')} onClick={onMembers} />}
          {onPick && <Item left={<Tile name="list" />} title="調整納入的支出" sub="加入行前支出，或移除無關項目" onClick={onPick} />}
        </div>}
        {book && <TypePick value={type} onChange={setType} />}
        <Field label="群組名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {isTrip && <DateRange {...d} onChange={setD} />}
        {isTrip && <Field label="我的預算" hint="選填，只有你看得到"><input className="input num" inputMode="numeric" value={budget} placeholder="25000" onChange={(e) => setBudget(e.target.value)} /></Field>}
        {book && <CurrencyField value={currency} was={book.currency} onChange={setCurrency} />}
        {onDelete && <button type="button" className="btn danger block" disabled={busy} onClick={onDelete}>刪除群組</button>}
      </div>
    </Sheet>
  );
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
    <Sheet title="調整納入的支出" onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        <Seg label="範圍" value={tab} onChange={(v) => { setTab(v); setN(60); }} options={[{ value: 'in', label: '旅行期間' }, { value: 'out', label: '出發前後' }]} />
        <input className="input" type="search" value={q} placeholder="搜尋分類或備註" aria-label="搜尋分類或備註" onChange={(e) => setQ(e.target.value)} />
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
        ) : <Empty>{q ? '沒有符合的紀錄' : tab === 'in' ? '旅行期間尚無支出' : '沒有可加入的支出'}</Empty>}
        {rows.length > n && <button type="button" className="btn block" onClick={() => setN(n + 100)}>載入更早的紀錄</button>}
      </div>
    </Sheet>
  );
}

/** 一個群組的頁面。b、ledger 沒有＝還沒跟別人分的旅行 */
function Detail({ trip, token = null, b = null, ledger = null }) {
  const { data, backend, user, actions } = useLedger();
  const { openEntry, toast, confirm, prompt } = useUI();
  const [run] = useAction();
  const [pick, setPick] = useState(false);
  const today = todayStr(); const entry = ledger?.entry; const foId = data.friendsOwe?.id;
  const ready = b?.status === 'ok'; const me = ledger?.meId ?? null; const live = ready && b.people.some((p) => p.id === me);
  const links = useMemo(() => (trip ? tripLinks(data.settings, trip) : null), [data.settings, trip]);
  // 剛記好、還在同步的也先算進來，數字不會慢半拍
  const pending = trip && live ? ledger.pending(b).filter((x) => x.state === 'new').reduce((a, x) => a + ledger.shareTwd(b, x.item), 0) : 0;
  const s = useMemo(() => (trip ? tripSummary(trip, data.transactions, data.tree, today, { links, pending, foId }) : null), [trip, data.transactions, data.tree, today, links, pending, foId]);

  // 名稱和類型以共用的那份為準（朋友改了，這邊的清單跟著改）
  const bk = ready ? b.book : null;
  useEffect(() => {
    if (!bk || !entry || (entry.name === bk.name && (!bk.type || entry.type === bk.type))) return;
    (async () => {
      const old = entry.name;
      await actions.patchBook(token, { name: bk.name, ...(bk.type ? { type: bk.type } : {}) });
      if (trip && trip.name === old && old !== bk.name) await actions.updateSettings({ trips: readTrips(data.settings).map((t) => (t.id === trip.id ? { ...t, name: bk.name } : t)) });
    })().catch(() => {});
  }, [bk?.name, bk?.type, entry?.name, entry?.type]); // eslint-disable-line react-hooks/exhaustive-deps

  const st = trip && tripState(trip, today);
  const extra = trip && {
    id: trip.id, s, budget: trip.budget, before: st.s === 'before', line: tripLine(trip, today),
    per: st.s === 'now' ? { n: tripDays(trip) - st.n + 1, text: '每日可用' } : null,
    list: s.list.map((t) => ({ t, date: localDate(t.occurred_at), icon: categoryIcon(data.tree, t.category_id), v: twdOf(t) * (t.refund_of ? -1 : 1), title: t.note || data.tree.byId.get(t.category_id)?.name || '花費', sub: `${b ? '個人 · ' : ''}${data.accById.get(t.account_id)?.name ?? ''}` })),
    stats: <TripStats s={s} data={data} foId={foId} today={today} shared={!!b} />,
  };
  const own = trip && ((id, date) => { if (date < trip.from || date > trip.to) actions.updateSettings({ trips: readTrips(data.settings).map((x) => (x.id === trip.id ? { ...x, add: [...(x.add ?? []), id] } : x)) }).catch(() => {}); });
  const setMe = async (id, name) => {
    await actions.patchBook(token, { me: id, ...(bk ? { name: bk.name, ...(bk.type ? { type: bk.type } : {}) } : {}) });
    if (name && !data.settings.splitName) await actions.updateSettings({ splitName: name });
  };
  /** 自己的旅行第一次邀請朋友：這時候才開共用的那份 */
  const firstInvite = async () => {
    if (!canShareOf(backend, user)) { toast('登入後即可邀請朋友一起分帳'); return; }
    const my = data.settings.splitName || (await prompt('你的名字', { ok: '下一步', placeholder: '顯示給其他成員' }))?.trim().slice(0, 20);
    if (!my) return;
    let r; if (!(await run(async () => {
      r = await createBook(backend.split, { name: trip.name, me: my, type: 'trip', from: trip.from, to: trip.to });
      await actions.updateSettings({ splitName: my, splitBooks: [...(data.settings.splitBooks ?? []), { token: r.token, me: r.me, name: trip.name, type: 'trip', rec: [], auto: true }], trips: readTrips(data.settings).map((t) => (t.id === trip.id ? { ...t, book: r.token } : t)) });
    }))) return;
    await shareBook(r.token, trip.name, toast);
  };
  const remove = async () => {
    const name = trip?.name ?? bk?.name ?? entry?.name ?? '群組';
    const n = ready ? await b.reload().catch(() => 2) : b ? 2 : 1; // 剛好有人加入也算進去；讀不到就當作還有別人
    const others = n > 1;
    if (!(await confirm(`刪除「${name}」？${others ? '僅從你的清單移除，其他成員仍可使用。' : ''}已記入你帳目的紀錄會保留。`, { ok: '刪除', danger: true }))) return;
    await run(async () => {
      const wipe = ready && !others ? b.wipe : null;
      back('people');
      if (token) await actions.removeBook(token);
      if (trip) await actions.updateSettings({ trips: readTrips(data.settings).filter((t) => t.id !== trip.id) });
      await wipe?.().catch(() => {});
    }, '已刪除');
  };
  const settings = {
    onMissing: remove,
    render: ({ close, members }) => <SettingsSheet b={b} token={token} entry={entry} trip={trip} onMembers={members} onPick={trip ? () => { close(); setPick(true); } : null} onDelete={trip || entry ? remove : null} onClose={close} />,
  };
  return (
    <>
      <GroupView b={b} api={backend.split} token={token} me={me} setMe={setMe} ledger={ledger} trip={extra} title={trip?.name ?? bk?.name ?? entry?.name} onBack={() => back('people')}
        settings={settings} own={own || undefined} onInvite={b ? undefined : firstInvite} onAddSolo={() => openEntry({})} onTxn={(t) => openEntry({ original: t })} joinName={data.settings.splitName} />
      {pick && <PickSheet trip={trip} start={st.s === 'before' ? 'out' : 'in'} links={links} onClose={() => setPick(false)} />}
    </>
  );
}
function Shared({ trip, token }) {
  const { backend } = useLedger();
  return <Detail trip={trip} token={token} b={useBook(backend.split, token)} ledger={useSplitLedger(token)} />;
}

/** #trips/<旅行> 和 #split/<邀請碼> 都到這裡：同一個群組只有一個樣子 */
export default function GroupPage({ id = null, token = null }) {
  const { data, backend, user } = useLedger();
  const trips = readTrips(data.settings);
  const trip = (id ? trips.find((t) => t.id === id) : trips.find((t) => t.book === token)) ?? null;
  const tk = token ?? trip?.book ?? null;
  const gone = (text) => <Page title="群組" onBack={() => back('people')}><Empty pose="a_sad_1" title={text} /></Page>;
  if (id && !trip) return gone('找不到此群組');
  if (!canShareOf(backend, user)) return trip ? <Detail trip={trip} /> : gone('登入後即可多人分帳');
  if (tk && !isToken(tk)) return gone('連結無效');
  return tk ? <Shared key={tk} trip={trip} token={tk} /> : <Detail trip={trip} />;
}
