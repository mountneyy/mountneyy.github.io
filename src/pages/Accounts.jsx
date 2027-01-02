import { tms, todayStr } from '../lib/dates.js';
import { cardOwed, currentBill, readBills } from '../lib/bills.js';
// 帳戶：依類型分組、餘額（外幣另顯示台幣）、隱藏帳戶、新增／修改；帳戶明細
import { useMemo, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, EyeButton, Field, Group, Icon, Item, MoveButtons, Money, Page, Section, Seg, Sheet, Toggle, back, go, useAction, useBal, useUI, Tile, accountIcon, IconPicker } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { BrokerageView } from './Stocks.jsx';
import { WorthCard } from './Home.jsx';
import { GoalCard, useGoals } from './Goals.jsx';
import { ACCOUNT_TYPES, accountTypeLabel, orderedTypes, typeOfName } from '../lib/ledger.js';
import { CURRENCIES, fmt, round2 } from '../lib/money.js';
import { CategoryButton } from '../ui/pickers.jsx';

export function AccountSheet({ original, initial, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [f, setF] = useState(() => original
    ? { ...original, opening_balance: String(Number(original.opening_balance)), card_text: (original.card_keys ?? []).join('、') }
    : { name: '', type: 'bank', currency: 'TWD', opening_balance: '', hidden: false, card_text: '', ...initial });
  const debt = f.type === 'credit_card' || f.type === 'loan';
  const [err, setErr] = useState('');
  const used = original && (data.transactions.some((t) => t.account_id === original.id || t.to_account_id === original.id)
    || data.stock_trades.some((t) => t.brokerage_account_id === original.id || t.settlement_account_id === original.id));
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));

  // 名稱看得出類型（悠遊卡、學貸…）就先選好；自己選過就不再動
  const picked = useRef(!!original || !!initial?.type);
  const typeName = (e) => { const name = e.target.value; const t = picked.current ? null : typeOfName(name); setF((x) => ({ ...x, name, ...(t ? { type: t } : {}) })); };

  async function save() {
    if (!f.name.trim()) { setErr('請輸入帳戶名稱'); return; }
    const n = Number(String(f.opening_balance).replace(/[,\s$]/g, ''));
    if (Number.isNaN(n)) { setErr('金額格式不正確'); return; }
    // 新增時問的是「欠多少」，存成負的
    if (await run(() => actions.saveAccount({ ...f, opening_balance: !original && debt ? -Math.abs(n) : n }, original), original ? '已更新' : '已新增帳戶')) onClose();
  }
  async function remove() {
    if (used) { setErr('此帳戶已有交易，無法刪除，請改為隱藏。'); return; }
    if (!(await confirm(`刪除「${original.name}」？相關的範本與固定收支會一併刪除。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.removeRows('accounts', [original.id]), '已刪除')) { onClose(); go('accounts'); }
  }
  const sys = original?.system_key;
  return (
    <Sheet title={original ? '編輯帳戶' : '新增帳戶'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        {!sys && (
          <Group label="帳戶類型">
            <div className="chips wrap">{ACCOUNT_TYPES.filter((t) => t.value !== 'friends_owe').map((t) => <button key={t.value} type="button" className="chip" aria-pressed={f.type === t.value} onClick={() => { picked.current = true; set('type')(t.value); }}>{t.label}</button>)}</div>
          </Group>
        )}
        <Field label="名稱"><input className="input" value={f.name} maxLength={40} onChange={typeName} placeholder={{ cash: '例如：錢包', bank: '例如：郵局', credit_card: '例如：國泰 Cube 卡', e_payment: '例如：LINE Pay', brokerage: '例如：國泰台股', asset: '例如：房子、車子', loan: '例如：學貸' }[f.type] ?? '帳戶名稱'} /></Field>
        <div className="grid2">
          <Field label="幣別">
            <select className="input" value={f.currency} onChange={set('currency')} disabled={used || !!sys}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </Field>
          {original ? (
            <Field label="初始餘額" hint={debt ? '欠款請填負數' : undefined}>
              <input className="input num" inputMode="decimal" value={f.opening_balance} onChange={set('opening_balance')} />
            </Field>
          ) : f.type !== 'brokerage' && (
            <Field label={debt ? '目前欠款' : f.type === 'asset' ? '目前價值' : '目前餘額'} hint={f.type === 'asset' ? '剛買進的填 0，再以轉帳記錄付款' : undefined}>
              <input className="input num" inputMode="decimal" value={f.opening_balance} placeholder="0" onChange={set('opening_balance')} />
            </Field>
          )}
        </div>
        {f.type === 'credit_card' && f.currency === 'TWD' && (
          <Field label="海外交易手續費（%）" hint="外幣消費換算台幣時計入，一般為 1.5%">
            <input className="input num" inputMode="decimal" placeholder="1.5" value={f.foreign_fee_pct ?? ''} onChange={set('foreign_fee_pct')} />
          </Field>
        )}
        {['credit_card', 'bank', 'e_payment'].includes(f.type) && (
          <Field label="卡號末四碼" hint="選填，用於刷卡自動記帳">
            <input className="input" value={f.card_text ?? ''} maxLength={200} onChange={set('card_text')} placeholder="例如：1234，多組以頓號分隔" />
          </Field>
        )}
        {f.type === 'brokerage' && <div className="notice">請至「股票」新增持股，市值會自動計算。</div>}
        <Group label="圖示"><IconPicker value={f.icon ?? null} onChange={set('icon')} auto={accountIcon(f.type)} /></Group>
        {original && <div className="row-flex"><span className="grow">隱藏帳戶<div className="small muted">不顯示、不計入淨資產，既有紀錄會保留</div></span><Toggle label="隱藏" checked={f.hidden} onChange={set('hidden')} /></div>}
        {err && <div className="error">{err}</div>}
        {original && !sys && <button className="btn danger block" onClick={remove} disabled={busy}>刪除帳戶</button>}
        {sys && <p className="small muted">系統內建帳戶，無法刪除。</p>}
      </div>
    </Sheet>
  );
}

/** 餘額不對：填現在實際多少，差額記一筆，或改期初餘額 */
function BalanceSheet({ account: a, balance, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const debt = a.type === 'credit_card' || a.type === 'loan'; // 這兩種問「還欠多少」比較好填
  const [v, setV] = useState('');
  const used = data.transactions.some((t) => t.account_id === a.id || t.to_account_id === a.id);
  const asset = a.type === 'asset'; // 漲跌價不是賺錢或花錢，預設不算收支
  const [how, setHow] = useState(used && !asset ? 'txn' : 'open');
  const [cat, setCat] = useState(null);
  const n = v.trim() === '' ? null : Number(v.replace(/[,\s$]/g, ''));
  const ok = n != null && Number.isFinite(n);
  const diff = ok ? round2((debt ? -n : n) - balance) : 0;
  const kind = diff < 0 ? 'expense' : 'income';
  const nodes = [...data.tree.byId.values()].filter((x) => x.kind === kind && !x.archived);
  const picked = nodes.find((x) => x.id === cat) ?? nodes.find((x) => x.system_key === 'other_expense') ?? nodes.find((x) => /^其他/.test(x.name)) ?? nodes[0];
  async function save() {
    if (!ok) return;
    if (!diff) { onClose(); return; }
    const done = await run(() => (how === 'open'
      ? actions.updateRow('accounts', a.id, { opening_balance: round2(Number(a.opening_balance) + diff) })
      : actions.saveTxn({ type: kind, amount: Math.abs(diff), account_id: a.id, category_id: picked.id, occurred_at: new Date().toISOString(), note: '校正餘額', is_exception: false,
        fx_rate: a.currency === 'TWD' ? 1 : data.fx.latest(a.currency) ?? 1 })), asset ? '價值已更新' : '餘額已校正');
    if (done) onClose();
  }
  return (
    <Sheet title={asset ? '更新價值' : '校正餘額'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label={debt ? '實際欠款' : asset ? '目前價值' : '實際餘額'} hint={`目前紀錄 ${fmt(debt ? -balance : balance, a.currency, { exact: true })}`}>
          <input className="input num" inputMode="decimal" autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder={String(debt ? -balance : balance)} />
        </Field>
        {ok && diff !== 0 && (
          <>
            <p style={{ margin: 0 }}>差額 {diff > 0 ? '+' : '−'}<b className={`num ${kind}`}>{fmt(Math.abs(diff), a.currency, { exact: true })}</b></p>
            <Seg label="差額處理方式" value={how} onChange={setHow} options={[{ value: 'txn', label: '補記一筆' }, { value: 'open', label: '調整初始餘額' }]} />
            {how === 'txn'
              ? <div className="frow"><span className="lbl">{kind === 'expense' ? '支出' : '收入'}分類</span><div className="ctrl"><CategoryButton kind={kind} value={picked?.id} onChange={setCat} /></div></div>
              : <p className="small muted" style={{ margin: 0 }}>直接調整初始餘額，不影響收支統計。</p>}
          </>
        )}
        {ok && diff === 0 && <p style={{ margin: 0 }}>餘額相符，無需調整。</p>}
      </div>
    </Sheet>
  );
}

export function GoalsStrip() {
  const goals = useGoals().filter(({ p }) => !p.done);
  if (!goals.length) return null;
  return (
    <Section title="儲蓄目標" action={<a className="link small" href="#goals">全部</a>}>
      {goals.slice(0, 3).map(({ goal, p }) => <GoalCard key={goal.id} goal={goal} p={p} compact onClick={() => go('goals')} />)}
    </Section>
  );
}

export default function Accounts() {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const [edit, setEdit] = useState(null);
  const [sorting, setSorting] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const bal = useBal();
  const visible = data.accounts.filter((a) => !a.hidden);
  const hidden = data.accounts.filter((a) => a.hidden);
  // 帳戶類別（銀行、信用卡…）的順序
  const types = orderedTypes(data.settings.accountTypeOrder);
  const shownTypes = types.filter((t) => visible.some((a) => a.type === t.value));
  const moveType = (ids) => {
    const rest = types.map((t) => t.value).filter((v) => !ids.includes(v));
    run(() => actions.updateSettings({ accountTypeOrder: [...ids, ...rest] }));
  };
  const row = (a, groupIds) => {
    const isBrk = a.type === 'brokerage';
    if (sorting) {
      return (
        <Item key={a.id} title={a.name} sub={accountTypeLabel(a.type)} chevron={false}>
          <MoveButtons ids={groupIds} id={a.id} label={a.name} onMove={(ids) => run(() => actions.reorder('accounts', ids))} />
        </Item>
      );
    }
    const native = isBrk ? data.stockValue.get(a.id)?.native ?? 0 : data.balances.get(a.id);
    const twd = data.worth.rows.find((r) => r.account.id === a.id)?.twd;
    return (
      <Item key={a.id} title={a.name} left={<Tile name={accountIcon(a)} tone={a.type === 'friends_owe' ? 'income' : a.type === 'credit_card' || a.type === 'loan' ? 'expense' : ''} />}
        sub={isBrk ? '股票市值' : data.unsettled.get(a.id) ? `待交割 ${fmt(data.unsettled.get(a.id), a.currency, { sign: true })}` : a.type === 'friends_owe' ? '不計入淨資產' : a.currency !== 'TWD' ? a.currency : null}
        value={<Money value={native} currency={a.currency} className={native < 0 ? 'expense' : ''} balance />}
        valueSub={a.currency !== 'TWD' && twd != null ? `≈ ${bal(fmt(twd))}` : null}
        onClick={() => go('account', a.id)} />
    );
  };
  return (
    <Page title="帳戶" right={<>
      <button className="link" onClick={() => setSorting(!sorting)}>{sorting ? '完成' : '排序'}</button>
      {!sorting && <button className="iconbtn" aria-label="新增帳戶" onClick={() => setEdit({})}><Icon name="plus" /></button>}
    </>}>
      <WorthCard big />
      <GoalsStrip />
      {shownTypes.map((t) => {
        const list = visible.filter((a) => a.type === t.value);
        const sum = data.worth.rows.filter((r) => r.account.type === t.value).reduce((s, r) => s + r.twd, 0);
        return (
          <Section key={t.value} title={<>{t.label}{sorting
            ? <span style={{ marginLeft: 'auto' }}><MoveButtons label={`「${t.label}」類別`} ids={shownTypes.map((x) => x.value)} id={t.value} onMove={moveType} /></span>
            : <span className="num" style={{ marginLeft: 'auto', fontWeight: 400 }}>{bal(fmt(sum))}</span>}</>}>
            <div className="list">{list.map((a) => row(a, list.map((x) => x.id)))}</div>
          </Section>
        );
      })}
      {hidden.length > 0 && (
        <Section title={<button className="btn small" onClick={() => setShowHidden(!showHidden)}>{showHidden ? '收起' : '顯示'}已隱藏的帳戶（{hidden.length}）</button>}>
          {(showHidden || sorting) && <div className="list">{hidden.map((a) => row(a, hidden.map((x) => x.id)))}</div>}
        </Section>
      )}
      {edit && <AccountSheet original={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </Page>
  );
}

export function AccountDetail({ id }) {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const [edit, setEdit] = useState(false);
  const [fix, setFix] = useState(false);
  const [kind, setKind] = useState('all');
  const mask = useBal();
  const a = data.accById.get(id);
  const txns = useMemo(() => data.transactions.filter((t) => (t.account_id === id || t.to_account_id === id)
    && (kind === 'all' || (kind === 'future' ? tms(t.occurred_at) > Date.now() : tms(t.occurred_at) <= Date.now()))), [data.transactions, id, kind]);
  if (!a) return <Page title="帳戶" onBack={() => back('accounts')}><Empty>找不到此帳戶</Empty></Page>;
  const isBrk = a.type === 'brokerage';
  const bal = data.balances.get(id);
  const hasFuture = data.transactions.some((t) => (t.account_id === id || t.to_account_id === id) && tms(t.occurred_at) > Date.now());
  // 繳卡費：帶好金額（有設帳單就用這期的）和上次用來繳的帳戶
  const payCard = a.type === 'credit_card' && bal < 0 ? () => {
    const today = todayStr(); const raw = readBills(data.settings).find((b) => b.kind === 'card' && b.card_id === id && !b.ended);
    const due = raw && currentBill(raw, { accById: data.accById, txns: data.transactions }, today);
    const owed = due ? cardOwed({ card: a, txns: data.transactions, due: due.due, close: due.close, today }).amount : 0;
    const from = data.transactions.find((t) => t.type === 'transfer' && t.to_account_id === id)?.account_id ?? data.accounts.find((x) => x.type === 'bank' && !x.hidden && x.currency === a.currency)?.id;
    openEntry({ initial: { type: 'transfer', account_id: from, to_account_id: id, amount: owed || -bal, note: '繳卡費' } });
  } : null;
  if (isBrk) {
    return (
      <Page title={a.name} onBack={() => back('stocks')} right={<><EyeButton /><button className="link" onClick={() => setEdit(true)}>編輯</button></>}>
        <BrokerageView account={a} />
        {edit && <AccountSheet original={a} onClose={() => setEdit(false)} />}
      </Page>
    );
  }
  return (
    <Page title={a.name} onBack={() => back('accounts')} right={<button className="link" onClick={() => setEdit(true)}>編輯</button>}>
      <div className="card hero">
        <div>
          <div className="label">{a.type === 'asset' ? '價值' : '餘額'}{a.hidden ? '（已隱藏）' : ''}</div>
          <div className={`big num ${bal < 0 ? 'expense' : ''}`}>{mask(fmt(bal, a.currency, { exact: true }))}</div>
          {a.currency !== 'TWD' && data.fx.latest(a.currency) && <div className="small muted">≈ {mask(fmt(bal * data.fx.latest(a.currency)))}（匯率 {data.fx.latest(a.currency)}）</div>}
          <div className="small muted">{a.type !== 'asset' && <>初始餘額 {mask(fmt(a.opening_balance, a.currency))}</>}{a.type !== 'friends_owe' && <>{a.type !== 'asset' && ' · '}<button type="button" className="link small" style={{ padding: 0, minHeight: 0 }} onClick={() => setFix(true)}>{a.type === 'asset' ? '更新價值' : '校正餘額'}</button></>}</div>
        </div>
        {a.type === 'friends_owe'
          ? <a className="btn primary" href="#people"><Icon name="people" className="chev" />依對象查看</a>
          : (
            <div className="row-flex" style={{ gap: 8 }}>
              <button className="btn primary grow" onClick={() => openEntry({ initial: a.type === 'asset' ? { to_account_id: id, type: 'transfer' } : { account_id: id, type: 'expense' } })}><Icon name="plus" className="chev" />{a.type === 'asset' ? '記錄付款' : '記一筆'}</button>
              {payCard && <button className="btn grow" onClick={payCard}>繳卡費</button>}
            </div>
          )}
      </div>
      {hasFuture && <Seg value={kind} onChange={setKind} options={[{ value: 'all', label: '全部' }, { value: 'past', label: '已入帳' }, { value: 'future', label: '未來' }]} />}
      <TxnList txns={txns} accountId={id} dayTotals={false} />
      {fix && <BalanceSheet account={a} balance={bal} onClose={() => setFix(false)} />}
      {edit && <AccountSheet original={a} onClose={() => setEdit(false)} />}
    </Page>
  );
}
