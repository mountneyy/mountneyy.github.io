// 應收款：「應收款」帳戶按人分，誰還欠多少、哪幾筆；收回時一鍵記還款
import { useMemo, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Field, Icon, Section, Sheet, Tile, go, useAction, useUI } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { localDate } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { NO_NAME, friendBalances } from '../lib/friends.js';
import { readTrips } from '../lib/trips.js';

/** 誰欠我、我欠誰（「分帳與欠款」頁的一段）。旅行和分帳本的在那邊結，點了直接過去 */
export function FriendCards() {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [open, setOpen] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [naming, setNaming] = useState(null);
  const fo = data.friendsOwe;
  const people = useMemo(() => (fo ? friendBalances(data.transactions, fo.id) : []), [data.transactions, fo]);
  if (!fo) return null;

  const owing = people.filter((p) => Math.abs(p.balance) >= 0.005);
  const done = people.filter((p) => Math.abs(p.balance) < 0.005);
  function collect(p) {
    const to = [remember.get('lastAccount'), data.settings.defaultAccountId].find((id) => id && id !== fo.id && data.accById.get(id) && !data.accById.get(id).hidden);
    openEntry({
      initial: {
        type: 'transfer', account_id: fo.id, to_account_id: to ?? null, amount: Math.max(0, p.balance),
        counterparty: p.noName ? '' : p.name, note: p.noName ? `${p.name.split(' · ')[0]} 還款` : `${p.name} 還款`,
      },
    });
  }

  function payBack(p) {
    const from = [remember.get('lastAccount'), data.settings.defaultAccountId].find((id) => id && id !== fo.id && data.accById.get(id) && !data.accById.get(id).hidden);
    openEntry({
      initial: {
        type: 'transfer', account_id: from ?? null, to_account_id: fo.id, amount: -p.balance,
        counterparty: p.noName ? '' : p.name, note: p.noName ? '還款' : `還 ${p.name}`,
      },
    });
  }

  const bookOf = (p) => !p.noName && (data.settings.splitBooks ?? []).find((b) => b.name === p.name);
  const card = (p) => {
    const k = p.key ?? p.name;
    const book = bookOf(p);
    if (book) {
      const trip = readTrips(data.settings).find((t) => t.book === book.token);
      return (
        <div key={k} className="list"><button type="button" className="item" onClick={() => (trip ? go('trips', trip.id) : go('split', book.token))}>
          <Tile name={trip ? 'plane' : 'people'} round size={40} />
          <div className="main"><div className="title">{p.name}</div><div className="sub">{p.balance > 0 ? '還沒收' : '還沒給'}，點進去看是誰</div></div>
          <b className={`num ${p.balance < 0 ? 'expense' : 'income'}`}>{fmt(Math.abs(p.balance))}</b><Icon name="chev" className="chev" />
        </button></div>
      );
    }
    return (
    <div key={k} className="card friend">
      <button type="button" className="friend-head" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
        <Tile name="people" round size={40} />
        <span className="grow">
          <b>{p.noName ? p.name === NO_NAME ? '你欠別人' : p.name.replace(/ · [\d/]+$/, '') : p.name}</b>
          <span className="small muted">{p.noName ? (p.name.match(/ · ([\d/]+)$/)?.[1] ?? localDate(p.last).slice(5).replace('-', '/')) : `${p.open} 筆未還${p.last ? ` · 最近 ${localDate(p.last).slice(5).replace('-', '/')}` : ''}`}</span>
        </span>
        <b className={`num ${p.balance < 0 ? 'expense' : 'income'}`}>{fmt(p.balance)}</b>
        <Icon name="chev" className={`chev ${open === k ? 'up' : 'down'}`} />
      </button>
      {p.balance !== 0 && <div className="friend-acts">
        {p.noName && <button className="btn small" onClick={() => setNaming(p)}>是誰？</button>}
        {p.balance > 0 && <button className="btn small primary" onClick={() => collect(p)}>收回 {fmt(p.balance)}</button>}
        {p.balance < 0 && <button className="btn small primary" onClick={() => payBack(p)}>還 {fmt(-p.balance)}</button>}
      </div>}
      {open === k && <TxnList txns={p.txns} accountId={fo.id} dayTotals={false} />}
    </div>
    );
  };

  if (!people.length) return null;
  return (
    <Section title="欠款">
      <div className="stack">
        {owing.length ? owing.map(card) : <div className="card small muted center">大家都還清了</div>}
        {done.length > 0 && <button className="link small" style={{ justifySelf: 'start' }} onClick={() => setShowDone(!showDone)}>{showDone ? '收起' : '顯示'}已還清的（{done.length}）</button>}
        {showDone && done.map(card)}
      </div>
      {naming && <NameSheet p={naming} known={people.filter((x) => !x.noName && !bookOf(x)).map((x) => x.name)} onClose={() => setNaming(null)} />}
    </Section>
  );
}

/** 幫沒寫對象的代墊補上名字，之後就算在那個人底下 */
function NameSheet({ p, known, onClose }) {
  const { actions } = useLedger();
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  const save = (who) => run(async () => { await actions.nameFriend(p.txns, who); onClose(); }, '改好了');
  return (
    <Sheet title="是誰？" onClose={onClose} onSave={() => save(name)} saving={busy}>
      <div className="form">
        <Field label="名字"><input className="input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {known.length > 0 && <div className="chips wrap">{known.slice(0, 12).map((n) => <button key={n} type="button" className="chip" disabled={busy} onClick={() => save(n)}>{n}</button>)}</div>}
      </div>
    </Sheet>
  );
}
