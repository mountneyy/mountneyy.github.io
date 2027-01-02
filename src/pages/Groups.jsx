// 分帳首頁（群組、個人），和很早以前只有自己看得到的群組
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Group, Icon, Item, Page, Section, Seg, Sheet, Tile, back, go, useAction, useUI } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { ME, groupNets, settleSuggestions } from '../lib/groups.js';
import { groupList, oweText, splitOwes, typeOf } from '../lib/grouplist.js';
import { friendBalances } from '../lib/friends.js';
import { splitShares } from '../lib/ledger.js';
import { fmt, round2 } from '../lib/money.js';
import { JoinSheet, NewGroupSheet } from './Group.jsx';
import { tripLine } from '../lib/trips.js';
import { FriendCards } from './Friends.jsx';
import { todayStr } from '../lib/dates.js';

const groupsOf = (data) => data.settings.splitGroups ?? [];
const num = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null; };

function myLine(v) {
  if (v > 0.005) return { text: `${oweText(v)} ${fmt(v)}`, cls: 'income' };
  if (v < -0.005) return { text: `${oweText(v)} ${fmt(-v)}`, cls: 'expense' };
  return { text: '已結清', cls: 'muted' };
}

let lastTab = null; // 從群組頁回來時停在原本那一邊

/** 分帳：先分「群組」（旅行、室友、聚會）和「個人」（單筆代墊、誰還沒還） */
export default function People() {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [sheet, setSheet] = useState(null);
  const today = todayStr(); const fo = data.friendsOwe;
  const groups = useMemo(() => groupList(data.settings, today), [data.settings, today]);
  const people = useMemo(() => (fo ? friendBalances(data.transactions, fo.id) : []), [data.transactions, fo]);
  const { byGroup, persons } = useMemo(() => splitOwes(people, groups), [people, groups]);
  const open = persons.filter((p) => Math.abs(p.balance) >= 0.005);
  const [picked, setTabState] = useState(lastTab);
  const tab = picked ?? (!groups.length && persons.length ? 'person' : 'group'); // 沒選過：哪邊有東西就看哪邊
  const setTab = (v) => { lastTab = v; setTabState(v); };
  const once = () => openEntry({ initial: { type: 'expense', split: true } });
  // 應收款的期初餘額（匯入時填的）：沒有對象，但總額要算進去
  const base = fo ? round2((data.balances.get(fo.id) ?? 0) - people.reduce((a, p) => a + p.balance, 0)) : 0;
  const all = [...[...byGroup].filter(([id]) => people.some((p) => p.name === groups.find((g) => g.id === id)?.owe)).map(([, v]) => v), ...persons.map((p) => p.balance), base];
  const get = all.filter((v) => v > 0).reduce((a, v) => a + v, 0); const give = -all.filter((v) => v < 0).reduce((a, v) => a + v, 0);
  const sheets = <>{sheet === 'new' && <NewGroupSheet onClose={() => setSheet(null)} />}{sheet === 'join' && <JoinSheet onClose={() => setSheet(null)} />}</>;
  const joinLink = <button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={() => setSheet('join')}>用朋友的連結加入</button>;

  if (!groups.length && !people.length) return (
    <Page title="分帳" onBack={() => back('more')}>
      <div className="gp-start"><img src="./hamster/a_walk_1.webp" alt="" /><b>一起花的錢，自動算好誰該給誰</b></div>
      <div className="list big">
        <Item left={<Tile name="people" size={46} />} title="建立群組" sub="旅行、室友、聚會，一起記、自動結算" onClick={() => setSheet('new')} />
        <Item left={<Tile name="receipt" size={46} />} title="單筆分帳" sub="一頓飯、代買，記下誰還沒還" onClick={once} />
      </div>
      {joinLink}{sheets}
    </Page>
  );
  const amount = (v) => (Math.abs(v) < 0.005 ? <span className="small muted">已結清</span> : <b className={`num ${v > 0 ? 'income' : 'expense'}`}>{fmt(Math.abs(v))}</b>);
  return (
    <Page title="分帳" onBack={() => back('more')}>
      {(get > 0.005 || give > 0.005) && (
        <div className="card gp-sum">
          <div><span className="small muted">朋友要還我</span><b className={`num ${get > 0.005 ? 'income' : 'muted'}`}>{fmt(get)}</b></div>
          <div><span className="small muted">我要還朋友</span><b className={`num ${give > 0.005 ? 'expense' : 'muted'}`}>{fmt(give)}</b></div>
        </div>
      )}
      <Seg label="分帳類型" value={tab} onChange={setTab} options={[{ value: 'group', label: '群組' }, { value: 'person', label: `個人${open.length ? `（${open.length}）` : ''}` }]} />
      {tab === 'group' ? (
        <>
          {groups.length > 0 ? (
            <div className="list big">
              {groups.map((g) => {
                const v = byGroup.get(g.id);
                const sub = g.trip ? tripLine(g.trip, today) : g.needMe ? '尚未選擇你的名字' : g.local ? `${g.local.members.length} 人 · 只有你看得到` : typeOf(g.type).label;
                return <Item key={g.id} left={<Tile name={typeOf(g.type).icon} size={46} />} title={g.name} sub={sub} value={v == null ? undefined : amount(v)} valueSub={v != null && Math.abs(v) >= 0.005 ? oweText(v) : undefined} onClick={() => go(...g.to)} />;
              })}
            </div>
          ) : <Empty pose="a_walk_1" title="尚無群組">旅行、室友、聚會，朋友點連結就能一起記</Empty>}
          <button type="button" className="btn primary block" onClick={() => setSheet('new')}><Icon name="plus" className="chev" />建立群組</button>
          {joinLink}
        </>
      ) : (
        <>
          <button type="button" className="btn primary block" onClick={once}><Icon name="plus" className="chev" />單筆分帳</button>
          {persons.length > 0 && <FriendCards people={persons} />}
          {Math.abs(base) >= 0.005 && <div className="list"><Item left={<Tile name="wallet" />} title="期初餘額" sub="應收款帳戶建立時的金額" value={amount(base)} onClick={() => go('account', fo.id)} /></div>}
          {!persons.length && Math.abs(base) < 0.005 && <Empty pose="a_idle_1" title="尚無個人分帳">一頓飯、代買、代墊款，記下誰還沒還</Empty>}
        </>
      )}
      {sheets}
    </Page>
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
    if (!(await confirm(`刪除「${original.name}」？其中的花費與相關帳目會一併刪除。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.deleteGroup(original))) { onClose(); back('people'); }
  };
  return (
    <Sheet title={original ? '群組設定' : '建立群組'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Group label="成員" hint="不需填寫自己">
          <div style={{ display: 'grid', gap: 8 }}>
            {members.map((m, i) => (
              <div key={i} className="row-flex" style={{ gap: 8 }}>
                <input className="input grow" maxLength={20} value={m} placeholder="名字" onChange={(e) => setMembers(members.map((x, k) => (k === i ? e.target.value : x)))} />
                {members.length > 1 && <button type="button" className="iconbtn" aria-label="移除" onClick={() => setMembers(members.filter((_, k) => k !== i))}><Icon name="x" /></button>}
              </div>
            ))}
            <button type="button" className="btn" onClick={() => setMembers([...members, ''])}>＋ 新增成員</button>
          </div>
        </Group>
        {original && <button type="button" className="btn danger block" onClick={del}>刪除群組</button>}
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
  if (!g) return <Page title="群組" onBack={() => back('people')}><Empty>找不到此群組</Empty></Page>;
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
          <div className="label">我的結餘</div>
          <div className={`big num ${l.cls}`}>{l.text}</div>
          <div className="small muted">總花費 {fmt(total)} · 我的分攤 {fmt(myShare)}</div>
        </div>
      </div>
      <button className="btn primary block" onClick={() => setSheet({ type: 'exp' })}>＋ 新增花費</button>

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
        ) : <div className="card small muted">已全部結清</div>}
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
                <div className="value"><b className="num">{fmt(e.amount)}</b>{e.shares[ME] ? <div className="small muted">我的 {fmt(e.shares[ME])}</div> : null}</div>
              </button>
            ))}
          </div>
        ) : <div className="card small muted">尚無花費紀錄</div>}
      </Section>

      {(g.settles ?? []).length > 0 && (
        <Section title="還款紀錄">
          <div className="list">
            {[...g.settles].reverse().map((s) => (
              <button key={s.id} type="button" className="item" onClick={async () => {
                if (await confirm(`刪除「${s.from} → ${s.to} ${fmt(s.amount)}」還款紀錄？`, { ok: '刪除', danger: true })) run(() => actions.deleteGroupSettle(g.id, s));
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
    <Sheet title={original ? '編輯花費' : '新增花費'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="項目"><input className="input" maxLength={60} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
        <Field label="總額"><input className="input num" inputMode="decimal" value={amount} placeholder="0" onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="日期"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Group label="付款人">
          <div className="chips">{group.members.map((m) => <button key={m} type="button" className="chip" aria-pressed={payer === m} onClick={() => setPayer(m)}>{m}</button>)}</div>
        </Group>
        <Group label="分攤成員" hint={custom ? '未填寫者平分剩餘金額' : '平均分攤'}>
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
          <button type="button" className="link small" onClick={() => setCustom(!custom)}>{custom ? '平均分攤' : '自訂金額'}</button>
        </Group>
        {payer === ME && (
          <Field label="付款帳戶"><AccountSelect value={accountId} onChange={setAccountId} filter={(a) => a.id !== data.friendsOwe?.id} /></Field>
        )}
        {mine > 0 && (
          <Field label={`分類（我的分攤 ${fmt(mine)}）`}><CategoryButton kind="expense" value={categoryId} onChange={setCategoryId} /></Field>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          {payer === ME
            ? `將記錄支出 ${fmt(mine)}${total - mine > 0.005 ? `、應收款 ${fmt(total - mine)}` : ''}`
            : mine > 0 ? `將記錄支出 ${fmt(mine)}，並列為待還款` : '未參與分攤，不會列入你的帳目'}
        </p>
        {original && <button type="button" className="btn danger block" onClick={del}>刪除花費</button>}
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
    <Sheet title="記錄還款" onClose={onClose} onSave={save} saving={busy} saveLabel="確認">
      <div className="form">
        <div className="card center"><b>{s.from} → {s.to}</b></div>
        <Field label="金額"><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        {withMe && (
          <Field label={s.from === ME ? '付款帳戶' : '入帳帳戶'}><AccountSelect value={accountId} onChange={setAccountId} filter={(a) => a.id !== data.friendsOwe?.id} /></Field>
        )}
        <p className="small muted" style={{ margin: 0 }}>{withMe ? '將建立一筆轉帳，並更新應收款。' : '僅記錄於群組，不影響你的帳目。'}</p>
      </div>
    </Sheet>
  );
}
