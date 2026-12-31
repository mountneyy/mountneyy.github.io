// 應收款：「應收款」帳戶按人分，誰還欠多少、哪幾筆；收回時一鍵記還款
import { useMemo, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Field, Icon, Section, Sheet, Tile, go, useAction } from '../ui/kit.jsx';
import { AccountSelect } from '../ui/pickers.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { localDate } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { NO_NAME, friendBalances } from '../lib/friends.js';
import { readTrips } from '../lib/trips.js';

/** 誰欠我、我欠誰（「分帳與欠款」頁的一段）。旅行和分帳本的在那邊結，點了直接過去 */
export function FriendCards() {
  const { data } = useLedger();
  const [open, setOpen] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [naming, setNaming] = useState(null);
  const [settle, setSettle] = useState(null);
  const fo = data.friendsOwe;
  const people = useMemo(() => (fo ? friendBalances(data.transactions, fo.id) : []), [data.transactions, fo]);
  if (!fo) return null;

  const owing = people.filter((p) => Math.abs(p.balance) >= 0.005);
  const theirs = owing.filter((p) => p.balance > 0); const mine = owing.filter((p) => p.balance < 0);
  const done = people.filter((p) => Math.abs(p.balance) < 0.005);
  const bookOf = (p) => !p.noName && (data.settings.splitBooks ?? []).find((b) => b.name === p.name);
  const card = (p) => {
    const k = p.key ?? p.name;
    const book = bookOf(p);
    if (book) {
      const trip = readTrips(data.settings).find((t) => t.book === book.token);
      return (
        <div key={k} className="list"><button type="button" className="item" onClick={() => (trip ? go('trips', trip.id) : go('split', book.token))}>
          <Tile name={trip ? 'plane' : 'people'} round size={40} />
          <div className="main"><div className="title">{p.name}</div><div className="sub">{p.balance > 0 ? '待收款' : '待還款'}</div></div>
          <b className={`num ${p.balance < 0 ? 'expense' : 'income'}`}>{fmt(Math.abs(p.balance))}</b><Icon name="chev" className="chev" />
        </button></div>
      );
    }
    return (
    <div key={k} className="card friend">
      <button type="button" className="friend-head" aria-expanded={open === k} onClick={() => setOpen(open === k ? null : k)}>
        <Tile name="people" round size={40} />
        <span className="grow">
          <b>{p.noName ? p.name === NO_NAME ? '未指定對象' : p.name.replace(/ · [\d/]+$/, '') : p.name}</b>
          <span className="small muted">{p.noName ? (p.name.match(/ · ([\d/]+)$/)?.[1] ?? localDate(p.last).slice(5).replace('-', '/')) : [p.open > 0 && `${p.open} 筆未還`, p.last && `最近 ${localDate(p.last).slice(5).replace('-', '/')}`].filter(Boolean).join(' · ')}</span>
        </span>
        <b className={`num ${p.balance < 0 ? 'expense' : 'income'}`}>{fmt(Math.abs(p.balance))}</b>
        <Icon name="chev" className={`chev ${open === k ? 'up' : 'down'}`} />
      </button>
      {p.balance !== 0 && <div className="friend-acts">
        {p.noName && p.name !== NO_NAME && <button className="btn small" onClick={() => setNaming(p)}>指定對象</button>}
        {p.balance > 0 && <button className="btn small primary" onClick={() => setSettle(p)}>收款</button>}
        {p.balance < 0 && <button className="btn small primary" onClick={() => setSettle(p)}>還款</button>}
      </div>}
      {open === k && <TxnList txns={p.txns} accountId={fo.id} dayTotals={false} />}
    </div>
    );
  };

  if (!people.length) return null;
  return (
    <>
      {theirs.length > 0 && <Section title="待收款"><div className="stack">{theirs.map(card)}</div></Section>}
      {mine.length > 0 && <Section title="待還款"><div className="stack">{mine.map(card)}</div></Section>}
      <div className="stack">
        {!owing.length && <div className="card small muted center">目前沒有待收或待還款項</div>}
        {done.length > 0 && <button className="link small" style={{ justifySelf: 'start' }} onClick={() => setShowDone(!showDone)}>{showDone ? '收起' : '顯示'}已結清（{done.length}）</button>}
        {showDone && done.map(card)}
      </div>
      {naming && <NameSheet p={naming} known={people.filter((x) => !x.noName && !bookOf(x)).map((x) => x.name)} onClose={() => setNaming(null)} />}
      {settle && <SettleSheet p={settle} onClose={() => setSettle(null)} />}
    </>
  );
}

/** 幫沒寫對象的代墊補上名字，之後就算在那個人底下 */
function NameSheet({ p, known, onClose }) {
  const { actions } = useLedger();
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  const save = (who) => run(async () => { await actions.nameFriend(p.txns, who); onClose(); }, '已更新');
  return (
    <Sheet title="指定對象" onClose={onClose} onSave={() => save(name)} saving={busy}>
      <div className="form">
        <Field label="名字"><input className="input" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {known.length > 0 && <div className="chips wrap">{known.slice(0, 12).map((n) => <button key={n} type="button" className="chip" disabled={busy} onClick={() => save(n)}>{n}</button>)}</div>}
      </div>
    </Sheet>
  );
}

/** 還錢：填多少、進（出）哪個帳戶就好 */
function SettleSheet({ p, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const got = p.balance > 0; const owe = Math.abs(p.balance); const name = p.noName ? '' : p.name;
  const usable = (a) => a.currency === 'TWD' && !['friends_owe', 'brokerage', 'asset', ...(got ? ['credit_card'] : [])].includes(a.type);
  const [amount, setAmount] = useState(String(owe));
  const [acc, setAcc] = useState(() => {
    const ok = (id) => { const a = id && data.accById.get(id); return a && !a.hidden && usable(a) ? id : null; };
    return ok(remember.get('lastBack')) ?? ok(remember.get('lastAccount')) ?? ok(data.settings.defaultAccountId) ?? data.accounts.find((a) => !a.hidden && usable(a))?.id ?? null;
  });
  const n = Number(amount);
  const save = () => run(async () => {
    if (!(n > 0)) throw new Error('請輸入金額');
    if (!acc) throw new Error('請選擇帳戶');
    const fo = data.friendsOwe.id; const what = name || p.name.replace(/ · [\d/]+$/, '').replace(NO_NAME, '');
    await actions.saveTxn({
      type: 'transfer', account_id: got ? fo : acc, to_account_id: got ? acc : fo, amount: n, to_amount: n, fx_rate: 1, to_fx_rate: 1, occurred_at: new Date().toISOString(),
      counterparty: name || null, note: got ? `${what} 還款` : what ? `還 ${what}` : '還款',
    });
    remember.set('lastBack', acc); onClose();
  }, n < owe - 0.005 ? `已記錄，尚餘 ${fmt(owe - n)}` : '已結清');
  return (
    <Sheet title={got ? `收款${name ? `：${name}` : ''}` : `還款${name ? `：${name}` : ''}`} onClose={onClose} onSave={save} saving={busy} saveLabel="確認">
      <div className="form">
        <Field label="金額" hint={n > 0 && n < owe - 0.005 ? `尚餘 ${fmt(owe - n)}` : undefined}><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} onFocus={(e) => e.target.select()} /></Field>
        <Field label={got ? '入帳帳戶' : '付款帳戶'}><AccountSelect value={acc} filter={usable} onChange={setAcc} /></Field>
      </div>
    </Sheet>
  );
}
