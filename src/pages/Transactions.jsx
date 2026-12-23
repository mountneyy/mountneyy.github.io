// 明細：按月份（或自訂期間、全部）看交易；可依帳戶、分類、備註、類型、例外、金額篩選
import { useMemo, useState, useDeferredValue } from 'react';
import { useLedger } from '../store.jsx';
import { Icon, Page, Seg, back } from '../ui/kit.jsx';
import { TxnList } from '../ui/TxnList.jsx';
import { PeriodNav } from '../ui/PeriodPicker.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { monthLabel, monthRange, thisMonth, todayStr, ymd, tms } from '../lib/dates.js';
import { summarize, twdOf } from '../lib/ledger.js';
import { fmt } from '../lib/money.js';

const NONE = { type: 'all', exc: 'all', min: '', max: '' };
const num = (v) => { const n = Number(String(v).replace(/[,\s$]/g, '')); return v !== '' && Number.isFinite(n) ? n : null; };

/** 進階篩選條件（純函式，方便測試） */
export function matchAdvanced(t, f) {
  if (f.type !== 'all' && (t.refund_of ? 'expense' : t.type) !== f.type) return false;
  if (f.exc === 'only' && !t.is_exception) return false;
  if (f.exc === 'no' && t.is_exception) return false;
  const v = twdOf(t);
  const lo = num(f.min); const hi = num(f.max);
  if (lo != null && v < lo) return false;
  if (hi != null && v > hi) return false;
  return true;
}

export default function Transactions() {
  const { data } = useLedger();
  const [month, setMonth] = useState(thisMonth());
  const [period, setPeriod] = useState('month'); // month | custom | all
  const [range, setRange] = useState(() => ({ from: ymd(monthRange(thisMonth()).from), to: todayStr() }));
  const [accountId, setAccountId] = useState(null);
  const [kind, setKind] = useState('expense');
  const [categoryId, setCategoryId] = useState(null);
  const [q, setQ] = useState('');
  const [adv, setAdv] = useState(NONE);
  const [showAdv, setShowAdv] = useState(false);
  const lo$ = num(adv.min); const hi$ = num(adv.max);
  const tags = [
    accountId && { key: 'acc', label: data.accById.get(accountId)?.name ?? '帳戶', clear: () => setAccountId(null) },
    categoryId && { key: 'cat', label: data.tree.byId.get(categoryId)?.name ?? '分類', clear: () => setCategoryId(null) },
    adv.type !== 'all' && { key: 'type', label: { expense: '支出', income: '收入', transfer: '轉帳' }[adv.type], clear: () => setAdv((x) => ({ ...x, type: 'all' })) },
    adv.exc !== 'all' && { key: 'exc', label: adv.exc === 'no' ? '不含例外' : '只看例外', clear: () => setAdv((x) => ({ ...x, exc: 'all' })) },
    (lo$ != null || hi$ != null) && { key: 'amt', label: hi$ == null ? `${fmt(lo$)} 以上` : lo$ == null ? `${fmt(hi$)} 以下` : `${fmt(lo$)}～${fmt(hi$)}`, clear: () => setAdv((x) => ({ ...x, min: '', max: '' })) },
  ].filter(Boolean);
  const advCount = tags.length;
  const clearAll = () => { setAdv(NONE); setAccountId(null); setCategoryId(null); };

  const find = useDeferredValue(q); // 打字優先，清單晚一點點更新
  const list = useMemo(() => {
    let lo = -Infinity; let hi = Infinity;
    if (period === 'month') { const r = monthRange(month); lo = r.from.getTime(); hi = r.to.getTime(); }
    if (period === 'custom') { lo = new Date(`${range.from}T00:00:00`).getTime(); hi = new Date(`${range.to}T00:00:00`).getTime() + 86400e3; }
    const cats = categoryId ? data.tree.descendants(categoryId) : null;
    const text = find.trim().toLowerCase();
    const hit = text ? new Set(data.categories.filter((c) => data.tree.path(c.id).toLowerCase().includes(text)).map((c) => c.id)) : null;
    return data.transactions.filter((t) => {
      const ms = tms(t.occurred_at);
      if (ms < lo || ms >= hi) return false;
      if (accountId && t.account_id !== accountId && t.to_account_id !== accountId) return false;
      if (cats && !cats.has(t.category_id)) return false;
      if (text && !(t.note ?? '').toLowerCase().includes(text) && !(t.counterparty ?? '').toLowerCase().includes(text)
        && !hit.has(t.category_id)) return false;
      return matchAdvanced(t, adv);
    });
  }, [data, period, month, range, accountId, categoryId, find, adv]);
  // 退款算成負支出（跟報表一樣）
  const s = useMemo(() => summarize(list.map((t) => (t.refund_of ? { ...t, type: 'expense', amount: -Number(t.amount) } : t)), data.accById, { from: new Date(0), to: new Date(8.64e15) }), [list, data.accById]);
  const setA = (k) => (v) => setAdv((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));

  return (
    <Page title="明細" onBack={() => back('home')}>
      <Seg value={period} onChange={setPeriod} options={[{ value: 'month', label: '按月' }, { value: 'custom', label: '自訂期間' }, { value: 'all', label: '全部' }]} />
      {period === 'month' && (
        <PeriodNav mode="month" value={month} onChange={setMonth} label={monthLabel(month)} center />
      )}
      {period === 'custom' && (
        <div className="grid2">
          <input className="input" type="date" aria-label="從" value={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} />
          <input className="input" type="date" aria-label="到" value={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} />
        </div>
      )}
      <div className="row-flex">
        <input className="input grow" type="search" placeholder="搜尋備註、分類、對象" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="chip" aria-pressed={showAdv || advCount > 0} aria-expanded={showAdv} onClick={() => setShowAdv(!showAdv)}>
          篩選{advCount ? ` ${advCount}` : ''}
        </button>
      </div>
      {showAdv && (
        <div className="card form adv-filter">
          <div className="grid2">
            <AccountSelect value={accountId} onChange={setAccountId} includeHidden placeholder="所有帳戶" allowEmpty />
            <div className="input row-flex" style={{ padding: '0 8px' }}>
              <select aria-label="分類類型" value={kind} onChange={(e) => { setKind(e.target.value); setCategoryId(null); }} style={{ border: 0, background: 'none', width: 'auto' }}>
                <option value="expense">支出</option><option value="income">收入</option>
              </select>
              <div className="frow" style={{ padding: 0, minHeight: 0, flex: 1 }}><div className="ctrl"><CategoryButton kind={kind} value={categoryId} onChange={setCategoryId} placeholder="所有分類" /></div></div>
              {categoryId && <button className="link" onClick={() => setCategoryId(null)} aria-label="清除分類">✕</button>}
            </div>
          </div>
          <Seg label="類型" value={adv.type} onChange={setA('type')} options={[{ value: 'all', label: '全部' }, { value: 'expense', label: '支出' }, { value: 'income', label: '收入' }, { value: 'transfer', label: '轉帳' }]} />
          {data.useExc && <Seg label="例外" value={adv.exc} onChange={setA('exc')} options={[{ value: 'all', label: '含例外' }, { value: 'no', label: '不含例外' }, { value: 'only', label: '只看例外' }]} />}
          <div className="row-flex">
            <span className="small muted" style={{ flex: 'none' }}>金額</span>
            <input className="input num" inputMode="numeric" aria-label="最低金額" placeholder="最低" value={adv.min} onChange={setA('min')} />
            <span className="muted">～</span>
            <input className="input num" inputMode="numeric" aria-label="最高金額" placeholder="最高" value={adv.max} onChange={setA('max')} />
          </div>
          {advCount > 0 && <button type="button" className="link small" onClick={clearAll}>清除篩選</button>}
        </div>
      )}
      {!showAdv && tags.length > 0 && (
        <div className="chips">
          {tags.map((t) => <button key={t.key} type="button" className="chip tag-x" aria-label={`取消${t.label}`} onClick={t.clear}>{t.label}<Icon name="x" /></button>)}
        </div>
      )}
      <div className="row-flex small muted" style={{ justifyContent: 'space-between' }}>
        <span>{list.length} 筆</span>
        <span className="num">收入 {fmt(s.income)} · 支出 {fmt(s.expense)}</span>
      </div>
      <TxnList txns={list} accountId={accountId} empty="沒有符合的紀錄" />
    </Page>
  );
}
