// 應收款：「應收款」帳戶按人分，誰還欠多少、哪幾筆；收回時一鍵記還款
import { useMemo, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Empty, Icon, Page, Tile, back, useUI } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { fmt } from '../lib/money.js';
import { friendBalances } from '../lib/friends.js';

export default function Friends() {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [open, setOpen] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const fo = data.friendsOwe;
  const people = useMemo(() => (fo ? friendBalances(data.transactions, fo.id) : []), [data.transactions, fo]);
  if (!fo) return <Page title="應收款" onBack={() => back('more')}><Empty>找不到「應收款」帳戶</Empty></Page>;

  const owing = people.filter((p) => Math.abs(p.balance) >= 0.005);
  const done = people.filter((p) => Math.abs(p.balance) < 0.005);
  const total = owing.reduce((x, p) => x + Math.max(0, p.balance), 0);
  const owe = owing.reduce((x, p) => x + Math.max(0, -p.balance), 0);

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

  const card = (p) => {
    const k = p.key ?? p.name;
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

  return (
    <Page title="應收款" onBack={() => back('more')}>
      <div className="card hero">
        <div>
          <div className="label">應收總額</div>
          <div className="big num income">{fmt(total)}</div>
          <div className="small muted">{owing.filter((p) => !p.noName).length} 個人{owing.some((p) => p.noName) ? ` · ${owing.filter((p) => p.noName).length} 筆沒寫名字` : ''}{owe > 0.005 ? ` · 你欠別人 ${fmt(owe)}` : ''}</div>
        </div>
      </div>
      {owing.length ? owing.map(card) : <Empty pose="hamster_front" title="大家都還清了" />}
      {people.some((p) => p.noName && Math.abs(p.balance) >= 0.005) && (
        <p className="small muted" style={{ padding: '0 4px' }}>沒寫名字的每筆分開列。要歸到某個人：展開點那筆，在「誰」填上名字。</p>
      )}
      {done.length > 0 && (
        <>
          <button className="link small" onClick={() => setShowDone(!showDone)}>{showDone ? '收起' : '顯示'}已還清的（{done.length}）</button>
          {showDone && done.map(card)}
        </>
      )}
    </Page>
  );
}
