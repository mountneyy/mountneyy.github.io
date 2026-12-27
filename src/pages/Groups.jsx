// 分帳群組：旅行、室友一起花的錢，誰付了、怎麼分、最後誰給誰多少
import { useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Item, Page, Section, Sheet, Tile, back, go, useAction, useUI } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { ME, groupNets, settleSuggestions } from '../lib/groups.js';
import { splitShares } from '../lib/ledger.js';
import { fmt, round2 } from '../lib/money.js';
import { CURRENCIES, SplitBookView, createBook } from './SplitBook.jsx';
import { isToken } from '../lib/splitbook.js';
import { TripSheet, useTripRows } from './Trips.jsx';
import { FriendCards } from './Friends.jsx';
import { readTrips } from '../lib/trips.js';
import { useSplitLedger } from '../ui/useSplitLedger.jsx';
import { todayStr } from '../lib/dates.js';

const groupsOf = (data) => data.settings.splitGroups ?? [];
const num = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null; };

function myLine(v) {
  if (v > 0.005) return { text: `大家欠你 ${fmt(v)}`, cls: 'income' };
  if (v < -0.005) return { text: `你欠 ${fmt(-v)}`, cls: 'expense' };
  return { text: '已結清', cls: 'muted' };
}

/** 分帳與欠款：旅行、一起記的分帳本、誰還沒還，都在這一頁 */
export default function People() {
  const { data, backend, user } = useLedger();
  const { openEntry } = useUI();
  const [sheet, setSheet] = useState(null);
  const once = () => { setSheet(null); openEntry({ initial: { type: 'expense', split: true } }); };
  const groups = groupsOf(data);
  const trips = useTripRows();
  const tripBooks = new Set(readTrips(data.settings).map((t) => t.book).filter(Boolean));
  const books = (data.settings.splitBooks ?? []).filter((b) => !tripBooks.has(b.token));
  const shared = !!backend.split && !user.demo;
  const fo = data.friendsOwe; const bal = fo ? data.balances.get(fo.id) ?? 0 : 0;
  const empty = !trips.length && !books.length && !groups.length && !data.transactions.some((t) => t.account_id === fo?.id || t.to_account_id === fo?.id);
  const close = () => setSheet(null);
  return (
    <Page title="分帳與欠款" onBack={() => back('more')} right={<button className="iconbtn" aria-label="新增" onClick={() => setSheet('add')}><Icon name="plus" /></button>}>
      {empty ? (
        <Empty pose="a_walk_1" title="一起花的錢記這裡" action={<button type="button" className="btn primary" onClick={() => setSheet('add')}>開始</button>}>出去玩、和室友分攤，或是幫人先付的，最後會算好誰要給誰</Empty>
      ) : (
        <>
          {fo && Math.abs(bal) >= 0.005 && <div className="card bill-hero"><span className="small muted">{bal > 0 ? '全部算起來，別人要給你' : '全部算起來，你要給別人'}</span><b className={`num ${bal > 0 ? 'income' : 'expense'}`}>{fmt(Math.abs(bal))}</b></div>}
          <button type="button" className="btn primary block" onClick={once}><Icon name="plus" className="chev" />記一筆分帳</button>
          <FriendCards />
          {trips.length > 0 && <Section title="旅行"><div className="list">{trips.map((t) => <Item key={t.id} left={<Tile name="plane" />} title={t.name} sub={t.sub} value={<span className="num">{fmt(t.total)}</span>} onClick={() => go('trips', t.id)} />)}</div></Section>}
          {(books.length > 0 || groups.length > 0) && (
            <Section title="分帳本">
              <div className="list">
                {books.map((b) => <Item key={b.token} left={<Tile name="people" />} title={b.name || '分帳本'} sub={b.me ? '大家一起記' : '還沒選你是誰'} onClick={() => go('split', b.token)} />)}
                {groups.map((g) => { const l = myLine(groupNets(g)[ME] ?? 0); return <Item key={g.id} left={<Tile name="people" />} title={g.name} sub={`${g.members.length} 人 · 自己記`} value={<span className={`small ${l.cls}`}>{l.text}</span>} onClick={() => go('group', g.id)} />; })}
              </div>
            </Section>
          )}
        </>
      )}
      {sheet === 'add' && (
        <Sheet title="要記什麼" onClose={close}>
          <div className="list">
            <Item left={<Tile name="receipt" />} title="這次一起花的" sub="吃飯、買東西，誰先付都能記" onClick={once} />
            <Item left={<Tile name="plane" />} title="旅行" sub={shared ? '看整趟花多少，也能一起分' : '看整趟花了多少'} onClick={() => setSheet('trip')} />
            {shared && <Item left={<Tile name="people" />} title="分帳本" sub="室友水電、常一起吃飯" onClick={() => setSheet('new')} />}
            {shared && <Item left={<Tile name="download" />} title="朋友傳連結給我" sub="加入他們的分帳" onClick={() => setSheet('join')} />}
          </div>
        </Sheet>
      )}
      {sheet === 'trip' && <TripSheet onClose={close} />}
      {sheet === 'new' && <NewBookSheet onClose={close} />}
      {sheet === 'join' && <JoinSheet onClose={close} />}
    </Page>
  );
}

function NewBookSheet({ onClose }) {
  const { backend, data, actions } = useLedger();
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  const [me, setMe] = useState('');
  const [currency, setCurrency] = useState('TWD');
  const save = () => run(async () => {
    if (!name.trim()) throw new Error('請填分帳本名稱');
    if (!me.trim()) throw new Error('請填你在這本裡的名字');
    const r = await createBook(backend.split, { name: name.trim(), currency, me: me.trim() });
    await actions.updateSettings({ splitBooks: [...(data.settings.splitBooks ?? []), { token: r.token, me: r.me, name: name.trim(), rec: [], auto: true }] });
    onClose(); go('split', r.token);
  });
  return (
    <Sheet title="建立分帳本" onClose={onClose} onSave={save} saving={busy} saveLabel="建立">
      <div className="form">
        <Field label="名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="你的名字" hint="其他人會看到這個名字"><input className="input" maxLength={20} value={me} onChange={(e) => setMe(e.target.value)} /></Field>
        <Field label="最後用哪種錢算" hint="每筆還是可以記不同的錢">
          <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        </Field>
      </div>
    </Sheet>
  );
}

function JoinSheet({ onClose }) {
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const join = () => {
    const t = (link.match(/split\/([A-Za-z0-9_-]+)/) ?? [])[1] ?? link.trim();
    if (!isToken(t)) { setErr('這不是分帳本的邀請連結'); return; }
    onClose(); go('split', t);
  };
  return (
    <Sheet title="用連結加入" onClose={onClose} onSave={join} saveLabel="加入">
      <div className="form">
        <Field label="邀請連結" hint={err || '別人傳給你的連結，直接點開也可以'}><input className="input" value={link} placeholder="https://…#split/…" onChange={(e) => setLink(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

/** 登入的人打開分帳本：我是誰、記過哪些存在自己的設定（換手機也在） */
export function SplitRoute({ token }) {
  const { backend, data, actions, user } = useLedger();
  const ledger = useSplitLedger(token);
  const { entry } = ledger;
  const gone = useRef(false); // 刪掉之後，背景更新不能又把它加回來
  const usedByTrip = readTrips(data.settings).some((t) => t.book === token);
  if (!backend.split || user.demo) return <Page title="分帳本" onBack={() => back('people')}><Empty>跟別人一起記要登入才能用。</Empty></Page>;
  if (!isToken(token)) return <Page title="分帳本" onBack={() => back('people')}><Empty>連結不對</Empty></Page>;
  return (
    <SplitBookView
      api={backend.split} token={token} me={entry?.me ?? null}
      setMe={(id) => actions.patchBook(token, { me: id })}
      onBack={() => back('people')}
      listName={entry?.name}
      onDelete={entry && !usedByTrip ? async (wipe) => {
        gone.current = true;
        try { await actions.removeBook(token); } catch (e) { gone.current = false; throw e; }
        await wipe?.().catch(() => {});
        back('people');
      } : undefined}
      onLoaded={(book) => { if (!gone.current && (!entry || entry.name !== book.name)) actions.patchBook(token, { name: book.name }).catch(() => {}); }}
      ledger={ledger}
    />
  );
}

function GroupSheet({ original, onClose }) {
  const { actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [name, setName] = useState(original?.name ?? '');
  const [members, setMembers] = useState(original ? original.members.filter((m) => m !== ME) : ['']);
  const save = () => run(async () => { await actions.saveGroup({ name, members: [ME, ...members] }, original); onClose(); });
  const del = async () => {
    if (!(await confirm(`刪除「${original.name}」？裡面的花費和記進你帳裡的都會一起刪掉。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.deleteGroup(original))) { onClose(); back('people'); }
  };
  return (
    <Sheet title={original ? '分帳本設定' : '建立分帳本'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="成員" hint="「我」已經在裡面了，填其他人的名字">
          <div style={{ display: 'grid', gap: 8 }}>
            {members.map((m, i) => (
              <div key={i} className="row-flex" style={{ gap: 8 }}>
                <input className="input grow" maxLength={20} value={m} placeholder="名字" onChange={(e) => setMembers(members.map((x, k) => (k === i ? e.target.value : x)))} />
                {members.length > 1 && <button type="button" className="iconbtn" aria-label="移除" onClick={() => setMembers(members.filter((_, k) => k !== i))}><Icon name="x" /></button>}
              </div>
            ))}
            <button type="button" className="btn" onClick={() => setMembers([...members, ''])}>＋ 加一個人</button>
          </div>
        </Field>
        {original && <button type="button" className="btn danger block" onClick={del}>刪除分帳本</button>}
      </div>
    </Sheet>
  );
}

export function GroupDetail({ id }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run] = useAction();
  const [sheet, setSheet] = useState(null);
  const g = groupsOf(data).find((x) => x.id === id);
  if (!g) return <Page title="分帳本" onBack={() => back('people')}><Empty>找不到這本分帳本</Empty></Page>;
  const nets = groupNets(g);
  const sugg = settleSuggestions(nets);
  const total = g.expenses.reduce((a, e) => a + Number(e.amount), 0);
  const myShare = g.expenses.reduce((a, e) => a + Number(e.shares?.[ME] ?? 0), 0);
  const l = myLine(nets[ME] ?? 0);
  const expenses = [...g.expenses].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <Page title={g.name} onBack={() => back('people')} right={<button className="link" onClick={() => setSheet({ type: 'group' })}>設定</button>}>
      <div className="card hero">
        <div>
          <div className="label">你的狀況</div>
          <div className={`big num ${l.cls}`}>{l.text}</div>
          <div className="small muted">總花費 {fmt(total)} · 你的部分 {fmt(myShare)}</div>
        </div>
      </div>
      <button className="btn primary block" onClick={() => setSheet({ type: 'exp' })}>＋ 記一筆花費</button>

      <Section title="結算">
        {sugg.length ? (
          <div className="list">
            {sugg.map((s, i) => (
              <div key={i} className="item">
                <div className="main"><div className="title">{s.from} → {s.to}</div></div>
                <b className="num">{fmt(s.amount)}</b>
                <button className="btn small" onClick={() => setSheet({ type: 'settle', s })}>已付</button>
              </div>
            ))}
          </div>
        ) : <div className="card small muted">大家都結清了</div>}
        <div className="small muted" style={{ padding: '6px 4px 0' }}>
          {g.members.map((m) => `${m} ${nets[m] > 0.005 ? '+' : ''}${fmt(nets[m] ?? 0)}`).join('　')}
        </div>
      </Section>

      <Section title={`花費（${g.expenses.length}）`}>
        {expenses.length ? (
          <div className="list">
            {expenses.map((e) => (
              <button key={e.id} type="button" className="item" onClick={() => setSheet({ type: 'exp', e })}>
                <div className="main"><div className="title">{e.desc}</div>
                  <div className="sub">{e.date.slice(5).replace('-', '/')} · {e.payer}付 · {Object.keys(e.shares).length} 人分</div></div>
                <div className="value"><b className="num">{fmt(e.amount)}</b>{e.shares[ME] ? <div className="small muted">你 {fmt(e.shares[ME])}</div> : null}</div>
              </button>
            ))}
          </div>
        ) : <div className="card small muted">還沒有花費，按上面的「記一筆花費」。</div>}
      </Section>

      {(g.settles ?? []).length > 0 && (
        <Section title="還款紀錄">
          <div className="list">
            {[...g.settles].reverse().map((s) => (
              <button key={s.id} type="button" className="item" onClick={async () => {
                if (await confirm(`刪除「${s.from} → ${s.to} ${fmt(s.amount)}」這筆還款？`, { ok: '刪除', danger: true })) run(() => actions.deleteGroupSettle(g.id, s));
              }}>
                <div className="main"><div className="title">{s.from} → {s.to}</div><div className="sub">{s.date.slice(5).replace('-', '/')}</div></div>
                <b className="num">{fmt(s.amount)}</b>
              </button>
            ))}
          </div>
        </Section>
      )}

      {sheet?.type === 'group' && <GroupSheet original={g} onClose={() => setSheet(null)} />}
      {sheet?.type === 'exp' && <ExpenseSheet group={g} original={sheet.e} onClose={() => setSheet(null)} />}
      {sheet?.type === 'settle' && <SettleSheet group={g} s={sheet.s} onClose={() => setSheet(null)} />}
    </Page>
  );
}

function ExpenseSheet({ group, original, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [desc, setDesc] = useState(original?.desc ?? '');
  const [amount, setAmount] = useState(original ? String(original.amount) : '');
  const [date, setDate] = useState(original?.date ?? todayStr());
  const [payer, setPayer] = useState(original?.payer ?? ME);
  const [who, setWho] = useState(() => new Set(original ? Object.keys(original.shares) : group.members));
  const [fixed, setFixed] = useState(() => (original ? Object.fromEntries(Object.entries(original.shares).map(([k, v]) => [k, String(v)])) : {}));
  const [custom, setCustom] = useState(!!original && new Set(Object.values(original.shares).map(String)).size > 1);
  // 記帳用：我付的從哪個帳戶、我那份記什麼分類（從原本的交易帶回來）
  const mineTxn = original && data.transactions.find((t) => t.group_id === original.id && t.type === 'expense');
  const payTxn = original && data.transactions.find((t) => t.group_id === original.id && t.account_id !== data.friendsOwe?.id);
  const [accountId, setAccountId] = useState(payTxn?.account_id ?? data.settings.defaultAccountId ?? null);
  const [categoryId, setCategoryId] = useState(mineTxn?.category_id ?? null);

  const list = group.members.filter((m) => who.has(m));
  const total = num(amount) ?? 0;
  const shares = splitShares(total, list.map((m) => (custom ? num(fixed[m]) : null)));
  const shareOf = Object.fromEntries(list.map((m, i) => [m, round2(shares[i])]));
  const mine = shareOf[ME] ?? 0;

  const save = () => run(async () => {
    await actions.saveGroupExpense(group.id, { desc, amount, date, payer, shares: shareOf }, { accountId, categoryId }, original);
    onClose();
  });
  const del = async () => {
    if (await confirm(`刪除「${original.desc}」？`, { ok: '刪除', danger: true }) && await run(() => actions.deleteGroupExpense(group.id, original))) onClose();
  };
  const toggle = (m) => setWho((s) => { const n = new Set(s); if (n.has(m)) n.delete(m); else n.add(m); return n; });

  return (
    <Sheet title={original ? '修改花費' : '記一筆花費'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="買了什麼"><input className="input" maxLength={60} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        <Field label="總額"><input className="input num" inputMode="decimal" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="日期"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="誰付的">
          <div className="chips">{group.members.map((m) => <button key={m} type="button" className="chip" aria-pressed={payer === m} onClick={() => setPayer(m)}>{m}</button>)}</div>
        </Field>
        <Field label="誰要分" hint={custom ? '每個人填自己的金額，沒填的人平分剩下的' : '平分'}>
          <div className="list">
            {group.members.map((m) => (
              <div key={m} className="item">
                <label className="row-flex grow" style={{ gap: 10 }}>
                  <input type="checkbox" checked={who.has(m)} onChange={() => toggle(m)} /><span>{m}</span>
                </label>
                {who.has(m) && (custom
                  ? <input className="input num" style={{ width: 110 }} inputMode="decimal" value={fixed[m] ?? ''} placeholder={fmt(shareOf[m] ?? 0)} onChange={(e) => setFixed({ ...fixed, [m]: e.target.value })} />
                  : <span className="num muted">{fmt(shareOf[m] ?? 0)}</span>)}
              </div>
            ))}
          </div>
          <button type="button" className="link small" onClick={() => setCustom(!custom)}>{custom ? '改回平分' : '每個人金額不一樣？'}</button>
        </Field>
        {payer === ME && (
          <Field label="你用哪個帳戶付的"><AccountSelect value={accountId} onChange={setAccountId} filter={(a) => a.id !== data.friendsOwe?.id} /></Field>
        )}
        {mine > 0 && (
          <Field label={`你的部分 ${fmt(mine)} 記到哪個分類`}><CategoryButton kind="expense" value={categoryId} onChange={setCategoryId} /></Field>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          {payer === ME
            ? `記帳：你的支出 ${fmt(mine)}${total - mine > 0.005 ? `，${fmt(total - mine)} 記到應收款「${group.name}」` : ''}。`
            : mine > 0 ? `記帳：你的支出 ${fmt(mine)}，同時記成你欠「${group.name}」。` : '這筆跟你無關，不會記進你的帳。'}
        </p>
        {original && <button type="button" className="btn danger block" onClick={del}>刪除這筆</button>}
      </div>
    </Sheet>
  );
}

function SettleSheet({ group, s, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const [amount, setAmount] = useState(String(s.amount));
  const [accountId, setAccountId] = useState(data.settings.defaultAccountId ?? null);
  const withMe = s.from === ME || s.to === ME;
  const save = () => run(async () => { await actions.settleGroup(group.id, { from: s.from, to: s.to, amount }, accountId); onClose(); });
  return (
    <Sheet title="記一筆還款" onClose={onClose} onSave={save} saving={busy} saveLabel="記好">
      <div className="form">
        <div className="card center"><b>{s.from} → {s.to}</b></div>
        <Field label="金額"><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {withMe && (
          <Field label={s.from === ME ? '你從哪個帳戶付' : '收到哪個帳戶'}><AccountSelect value={accountId} onChange={setAccountId} filter={(a) => a.id !== data.friendsOwe?.id} /></Field>
        )}
        <p className="small muted" style={{ margin: 0 }}>{withMe ? '會記一筆轉帳，應收款裡這本的金額跟著變。' : '跟你無關，只記在這本裡。'}</p>
      </div>
    </Sheet>
  );
}
