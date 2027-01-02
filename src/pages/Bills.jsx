// 固定收支：接下來要付的、訂閱、房租薪水、帳單、保單、每年的稅都在這頁。帳單按「繳了」就換到下一期，順便記一筆
import { useEffect, useMemo, useState } from 'react';
import { remember, useLedger } from '../store.jsx';
import { Empty, Field, Group, Icon, Item, Page, Section, Seg, Sheet, Tile, Toggle, back, go, useAction, useBal, useUI } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { BILL_KINDS, BILL_PRESETS, EVERY, POLICY_TYPES, TAX_PRESETS, billState, cardOwed, covered, currentBill, defaultRemind, everyLabel, expiringPolicies, findCat, leftLabel, nextOn, readBills, recordedFor, shortDate, skipDue, taxDue, trend, upcoming, yearly } from '../lib/bills.js';
import { SubSection, SubSheet } from './Subscriptions.jsx';
import { RecurringSection, RecurringSheet } from './Manage.jsx';
import { subscriptionStatus } from '../lib/subscriptions.js';
import { addDays, dayLabel, localDate, todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';
import { uid } from '../lib/ledger.js';
import { currentSub, pushSupport } from '../data/push.js';

const clean = (v) => Number(String(v ?? '').replace(/[,\s$]/g, ''));
const payable = (a) => a.currency === 'TWD' && !['brokerage', 'friends_owe', 'loan', 'asset'].includes(a.type);
const iconOf = (b) => b.icon || BILL_KINDS[b.kind]?.icon || 'receipt';
const shortDay = (s) => (s.slice(0, 4) === todayStr().slice(0, 4) ? dayLabel(s) : `${s.slice(0, 4)}/${dayLabel(s)}`);
const typeName = (v) => POLICY_TYPES.find((x) => x.v === v)?.name;

/** 所有帳單；信用卡已經自己繳掉的會看下一期 */
export function useBills() {
  const { data } = useLedger();
  const today = todayStr();
  return useMemo(() => {
    const raw = readBills(data.settings);
    const ctx = { accById: data.accById, txns: data.transactions };
    const bills = raw.map((b) => currentBill(b, ctx, today));
    const owed = (b) => (b.kind === 'card' ? cardOwed({ card: data.accById.get(b.card_id), txns: data.transactions, due: b.due, close: b.close, today }) : null);
    return { raw, bills, today, owed, amountOf: (b) => (b.kind === 'card' ? owed(b).amount : b.amount ?? null) };
  }, [data.settings, data.transactions, data.accById, today]);
}

// ---------------------------------------------------------------- 繳了
export function PaySheet({ bill, onClose }) {
  const { data, actions } = useLedger();
  const { toast } = useUI();
  const [run, busy] = useAction();
  const { raw, today, owed } = useBills();
  const card = bill.kind === 'card';
  const o = card ? owed(bill) : null;
  const found = useMemo(() => recordedFor(bill, raw, data.transactions, today), []); // eslint-disable-line react-hooks/exhaustive-deps
  const usable = (id) => { const a = id && data.accById.get(id); return a && !a.hidden && payable(a) && a.id !== bill.card_id && !(card && a.type === 'credit_card') ? id : null; };
  const [mode, setMode] = useState(found ? 'link' : 'record');
  const [f, setF] = useState(() => ({
    amount: String((card ? o.amount : bill.amount) || ''), at: today,
    account_id: usable(bill.account_id) ?? usable(data.settings.defaultAccountId) ?? usable(remember.get('lastAccount')) ?? null,
    category_id: bill.category_id ?? findCat(data.tree, bill.kind === 'tax' ? /稅/ : bill.kind === 'insurance' ? /保險/ : null, /繳費|帳單/) ?? [...data.tree.byId.values()].find((n) => n.system_key === 'other_expense')?.id ?? null,
  }));
  const [err, setErr] = useState('');
  const set = (k) => (v) => { setErr(''); setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v })); };
  const link = mode === 'link' ? found : null;
  const amount = link ? Number(link.amount) * Number(link.fx_rate || 1) : clean(f.amount);
  async function save() {
    if (!(amount > 0)) return setErr('請輸入金額');
    if (mode === 'record' && !f.account_id) return setErr('請選擇付款帳戶');
    if (mode === 'record' && !card && !f.category_id) return setErr('請選擇分類');
    if (mode === 'record' && f.account_id === bill.card_id) return setErr('請選擇扣款帳戶');
    const at = link ? localDate(link.occurred_at) : f.at || today;
    if (await run(() => actions.payBill(bill, { at, amount, account_id: f.account_id, category_id: card ? null : f.category_id, record: mode === 'record', link }))) {
      toast(bill.every ? `${bill.name}已繳款` : `${bill.name}已繳款，帳單結束`); onClose(true);
    }
  }
  async function skip() {
    const next = raw.map((b) => (b.id === bill.id ? skipDue({ ...b, due: bill.due }) : b));
    if (await run(() => actions.updateSettings({ bills: next }), '已略過本期')) onClose(true);
  }
  return (
    <Sheet title={bill.name} onClose={() => onClose(false)} onSave={save} saveLabel="確認" saving={busy}>
      <div className="form">
        <p className="small muted" style={{ margin: 0 }}>{bill.kind === 'card' && o.end ? `${dayLabel(o.end)}結帳 · ` : ''}{shortDay(bill.due)}前繳款{trend(bill) && !card ? ` · 上次 ${fmt(trend(bill).last)}` : ''}</p>
        {found && <Seg label="記帳方式" value={mode} onChange={setMode} options={[{ value: 'link', label: '使用現有紀錄' }, { value: 'record', label: '新增紀錄' }]} />}
        {mode === 'link' && found ? (
          <div className="list"><Item left={<Tile name="check" />} title={`${dayLabel(localDate(found.occurred_at))} 的紀錄`} sub={found.note || data.tree.path(found.category_id)} value={<b className="num">{fmt(amount)}</b>} /></div>
        ) : (
          <>
            <div className="grid2">
              <Field label="金額"><input className="input num" inputMode="decimal" value={f.amount} placeholder="0" onChange={set('amount')} /></Field>
              <Field label="繳款日期"><input className="input" type="date" value={f.at} max={today} onChange={set('at')} /></Field>
            </div>
            <div className="formlist">
              {mode === 'record' && <div className="frow"><span className="lbl">{card ? '扣款帳戶' : '付款帳戶'}</span><div className="ctrl"><AccountSelect className="" value={f.account_id} filter={(a) => payable(a) && a.id !== bill.card_id && !(card && a.type === 'credit_card')} onChange={set('account_id')} /></div></div>}
              {mode === 'record' && !card && <div className="frow"><span className="lbl">分類</span><div className="ctrl"><CategoryButton kind="expense" value={f.category_id} onChange={set('category_id')} /></div></div>}
              <div className="frow"><span className="lbl">同時記帳</span><span className="grow small muted">{card ? '記為轉帳至信用卡' : '已自行記帳請關閉'}</span><Toggle label="同時記帳" checked={mode === 'record'} onChange={(v) => setMode(v ? 'record' : 'none')} /></div>
            </div>
          </>
        )}
        {err && <div className="error" role="alert">{err}</div>}
        <button type="button" className="btn primary block" onClick={save} disabled={busy}>{bill.kind === 'card' ? '確認繳卡費' : '確認已繳'}{amount > 0 ? ` ${fmt(amount)}` : ''}</button>
        <button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={skip} disabled={busy}>略過本期，不記帳</button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- 新增、修改
const REMIND = [[0, '當天'], [1, '1 天前'], [3, '3 天前'], [7, '7 天前'], [14, '14 天前'], [30, '30 天前'], [-1, '不提醒']];
const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

function BillSheet({ original, draft, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const today = todayStr();
  const list = readBills(data.settings);
  const [f, setF] = useState(() => {
    const b = original ?? { every: 1, due: addDays(today, 7), remind: defaultRemind(draft.kind), ...draft };
    return { ...b, amount: b.amount == null ? '' : String(b.amount), dueDay: Number(b.day) || Number(b.due.slice(8)), close: b.close ?? '', who: b.who ?? '本人' };
  });
  const [err, setErr] = useState('');
  const set = (k) => (v) => { setErr(''); setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v })); };
  const card = f.kind === 'card'; const ins = f.kind === 'insurance';
  const cards = data.accounts.filter((a) => a.type === 'credit_card' && a.currency === 'TWD' && !a.hidden);
  const whos = [...new Set(['本人', ...list.map((b) => b.who).filter(Boolean)])];
  async function save() {
    const name = (card ? f.name || data.accById.get(f.card_id)?.name : f.name)?.trim();
    if (card && !f.card_id) return setErr('請選擇信用卡');
    if (card && list.some((b) => b.kind === 'card' && b.card_id === f.card_id && b.id !== original?.id)) return setErr('此信用卡已新增過');
    if (!name) return setErr('請輸入名稱');
    if (!card && !f.due) return setErr('請選擇下次繳費期限');
    if (f.amount !== '' && !(clean(f.amount) >= 0)) return setErr('金額格式不正確');
    if (ins && f.until && f.until < f.due && !f.ended) return setErr('保障到期日不可早於下次繳費期限');
    const day = Number(f.dueDay);
    // 信用卡改了繳款日就重新算；沒改就留著原本這一期
    const due = card ? (original && original.day === day ? original.due : nextOn(day, today)) : f.due;
    const row = {
      id: f.id ?? uid(), kind: f.kind, name: name.slice(0, 30), icon: f.icon ?? null, every: card ? 1 : Number(f.every), due,
      day: card ? day : original && original.due === f.due ? original.day ?? Number(due.slice(8)) : Number(due.slice(8)),
      amount: card || f.amount === '' ? null : clean(f.amount), remind: Number(f.remind), account_id: f.account_id ?? null, category_id: card ? null : f.category_id ?? null,
      paid: f.paid ?? [], ...(f.open ? { open: f.open } : {}),
      ...(card ? { card_id: f.card_id, close: Number(f.close) || null } : {}),
      ...(ins ? { co: (f.co ?? '').trim().slice(0, 20), ptype: f.ptype ?? 'other', who: (f.who ?? '').trim().slice(0, 12) || '本人', until: f.until || null, cover: (f.cover ?? '').trim().slice(0, 80) } : {}),
      ...(original?.ended && original.due === due ? { ended: true } : {}),
    };
    const next = original ? list.map((b) => (b.id === row.id ? row : b)) : [...list, row];
    if (await run(() => actions.updateSettings({ bills: next }), '已儲存')) onClose(true);
  }
  async function remove() {
    if (!(await confirm(`刪除「${original.name}」？已記錄的帳目會保留。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.updateSettings({ bills: list.filter((b) => b.id !== original.id) }), '已刪除')) onClose(true);
  }
  const daySelect = (k, label, opt) => (
    <Field label={label}><select className="input" value={f[k]} onChange={set(k)}>{opt && <option value="">{opt}</option>}{DAYS.map((d) => <option key={d} value={d}>每月 {d} 號</option>)}</select></Field>
  );
  return (
    <Sheet title={`${original ? '編輯' : '新增'}${ins ? '保單' : card ? '信用卡' : '帳單'}`} onClose={() => onClose(false)} onSave={save} saving={busy} full>
      <div className="form">
        {card ? (
          <>
            <Field label="信用卡">
              <select className="input" value={f.card_id ?? ''} onChange={(e) => setF((x) => ({ ...x, card_id: e.target.value || null, name: data.accById.get(e.target.value)?.name ?? '' }))}>
                <option value="">選擇信用卡</option>{cards.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </Field>
            {!cards.length && <p className="small muted" style={{ margin: 0 }}>尚無信用卡帳戶，請先至「帳戶」新增。</p>}
            <div className="grid2">{daySelect('close', '結帳日', '未設定')}{daySelect('dueDay', '繳款截止日')}</div>
            <p className="small muted" style={{ margin: 0 }}>應繳金額依刷卡紀錄自動計算。</p>
          </>
        ) : (
          <>
            <Field label={ins ? '保單名稱' : '名稱'}><input className="input" value={f.name ?? ''} maxLength={30} placeholder={ins ? '例如：新光意外險' : '例如：電費'} onChange={set('name')} /></Field>
            {ins && (
              <>
                <div className="grid2">
                  <Field label="保險公司"><input className="input" value={f.co ?? ''} maxLength={20} placeholder="選填" onChange={set('co')} /></Field>
                  <Field label="險種"><select className="input" value={f.ptype ?? 'other'} onChange={set('ptype')}>{POLICY_TYPES.map((t) => <option key={t.v} value={t.v}>{t.name}</option>)}</select></Field>
                </div>
                <Field label="被保險人"><input className="input" list="who-ins" value={f.who} maxLength={12} onChange={set('who')} /><datalist id="who-ins">{whos.map((w) => <option key={w} value={w} />)}</datalist></Field>
              </>
            )}
            <div className="grid2">
              <Field label={ins ? '每期保費' : '預估金額'}><input className="input num" inputMode="decimal" value={f.amount} placeholder="選填" onChange={set('amount')} /></Field>
              <Field label="繳費週期"><select className="input" value={f.every} onChange={set('every')}>{EVERY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
            </div>
            <Field label="下次繳費期限"><input className="input" type="date" value={f.due} onChange={set('due')} /></Field>
            {ins && <Field label="保障到期日" hint="選填"><input className="input" type="date" value={f.until ?? ''} onChange={set('until')} /></Field>}
            {ins && <Field label="保障內容" hint="選填"><input className="input" value={f.cover ?? ''} maxLength={80} placeholder="例如：意外 300 萬、住院一天 2,000" onChange={set('cover')} /></Field>}
          </>
        )}
        <div className="formlist">
          <div className="frow"><span className="lbl">提醒</span><div className="ctrl"><select aria-label="提醒" value={f.remind} onChange={set('remind')}>{REMIND.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div></div>
          <div className="frow"><span className="lbl">{card ? '扣款帳戶' : '付款帳戶'}</span><div className="ctrl"><AccountSelect className="" value={f.account_id ?? null} filter={(a) => payable(a) && !(card && a.type === 'credit_card')} placeholder="繳款時選擇" allowEmpty onChange={set('account_id')} /></div></div>
          {!card && <div className="frow"><span className="lbl">分類</span><div className="ctrl"><CategoryButton kind="expense" value={f.category_id ?? null} placeholder="繳款時選擇" onChange={set('category_id')} /></div></div>}
        </div>
        {!card && (
          <Group label="圖示">
            <div className="iconpick" role="radiogroup" aria-label="圖示">
              {ICONS.map((n) => <button key={n} type="button" className="ip" role="radio" aria-label={n} aria-checked={iconOf(f) === n} onClick={() => set('icon')(n)}><Tile name={n} size={36} /></button>)}
            </div>
          </Group>
        )}
        {err && <div className="error" role="alert">{err}</div>}
        {original && <button type="button" className="btn danger block" onClick={remove} disabled={busy}>刪除</button>}
      </div>
    </Sheet>
  );
}
const ICONS = ['receipt', 'bolt', 'drop', 'gas', 'wifi', 'phone', 'home', 'book', 'car', 'shield', 'medical', 'percent', 'plane', 'heart', 'bank', 'layers'];

/** 選要加什麼：每次一樣的（房租、薪水、訂閱）走固定收支，每次不同的走帳單 */
function AddSheet({ onPick, onClose }) {
  const { data } = useLedger();
  const [other, setOther] = useState(false);
  const has = new Set([...readBills(data.settings).filter((b) => !b.ended), ...data.recurring_rules].map((b) => b.name));
  const tile = (key, icon, name, kind, draft) => (
    <button key={key} type="button" className="bill-pick" onClick={() => onPick(kind, draft)}><Tile name={icon} size={44} /><span>{name}</span></button>
  );
  const income = (re) => [...data.tree.byId.values()].find((n) => n.kind === 'income' && !n.archived && re.test(n.name))?.id ?? null;
  if (other) {
    return (
      <Sheet title="金額類型" onClose={onClose}>
        <div className="list">
          <Item left={<Tile name="repeat" />} title="固定金額" sub="到期時提醒，確認後即記帳" onClick={() => onPick('rule', {})} />
          <Item left={<Tile name="receipt" />} title="變動金額" sub="到期前提醒，繳款時輸入金額" onClick={() => onPick('bill', { kind: 'other' })} />
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet title="新增固定收支" onClose={onClose}>
      <div className="bill-picks">
        {!has.has('房租') && tile('rent', 'home', '房租', 'rule', { name: '房租', category_id: findCat(data.tree, /房租|租費|租金/) })}
        {!has.has('薪水') && tile('pay', 'briefcase', '薪水', 'rule', { name: '薪水', type: 'income', category_id: income(/薪水|薪資/) })}
        {tile('sub', 'calendar', '訂閱', 'sub', {})}
        {tile('card', 'card', '信用卡', 'bill', { kind: 'card', name: '', due: todayStr() })}
        {BILL_PRESETS.filter((p) => !has.has(p.name)).map((p) => tile(p.name, p.icon, p.name, 'bill', { kind: p.kind, name: p.name, icon: p.icon, every: p.every, category_id: findCat(data.tree, p.cat) }))}
        {tile('ins', 'shield', '保險', 'bill', { kind: 'insurance', every: 12, category_id: findCat(data.tree, /保險|保費/) })}
        <button type="button" className="bill-pick" onClick={() => setOther(true)}><Tile name="more" size={44} /><span>其他</span></button>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- 一張帳單的明細
function DetailSheet({ bill, onPay, onEdit, onClose }) {
  const { actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const { amountOf, today } = useBills();
  const st = billState(bill, today);
  const paid = (bill.paid ?? []).slice(-12);
  const top = Math.max(1, ...paid.map((p) => p.amount));
  const t = trend(bill);
  async function undo() {
    const last = paid.at(-1);
    if (!(await confirm(`取消 ${dayLabel(last.at)} 的繳款 ${fmt(last.amount)}？${last.tx && !last.link ? '同時建立的帳目會一併刪除。' : ''}`, { ok: '取消繳款', cancel: '返回' }))) return;
    if (await run(() => actions.undoBill(bill), '已取消')) onClose();
  }
  const facts = [
    bill.kind === 'insurance' && ['被保險人', bill.who], bill.kind === 'insurance' && ['險種', [bill.co, typeName(bill.ptype)].filter(Boolean).join(' · ')],
    bill.cover && ['保障', bill.cover], bill.until && ['保障到期日', shortDay(bill.until)], ['繳費週期', everyLabel(bill.every)],
    bill.kind === 'card' && bill.close && ['結帳日', `每月 ${bill.close} 號`],
  ].filter(Boolean);
  return (
    <Sheet title={bill.name} onClose={onClose}>
      <div className="form">
        <div className="bill-hero">
          <span className="small muted">{covered(bill, today) && bill.ended ? '保費已繳清' : st.state === 'done' ? '已結束' : `${shortDay(bill.due)}前`}</span>
          <b className="num">{amountOf(bill) == null ? '金額未定' : fmt(amountOf(bill))}</b>
          {st.state !== 'done' && <span className={`small ${st.state === 'late' ? 'expense' : 'muted'}`}>{st.openIn > 0 ? `${st.openIn} 天後開放繳費` : leftLabel(st.left)}</span>}
        </div>
        {st.state !== 'done' && <button type="button" className="btn primary block" onClick={onPay}>繳款</button>}
        {paid.length > 0 && (
          <Section title="繳款紀錄" action={t && t.diff !== 0 ? <span className={`small ${t.diff > 0 ? 'expense' : 'income'}`}>較上次{t.diff > 0 ? '增加' : '減少'} {fmt(Math.abs(t.diff))}</span> : undefined}>
            <div className="card bill-hist">
              {paid.map((p, i) => <div key={i} className={i === paid.length - 1 ? 'on' : ''}><small className="num">{fmt(p.amount, 'TWD', { symbol: false })}</small><i style={{ height: `${Math.max(4, Math.round(p.amount / top * 56))}px` }} /><small className="muted num">{Number(p.at.slice(5, 7))}/{Number(p.at.slice(8))}</small></div>)}
            </div>
          </Section>
        )}
        <div className="formlist">{facts.map(([k, v]) => <div key={k} className="frow"><span className="lbl">{k}</span><div className="ctrl">{v}</div></div>)}</div>
        <div className={paid.length ? 'grid2' : ''}>
          {paid.length > 0 && <button type="button" className="btn" onClick={undo} disabled={busy}>取消上次繳款</button>}
          <button type="button" className="btn block" onClick={onEdit}>編輯</button>
        </div>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- 頁面
const TABS = [{ value: 'soon', label: '即將到期' }, { value: 'bill', label: '訂閱與帳單' }, { value: 'ins', label: '保險' }, { value: 'tax', label: '稅金' }];
/** 還沒開手機通知的人：提一下可以開 */
function NotifyHint() {
  const { backend } = useLedger();
  const [show, setShow] = useState(false);
  useEffect(() => { if (backend.push && pushSupport() === 'ok') currentSub().then((x) => setShow(!x)).catch(() => {}); }, [backend.push]);
  if (!show) return null;
  return <div className="list"><Item left={<Tile name="phone" size={34} />} title="開啟到期通知" sub="繳費期限前以手機通知提醒" onClick={() => go('settings', 'notify')} chevron /></div>;
}

export default function Bills({ arg }) {
  const { data, actions } = useLedger();
  const bal = useBal();
  const [run, busy] = useAction();
  const { bills, today, amountOf } = useBills();
  const [tab, setTab] = useState(TABS.some((t) => t.value === arg) ? arg : 'soon');
  const [sheet, setSheet] = useState(null);
  useEffect(() => { if (TABS.some((t) => t.value === arg)) setTab(arg); }, [arg]);
  const live = bills.filter((b) => !b.ended || covered(b, today)); // 保費繳完、保障還在的保單照樣列出來
  const next = useMemo(() => upcoming({
    bills, txns: data.transactions, accById: data.accById, rateOf: (c) => data.fx.latest(c) ?? 0,
    rules: data.recurring_rules, linked: new Set(data.subscriptions.map((s) => s.recurring_id).filter(Boolean)),
    subs: data.subscriptions.filter((s) => subscriptionStatus(s, null, today).active),
  }, today, 30), [bills, data, today]);
  const total = next.reduce((x, r) => x + (r.amount ?? 0), 0);
  const byCard = next.reduce((x, r) => x + (r.onCard ? r.amount ?? 0 : 0), 0);
  const unknown = next.filter((r) => r.amount == null).length;
  const cash = data.accounts.filter((a) => ['cash', 'bank', 'e_payment'].includes(a.type) && a.currency === 'TWD').reduce((x, a) => x + (data.balances.get(a.id) ?? 0), 0);
  const open = (b) => setSheet({ kind: 'detail', bill: b });
  const pay = (b) => setSheet({ kind: 'pay', bill: b });
  const add = (draft) => setSheet({ kind: 'edit', draft });
  const byDue = (a, b) => (a.due < b.due ? -1 : 1);

  const row = (b) => {
    const st = billState(b, today); const amt = amountOf(b);
    const when = covered(b, today) && b.ended ? `已繳清，保障至 ${shortDate(b.until, today)}` : st.state === 'done' ? '已結束' : st.openIn > 0 ? `${st.openIn} 天後開放繳費` : st.state === 'late' ? leftLabel(st.left) : `${shortDate(b.due, today)} 前`;
    const sub = b.kind === 'insurance' ? [typeName(b.ptype), when].filter(Boolean).join(' · ') : [everyLabel(b.every), when].join(' · ');
    return (
      <Item key={b.id} className={st.state === 'done' && !covered(b, today) ? 'dim' : ''} left={<Tile name={iconOf(b)} />} title={b.name} onClick={() => open(b)}
        sub={<span className={st.state === 'late' ? 'expense' : st.state === 'soon' ? 'warn-ink' : ''}>{sub}</span>} value={amt == null ? <span className="small muted">金額未定</span> : <span className="num">{fmt(amt)}</span>} />
    );
  };
  // 點哪一筆就打開哪一筆
  const openRow = (r) => {
    if (r.bill) { open(r.bill); return; }
    const sub = data.subscriptions.find((x) => x.id === r.sub || (r.rule && x.recurring_id === r.rule)); const rule = data.recurring_rules.find((x) => x.id === r.rule);
    if (sub) setSheet({ kind: 'sub', original: sub }); else if (rule) setSheet({ kind: 'rule', original: rule }); else setTab('bill');
  };
  const soonRow = (r) => {
    const left = Math.round((Date.parse(`${r.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 864e5);
    const hit = r.bill && left <= Math.max(7, r.bill.remind ?? 0);
    return (
      <div key={r.key} className="item">
        <Tile name={r.icon} />
        <button type="button" className="main plain" onClick={() => openRow(r)}>
          <div className="title">{r.name}</div>
          <div className={`sub ${left < 0 ? 'expense' : ''}`}>{leftLabel(left)} · {shortDate(r.date, today)}{r.kind === 'rule' ? ' · 固定收支' : r.kind === 'sub' ? ' · 訂閱' : ''}</div>
        </button>
        <div className="value">{r.amount == null ? <span className="small muted">金額未定</span> : <span className="num">{fmt(r.amount)}</span>}</div>
        {hit && <button type="button" className="btn small" onClick={() => pay(r.bill)}>繳款</button>}
      </div>
    );
  };
  const groups = [['已逾期', next.filter((r) => r.date < today)], ['7 天內', next.filter((r) => r.date >= today && r.date <= addDays(today, 7))], ['7 天後', next.filter((r) => r.date > addDays(today, 7))]];
  const ins = live.filter((b) => b.kind === 'insurance');
  const whos = [...new Set(ins.map((b) => b.who || '本人'))].sort((a, b) => (a === '本人' ? -1 : b === '本人' ? 1 : a.localeCompare(b)));
  const expiring = expiringPolicies(ins, today);
  const others = live.filter((b) => b.kind !== 'insurance' && b.kind !== 'tax').sort(byDue);
  const ended = bills.filter((b) => b.ended && !covered(b, today));
  const endedOf = (f) => ended.filter(f);
  const taxes = live.filter((b) => b.kind === 'tax').sort(byDue);
  const newTax = (p) => ({ id: uid(), kind: 'tax', name: p.name, icon: p.icon, every: 12, due: taxDue(p, today), open: p.open, day: Number(p.to.slice(3)), amount: null, remind: 14, account_id: null, category_id: findCat(data.tree, p.cat, /^稅/), paid: [] });
  const endedList = (list) => list.length > 0 && <Section title="已結束"><div className="list">{list.map(row)}</div></Section>;

  return (
    <Page title="固定收支" onBack={() => back('more')} right={<button className="iconbtn" aria-label="新增" onClick={() => (tab === 'ins' ? add({ kind: 'insurance', every: 12, category_id: findCat(data.tree, /保險|保費/) }) : tab === 'tax' ? add({ kind: 'tax', every: 12, icon: 'percent' }) : setSheet({ kind: 'add' }))}><Icon name="plus" /></button>}>
      <Seg label="固定收支" value={tab} onChange={setTab} options={TABS} />

      {tab === 'soon' && next.length > 0 && <NotifyHint />}
      {tab === 'soon' && (next.length ? (
        <>
          <div className="card bill-hero">
            <span className="small muted">未來 30 天應付</span>
            {total > 0 || !unknown ? <b className="num">{fmt(total)}</b> : <b className="words">{unknown} 筆待繳</b>}
            {total > 0 && <span className="small muted">扣除後現金與存款約 <b className="num">{bal(fmt(cash - total + byCard))}</b>{byCard > 0 ? '（刷卡款項於下期扣款）' : ''}</span>}
            {total > 0 && unknown > 0 && <span className="small muted">{unknown} 筆金額未定，未計入</span>}
            {!total && unknown > 0 && <span className="small muted">金額未定，收到帳單後再填</span>}
          </div>
          {groups.map(([t, list]) => list.length > 0 && <Section key={t} title={t}><div className="list">{list.map(soonRow)}</div></Section>)}
        </>
      ) : <Empty pose="a_stretch_1" title="未來 30 天沒有應付款項" action={<button type="button" className="btn primary" onClick={() => setSheet({ kind: 'add' })}>新增</button>}>新增卡費、水電、電信費，到期前自動提醒</Empty>)}

      {tab === 'bill' && (others.length || data.recurring_rules.length || data.subscriptions.length || endedOf((b) => b.kind !== 'insurance' && b.kind !== 'tax').length ? (
        <>
          {others.length > 0 && <Section title="變動金額"><div className="list">{others.map(row)}</div></Section>}
          <SubSection />
          <RecurringSection />
          {endedList(endedOf((b) => b.kind !== 'insurance' && b.kind !== 'tax'))}
        </>
      ) : <Empty pose="a_carry_1" title="尚無固定收支" action={<button type="button" className="btn primary" onClick={() => setSheet({ kind: 'add' })}>新增</button>}>新增房租、訂閱、卡費、水電，到期自動提醒</Empty>)}

      {tab === 'ins' && (ins.length || endedOf((b) => b.kind === 'insurance').length ? (
        <>
          <div className="card bill-hero"><span className="small muted">年繳保費</span><b className="num">{fmt(yearly(ins, today))}</b><span className="small muted">{ins.length} 張保單{whos.length > 1 ? ` · ${whos.length} 位被保險人` : ''}</span></div>
          {expiring.map((b) => <div key={b.id} className="notice warn">{b.name}的保障 {shortDay(b.until)} 到期</div>)}
          {whos.map((w) => <Section key={w} title={w} action={whos.length > 1 ? <span className="small muted num">每年 {fmt(yearly(ins.filter((b) => (b.who || '本人') === w), today))}</span> : undefined}><div className="list">{ins.filter((b) => (b.who || '本人') === w).sort(byDue).map(row)}</div></Section>)}
          {endedList(endedOf((b) => b.kind === 'insurance'))}
        </>
      ) : <Empty pose="a_hold_1" title="尚無保單" action={<button type="button" className="btn primary" onClick={() => add({ kind: 'insurance', every: 12, category_id: findCat(data.tree, /保險|保費/) })}>新增保單</button>}>集中管理保費、繳費期限與保障到期日</Empty>)}

      {tab === 'tax' && (
        <>
          {taxes.length > 0 && <div className="list">{taxes.map(row)}</div>}
          {TAX_PRESETS.some((p) => !taxes.some((b) => b.name === p.name)) && (
            <Section title="常見稅費">
              <div className="list">
                {TAX_PRESETS.filter((p) => !taxes.some((b) => b.name === p.name)).map((p) => (
                  <Item key={p.name} left={<Tile name={p.icon} />} title={p.name} sub={`${Number(p.open.slice(0, 2))} 月 · ${p.hint}`}>
                    <button type="button" className="btn small" disabled={busy} aria-label={`加入${p.name}`} onClick={() => run(() => actions.updateSettings({ bills: [...readBills(data.settings), newTax(p)] }), `已加入，${p.name}開徵時提醒`)}>加入</button>
                  </Item>
                ))}
              </div>
              <p className="small muted">期限遇假日順延，實際日期以繳款書為準。</p>
            </Section>
          )}
          <Section><div className="list"><Item left={<Tile name="doc" />} title="報稅整理" sub="彙整年度所得與扣除額" onClick={() => go('taxyear')} /></div></Section>
          {endedList(endedOf((b) => b.kind === 'tax'))}
        </>
      )}

      {sheet?.kind === 'add' && <AddSheet onClose={() => setSheet(null)} onPick={(kind, draft) => (kind === 'bill' ? add(draft) : setSheet({ kind, draft }))} />}
      {sheet?.kind === 'rule' && <RecurringSheet original={sheet.original} draft={sheet.draft} onClose={() => { setSheet(null); if (!sheet.original) setTab('bill'); }} />}
      {sheet?.kind === 'sub' && <SubSheet original={sheet.original} onClose={() => { setSheet(null); if (!sheet.original) setTab('bill'); }} />}
      {sheet?.kind === 'edit' && <BillSheet original={sheet.bill && readBills(data.settings).find((b) => b.id === sheet.bill.id)} draft={sheet.draft} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'detail' && <DetailSheet bill={sheet.bill} onPay={() => pay(sheet.bill)} onEdit={() => setSheet({ kind: 'edit', bill: sheet.bill })} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'pay' && <PaySheet bill={sheet.bill} onClose={() => setSheet(null)} />}
    </Page>
  );
}
