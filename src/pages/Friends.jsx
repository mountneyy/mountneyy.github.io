// 應收款：「應收款」帳戶按人分，誰還欠多少、哪幾筆；收回時一鍵記還款
import { useMemo, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Icon, Section, Tile, go, useUI } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { fmt } from '../lib/money.js';
import { friendBalances } from '../lib/friends.js';
import { readTrips } from '../lib/trips.js';

/** 誰欠我、我欠誰（「跟別人的錢」頁的一段）。旅行和分帳本的在那邊結，點了直接過去 */
export function FriendCards() {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [open, setOpen] = useState(null);
  const [showDone, setShowDone] = useState(false);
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
          <b>{p.name}</b>
          <span className="small muted">{p.noName ? '沒寫名字' : `${p.open} 筆未還${p.last ? ` · 最近 ${p.last.slice(5, 10).replace('-', '/')}` : ''}`}</span>
        </span>
        <b className={`num ${p.balance < 0 ? 'expense' : 'income'}`}>{fmt(p.balance)}</b>
        <Icon name="chev" className={`chev ${open === k ? 'up' : 'down'}`} />
      </button>
      {p.balance > 0 && <button className="btn small primary" onClick={() => collect(p)}>收回 {fmt(p.balance)}</button>}
      {p.balance < 0 && <button className="btn small" onClick={() => payBack(p)}>你欠 {fmt(-p.balance)}，記一筆還款</button>}
      {open === k && <TxnList txns={p.txns} accountId={fo.id} dayTotals={false} />}
    </div>
    );
  };

  if (!people.length) return null;
  return (
    <Section title="還沒還的">
      <div className="stack">
        {owing.length ? owing.map(card) : <div className="card small muted center">大家都還清了</div>}
        {people.some((p) => p.noName && Math.abs(p.balance) >= 0.005) && (
          <p className="small muted" style={{ padding: '0 4px', margin: 0 }}>沒寫名字的每筆分開列。要歸到某個人：展開點那筆，在「誰」填上名字。</p>
        )}
        {done.length > 0 && <button className="link small" style={{ justifySelf: 'start' }} onClick={() => setShowDone(!showDone)}>{showDone ? '收起' : '顯示'}已還清的（{done.length}）</button>}
        {showDone && done.map(card)}
      </div>
    </Section>
  );
}
