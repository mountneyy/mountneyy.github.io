// 「更多」選單，以及範本、固定收支、分類的管理頁
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Group, Icon, Item, MoveButtons, Money, Page, Section, Seg, Sheet, Toggle, back, go, useAction, useUI, Tile, categoryIcon, IconPicker } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { exceptionSource, parentOptions, validateCategory } from '../lib/categories.js';
import { SplitFields, SplitRow, normSplit, splitError } from '../ui/SplitRule.jsx';
import { describe, nextDate, splitMine, UNIT_LABEL } from '../lib/recurring.js';
import { currentBill, dueBills, readBills, shortDate } from '../lib/bills.js';
import { TXN_LABEL } from '../lib/ledger.js';
import { todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';

/** 「更多」的項目：[頁面, 圖示, 名稱, 小字]。性質一樣的放同一頁，入口越少越好找 */
export function useMoreLinks() {
  const { data, user } = useLedger();
  const today = todayStr();
  const bills = readBills(data.settings).filter((b) => !b.ended);
  const due = dueBills(bills.map((b) => currentBill(b, { accById: data.accById, txns: data.transactions }, today)), today).length;
  const fo = data.friendsOwe; const owe = fo ? Math.round(data.balances.get(fo.id) ?? 0) : 0;
  return [
    ['hamster', 'paw', '養倉鼠', data.settings.hamster ? `瓜子 ${data.settings.hamster.seeds}` : '記帳可獲得瓜子'],
    ['transactions', 'doc', '明細', '搜尋與篩選所有交易'],
    ['bills', 'receipt', '固定收支', due ? `${due} 筆即將到期` : '帳單、訂閱、保險、稅金'],
    ['people', 'people', '分帳', owe > 0 ? `待收 ${owe.toLocaleString()}` : owe < 0 ? `待還 ${(-owe).toLocaleString()}` : '旅行、室友、聚餐、代墊款'],
    ['budget', 'wallet', '預算與目標', data.settings.budget?.total ? `每月 ${Number(data.settings.budget.total).toLocaleString()}` : '每月預算、儲蓄目標'],
    ...(user.device && !data.accounts.some((a) => a.type === 'brokerage') ? [] : [['stocks', 'stock', '股票', `${data.holdings.length} 檔持股`]]),
    ['year', 'calendar', '年度回顧', '年度收支分析'],
    user.device ? ['templates', 'bolt', '範本', '常用交易一鍵記帳'] : ['auto', 'bolt', '快速記帳', '刷卡自動記帳、捷徑、範本'],
    ['categories', 'tag', '分類', '新增、改名、排序'],
    ['files', 'upload', '匯入與匯出', '電子發票、CWMoney、CSV'],
    ['settings', 'gear', '設定', user.demo ? '範例' : user.device ? '備份、外觀' : user.email],
  ];
}

/** 只有幾個連結的小頁 */
function Hub({ title, links }) {
  return (
    <Page title={title} onBack={() => back('more')}>
      <div className="list">{links.map(([href, icon, name, sub]) => <Item key={href} href={`#${href}`} left={<Tile name={icon} />} title={name} sub={sub} chevron />)}</div>
    </Page>
  );
}
export function AutoHub() {
  const { data } = useLedger();
  return <Hub title="快速記帳" links={[
    ['cards', 'card', '刷卡自動記帳', '由銀行通知自動建立'],
    ['inbox', 'phone', 'iPhone 捷徑', '使用 Siri 記帳'],
    ['templates', 'bolt', '範本', data.templates.length ? `${data.templates.length} 個` : '常用交易一鍵記帳'],
  ]} />;
}
export const FilesHub = () => <Hub title="匯入與匯出" links={[['invoices', 'receipt', '匯入電子發票', '找出漏記的消費、補上品項'], ['import', 'upload', '從其他 App 匯入', 'CWMoney、Money+'], ['export', 'download', '匯出 CSV', '可用 Excel 開啟']]} />;

export function More() {
  const links = new Map(useMoreLinks().map((l) => [l[0], l]));
  const groups = [['', ['hamster']], ['', ['people', 'transactions', 'bills', 'budget', 'stocks', 'year']], ['', ['auto', 'templates', 'categories', 'files', 'settings']]];
  return (
    <Page title="更多">
      {groups.map(([label, keys]) => (
        <Section key={keys[0]} title={label || undefined}>
          <div className="list">
            {keys.map((k) => links.get(k)).filter(Boolean).map(([href, icon, title, sub]) => (
              <Item key={href} href={`#${href}`} left={<Tile name={icon} />} title={title} sub={sub || undefined} chevron />
            ))}
          </div>
        </Section>
      ))}
    </Page>
  );
}

// ---------------------------------------------------------------------
// 範本
// ---------------------------------------------------------------------
function TemplateSheet({ original, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [f, setF] = useState(() => original ? { ...original, amount: original.amount ?? '' } : { name: '', mode: 'fill', type: 'expense', account_id: null, to_account_id: null, category_id: null, amount: '', note: '', is_exception: false });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  async function save() {
    if (!f.name.trim()) return setErr('請輸入名稱');
    if (f.mode === 'instant') {
      if (!(Number(f.amount) > 0)) return setErr('直接記帳需設定金額');
      if (!f.account_id) return setErr('直接記帳需設定帳戶');
      if (f.type === 'transfer' ? !f.to_account_id || f.to_account_id === f.account_id : !f.category_id) return setErr(f.type === 'transfer' ? '轉出與轉入帳戶不可相同' : '直接記帳需設定分類');
    }
    if (f.amount !== '' && Number.isNaN(Number(f.amount))) return setErr('金額格式不正確');
    if (await run(() => actions.saveTemplate(f, original), '已儲存範本')) onClose();
  }
  async function remove() {
    if (!(await confirm(`刪除範本「${original.name}」？`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.removeRows('templates', [original.id]), '已刪除')) onClose();
  }
  return (
    <Sheet title={original ? '編輯範本' : '新增範本'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" value={f.name} onChange={set('name')} placeholder="例如：早餐、悠遊卡加值" /></Field>
        <Seg value={f.type} onChange={(t) => setF((x) => ({ ...x, type: t, category_id: data.tree.byId.get(x.category_id)?.kind === t ? x.category_id : null }))} options={['expense', 'income', 'transfer'].map((v) => ({ value: v, label: TXN_LABEL[v] }))} />
        <div className="formlist">
          <div className="frow"><span className="lbl">{f.type === 'transfer' ? '轉出' : '帳戶'}</span><div className="ctrl"><AccountSelect className="" value={f.account_id} onChange={set('account_id')} allowEmpty placeholder="記帳時選擇" /></div></div>
          {f.type === 'transfer'
            ? <div className="frow"><span className="lbl">轉入</span><div className="ctrl"><AccountSelect className="" value={f.to_account_id} onChange={set('to_account_id')} allowEmpty placeholder="記帳時選擇" /></div></div>
            : <div className="frow"><span className="lbl">分類</span><div className="ctrl"><CategoryButton kind={f.type} value={f.category_id} onChange={set('category_id')} placeholder="記帳時選擇" /></div></div>}
          <div className="frow"><label htmlFor="tamt">金額</label><div className="ctrl"><input id="tamt" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder={f.mode === 'instant' ? '必填' : '選填'} /></div></div>
          <div className="frow"><label htmlFor="tnote">備註</label><div className="ctrl"><input id="tnote" value={f.note} onChange={set('note')} placeholder="選填" /></div></div>
        </div>
        <Group label="點選範本時">
          <Seg value={f.mode} onChange={set('mode')} options={[{ value: 'fill', label: '開啟編輯' }, { value: 'instant', label: '直接記帳' }]} />
        </Group>
        {err && <div className="error">{err}</div>}
        {original && <button className="btn danger block" onClick={remove} disabled={busy}>刪除範本</button>}
      </div>
    </Sheet>
  );
}

export function Templates() {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const [edit, setEdit] = useState(null);
  const [sorting, setSorting] = useState(false);
  const list = [...data.templates].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'zh-Hant'));
  const ids = list.map((t) => t.id);
  return (
    <Page title="範本" onBack={() => back('auto')} right={<>
      {list.length > 1 && <button className="link" onClick={() => setSorting(!sorting)}>{sorting ? '完成' : '排序'}</button>}
      {!sorting && <button className="iconbtn" aria-label="新增範本" onClick={() => setEdit({})}><Icon name="plus" /></button>}
    </>}>
      {list.length > 0 && <div className="list">
        {list.length ? list.map((t) => {
          const acc = data.accById.get(t.account_id);
          if (sorting) {
            return (
              <Item key={t.id} title={t.name} chevron={false}>
                <MoveButtons ids={ids} id={t.id} label={t.name} onMove={(next) => run(() => actions.reorder('templates', next))} />
              </Item>
            );
          }
          return (
            <Item key={t.id} onClick={() => setEdit(t)} title={<>{t.mode === 'instant' && <span className="badge accent">一鍵</span>} {t.name}</>}
              sub={[TXN_LABEL[t.type], t.category_id && data.tree.path(t.category_id), acc?.name].filter(Boolean).join(' · ')}
              value={t.amount != null ? <Money value={t.amount} currency={acc?.currency} /> : <span className="muted small">未設定</span>} />
          );
        }) : null}
      </div>}
      {!list.length && <Empty pose="hamster_t_look" title="尚無範本" action={<button type="button" className="btn primary" onClick={() => setEdit({})}>新增範本</button>}>將常用交易存為範本，一鍵完成記帳</Empty>}
      {edit && <TemplateSheet original={edit.id ? edit : null} onClose={() => setEdit(null)} />}
    </Page>
  );
}

// ---------------------------------------------------------------------
// 固定收支
// ---------------------------------------------------------------------
export function RecurringSheet({ original, draft, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const linkedSub = original ? data.subscriptions.some((s) => s.recurring_id === original.id) : false;
  const [f, setF] = useState(() => original ? { ...original, amount: String(Number(original.amount)), end_date: original.end_date ?? '', subscription: linkedSub }
    : { name: '', type: 'expense', account_id: null, to_account_id: null, category_id: null, amount: '', note: '', interval_unit: 'month', interval_count: 1, start_date: todayStr(), end_date: '', active: true, ...draft });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));
  async function save() {
    if (!f.name.trim()) return setErr('請輸入名稱');
    if (!(Number(f.amount) >= 0) || f.amount === '') return setErr('請輸入金額');
    if (!f.account_id) return setErr('請選擇帳戶');
    if (f.type === 'transfer' ? !f.to_account_id || f.to_account_id === f.account_id : !f.category_id) return setErr(f.type === 'transfer' ? '轉出與轉入帳戶不可相同' : '請選擇分類');
    if (!(Number(f.interval_count) >= 1)) return setErr('週期至少為 1');
    if (f.end_date && f.end_date < f.start_date) return setErr('結束日期不可早於開始日期');
    if (f.type === 'expense' && splitError(f.split, f.amount)) return setErr(splitError(f.split, f.amount));
    if (await run(() => actions.saveRecurring({ ...f, split: f.type === 'expense' ? normSplit(f.split) : null, subscription: f.type === 'expense' ? !!f.subscription : false }, original), '已儲存')) onClose();
  }
  async function remove() {
    if (!(await confirm(`刪除「${original.name}」？已記錄的帳目會保留，待確認項目會一併刪除。`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.removeRows('recurring_rules', [original.id]), '已刪除')) onClose();
  }
  return (
    <Sheet title={original ? '編輯固定收支' : '新增固定收支'} onClose={onClose} onSave={save} saving={busy} full>
      <div className="form">
        <Field label="名稱"><input className="input" value={f.name} onChange={set('name')} placeholder="例如：房租、Netflix" /></Field>
        <Seg value={f.type} onChange={(t) => setF((x) => ({ ...x, type: t, category_id: data.tree.byId.get(x.category_id)?.kind === t ? x.category_id : null }))} options={['expense', 'income', 'transfer'].map((v) => ({ value: v, label: TXN_LABEL[v] }))} />
        <div className="formlist">
          <div className="frow"><label htmlFor="ramt">金額</label><div className="ctrl"><input id="ramt" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="選填" /></div></div>
          <div className="frow"><span className="lbl">{f.type === 'transfer' ? '轉出' : '帳戶'}</span><div className="ctrl"><AccountSelect className="" value={f.account_id} onChange={set('account_id')} /></div></div>
          {f.type === 'transfer'
            ? <div className="frow"><span className="lbl">轉入</span><div className="ctrl"><AccountSelect className="" value={f.to_account_id} onChange={set('to_account_id')} placeholder="選擇轉入帳戶" /></div></div>
            : <div className="frow"><span className="lbl">分類</span><div className="ctrl"><CategoryButton kind={f.type} value={f.category_id} onChange={set('category_id')} /></div></div>}
          <div className="frow"><label htmlFor="rnote">備註</label><div className="ctrl"><input id="rnote" value={f.note} onChange={set('note')} placeholder="選填" /></div></div>
          {f.type === 'expense' && (
            <div className="frow"><span className="lbl">訂閱</span><span className="grow small muted">列入訂閱管理</span>
              <Toggle label="訂閱" checked={!!f.subscription} onChange={(v) => setF((x) => ({ ...x, subscription: v }))} /></div>
          )}
          {f.type === 'expense' && <SplitRow value={f.split} onChange={set('split')} />}
        </div>
        {f.type === 'expense' && <SplitFields value={f.split} amount={f.amount} onChange={set('split')} />}
        <Field label="週期">
          <div className="row-flex">
            <span>每</span>
            <input className="input num" style={{ width: 80 }} inputMode="numeric" value={f.interval_count} onChange={set('interval_count')} />
            <select className="input grow" value={f.interval_unit} onChange={set('interval_unit')}>
              {Object.entries(UNIT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </Field>
        <div className="grid2">
          <Field label="開始日期"><input className="input" type="date" value={f.start_date} onChange={set('start_date')} /></Field>
          <Field label="結束日期" hint="選填"><input className="input" type="date" value={f.end_date} onChange={set('end_date')} /></Field>
        </div>
        <div className="row-flex"><span className="grow">到期提醒<div className="small muted">到期時加入首頁「待確認」</div></span><Toggle label="到期提醒" checked={f.active} onChange={set('active')} /></div>
        {err && <div className="error">{err}</div>}
        {original && <button className="btn danger block" onClick={remove} disabled={busy}>刪除</button>}
      </div>
    </Sheet>
  );
}

/** 每次金額一樣的（房租、薪水）：固定收支頁的一段；勾了「訂閱」的列在訂閱那段 */
export function RecurringSection() {
  const { data } = useLedger();
  const [edit, setEdit] = useState(null);
  const subs = new Set(data.subscriptions.map((s) => s.recurring_id).filter(Boolean));
  const rows = data.recurring_rules.filter((r) => !subs.has(r.id));
  if (!rows.length) return null;
  return (
    <Section title="固定金額">
      <div className="list">
        {rows.map((r) => {
          const acc = data.accById.get(r.account_id);
          const nd = nextDate(r);
          return (
            <Item key={r.id} left={<Tile name={r.category_id ? categoryIcon(data.tree, r.category_id) : 'repeat'} />} onClick={() => setEdit(r)} title={<>{r.name}{!r.active && <span className="badge"> 暫停</span>}</>}
              sub={`${nd ? `下次 ${shortDate(nd, todayStr())}` : '已結束'} · ${describe(r)}${r.split ? ` · 分帳${r.split.mode === 'equal' ? ` ${r.split.people} 人` : ''}` : ''}`}
              value={<Money value={r.amount} currency={acc?.currency} tone={r.type === 'expense' ? 'expense' : r.type === 'income' ? 'income' : ''} />} />
          );
        })}
      </div>
      {edit && <RecurringSheet original={edit} onClose={() => setEdit(null)} />}
    </Section>
  );
}

// ---------------------------------------------------------------------
// 分類
// ---------------------------------------------------------------------
function CategorySheet({ original, kind, parentId, onClose }) {
  const { data, actions } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [f, setF] = useState(() => original ? { ...original } : { name: '', kind, parent_id: parentId ?? null, archived: false });
  const [err, setErr] = useState('');
  const opts = useMemo(() => parentOptions(data.tree, f.kind, original?.id), [data.tree, f.kind, original?.id]);
  const used = original && data.transactions.some((t) => t.category_id === original.id);
  const hasKids = original && data.tree.byId.get(original.id)?.children.length > 0;
  const excList = data.settings.exceptionCats ?? [];
  const excWas = !!original && excList.includes(original.id);
  const [exc, setExc] = useState(excWas);
  const [applyPast, setApplyPast] = useState(true);
  const inherited = f.parent_id ? exceptionSource(data.tree, f.parent_id, excList) : null;
  const pastCount = original && exc && !excWas ? actions.pastNotException(original.id).length : 0;
  async function save() {
    const e = validateCategory(data.tree, { ...f, id: original?.id });
    if (e) return setErr(e);
    const ok = await run(async () => {
      const saved = await actions.saveCategory(f, original);
      if (exc !== excWas) await actions.setCategoryException(saved.id, exc, exc && applyPast);
    }, '已儲存');
    if (ok) onClose();
  }
  async function remove() {
    if (used) return setErr('此分類已有交易，無法刪除，請改為隱藏。');
    if (hasKids) return setErr('請先刪除或移動子分類。');
    if (!(await confirm(`刪除分類「${original.name}」？`, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.removeRows('categories', [original.id]), '已刪除')) onClose();
  }
  return (
    <Sheet title={original ? '編輯分類' : '新增分類'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" value={f.name} maxLength={30} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!original && <Seg value={f.kind} onChange={(k) => setF({ ...f, kind: k, parent_id: null })} options={[{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }]} />}
        <Field label="上層分類">
          <select className="input" value={f.parent_id ?? ''} onChange={(e) => setF({ ...f, parent_id: e.target.value || null })}>
            <option value="">無（主分類）</option>
            {opts.map((o) => <option key={o.id} value={o.id}>{'　'.repeat(o.depth - 1)}{o.label}</option>)}
          </select>
        </Field>
        <Group label="圖示">
          <IconPicker value={f.icon ?? null} onChange={(v) => setF({ ...f, icon: v })} tone={f.kind === 'income' ? 'income' : ''}
            auto={categoryIcon({ ...data.tree, chain: () => [...(f.parent_id ? data.tree.chain(f.parent_id) : []), { name: f.name, icon: null }] }, 'x')} />
        </Group>
        {!data.useExc ? null : inherited
          ? <div className="row-flex"><span className="grow">列為例外支出<div className="small muted">套用「{inherited.name}」的設定</div></span><Toggle label="列為例外支出" checked disabled onChange={() => {}} /></div>
          : <div className="row-flex"><span className="grow">列為例外支出<div className="small muted">此分類的交易自動標記為例外</div></span><Toggle label="列為例外支出" checked={exc} onChange={setExc} /></div>}
        {data.useExc && pastCount > 0 && (
          <div className="row-flex"><span className="grow">套用至過去 {pastCount} 筆交易</span><Toggle label="套用至過去的交易" checked={applyPast} onChange={setApplyPast} /></div>
        )}
        {original && <div className="row-flex"><span className="grow">隱藏分類<div className="small muted">記帳時不顯示，既有紀錄會保留</div></span><Toggle label="隱藏分類" checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} /></div>}
        {original?.system_key && <p className="small muted">系統內建分類，無法刪除。</p>}
        {err && <div className="error">{err}</div>}
        {original && !original.system_key && <button className="btn danger block" onClick={remove} disabled={busy}>刪除分類</button>}
      </div>
    </Sheet>
  );
}

export function Categories() {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const [sorting, setSorting] = useState(false);
  const [kind, setKind] = useState('expense');
  const [edit, setEdit] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(() => new Set()); // 展開的分類，預設全部收起
  const toggle = (id) => setOpen((o) => { const x = new Set(o); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const counts = useMemo(() => {
    const m = new Map();
    data.transactions.forEach((t) => t.category_id && m.set(t.category_id, (m.get(t.category_id) ?? 0) + 1));
    return m;
  }, [data.transactions]);
  const rows = [];
  const walk = (n, depth) => {
    if (n.archived && !showArchived) return;
    const kids = n.children.filter((c) => showArchived || !c.archived);
    rows.push({ n, depth, kids: kids.length });
    if (open.has(n.id)) kids.forEach((c) => walk(c, depth + 1));
  };
  data.tree.roots[kind].forEach((r) => walk(r, 0));
  // 收起來時顯示整個分類（含子分類）的筆數
  const total = (n) => { let x = 0; for (const id of data.tree.descendants(n.id)) x += counts.get(id) ?? 0; return x; };
  const parents = [];
  const collect = (n) => { if (n.children.length) { parents.push(n.id); n.children.forEach(collect); } };
  data.tree.roots[kind].forEach(collect);
  const allOpen = parents.length > 0 && parents.every((id) => open.has(id));
  const fold = (n, kids) => (kids
    ? <button className="iconbtn fold" aria-expanded={open.has(n.id)} aria-label={`${open.has(n.id) ? '收起' : '展開'}「${n.name}」`} onClick={() => toggle(n.id)}><Icon name="chev" /></button>
    : <span className="fold-gap" />);
  return (
    <Page title="分類" onBack={() => back('more')} right={<>
      <button className="link" onClick={() => setSorting(!sorting)}>{sorting ? '完成' : '排序'}</button>
      {!sorting && <button className="iconbtn" aria-label="新增分類" onClick={() => setEdit({ kind })}><Icon name="plus" /></button>}
    </>}>
      <Seg value={kind} onChange={setKind} options={[{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }]} />
      <div className="row-flex">
        <span className="grow" />
        <button className="link small" style={{ flex: 'none' }} onClick={() => setOpen(allOpen ? new Set() : new Set(parents))}>{allOpen ? '全部收起' : '全部展開'}</button>
      </div>
      <div className="list">
        {rows.map(({ n, depth, kids }) => (sorting ? (
          <div key={n.id} className={`item cat-row depth-${depth}`} style={{ paddingTop: 0, paddingBottom: 0 }}>
            {fold(n, kids)}
            <div className="main"><div className="title">{n.name}</div></div>
            <MoveButtons label={n.name} id={n.id}
              ids={(n.parent_id ? data.tree.byId.get(n.parent_id).children : data.tree.roots[kind]).filter((c) => showArchived || !c.archived).map((c) => c.id)}
              onMove={(ids) => run(() => actions.reorder('categories', ids))} />
          </div>
        ) : (
          <div key={n.id} className={`item cat-row depth-${depth}`} style={{ paddingTop: 0, paddingBottom: 0 }}>
            {fold(n, kids)}
            {depth === 0 && <Tile name={categoryIcon(data.tree, n.id)} tone={kind === 'income' ? 'income' : ''} size={34} />}
            <button className="item" style={{ padding: '10px 0', flex: 1 }} onClick={() => setEdit({ original: n })}>
              <div className="main">
                <div className="title" style={depth === 0 ? { fontWeight: 600 } : undefined}>{n.name}{n.archived && <span className="badge"> 已隱藏</span>}{n.system_key && <span className="badge"> 系統</span>}{(data.settings.exceptionCats ?? []).includes(n.id) && <span className="badge"> 例外</span>}</div>
                {kids > 0 && !open.has(n.id) && <div className="sub">{kids} 個子分類</div>}
              </div>
              <span className="small muted num">{(kids && !open.has(n.id) ? total(n) : counts.get(n.id)) ? `${kids && !open.has(n.id) ? total(n) : counts.get(n.id)} 筆` : ''}</span>
            </button>
            {depth < 2 ? <button className="iconbtn" style={{ width: 40, height: 40, color: 'var(--muted)' }} onClick={() => { setOpen((o) => new Set(o).add(n.id)); setEdit({ kind, parentId: n.id }); }} aria-label={`在「${n.name}」底下新增子分類`} title="新增子分類"><Icon name="plus" /></button>
              : <span style={{ width: 40 }} />}
          </div>
        )))}
      </div>
      <label className="row-flex small"><span className="grow">顯示隱藏的分類</span><Toggle label="顯示隱藏的分類" checked={showArchived} onChange={setShowArchived} /></label>
      {edit && <CategorySheet original={edit.original} kind={edit.kind ?? kind} parentId={edit.parentId} onClose={() => setEdit(null)} />}
    </Page>
  );
}

