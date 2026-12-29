// 匯入電子發票：財政部平台匯出的 CSV → 漏記的補記、記過的補上買了什麼。檔案只在這台裝置讀，不上傳
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Money, Page, Section, back, go, useAction, useUI } from '../ui/kit.jsx';
import { AccountSelect, CategoryPicker } from '../ui/pickers.jsx';
import { guessInvoice, invoiceNote, itemsText, matchInvoices, noteFor, parseInvoices, remember, shopName } from '../lib/invoice.js';
import { readText } from '../lib/sheetfile.js';
import { exceptionSource } from '../lib/categories.js';
import { uid } from '../lib/ledger.js';
import { fmt } from '../lib/money.js';
import { friendlyError } from '../data/errors.js';

const when = (iso) => { const d = new Date(iso); const p = (x) => String(x).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`; };

export default function Invoices() {
  const { data, actions } = useLedger();
  const { openEntry } = useUI();
  const [run, busy] = useAction();
  const [invs, setInvs] = useState(null);
  const [err, setErr] = useState('');
  const [answer, setAnswer] = useState({});  // 發票號碼 → 'same' 同一筆｜'new' 要另外記
  const [off, setOff] = useState({});        // 不要記的
  const [cats, setCats] = useState({});      // 自己選的分類
  const [picking, setPicking] = useState(null);
  const [fill, setFill] = useState(true);
  const [acc, setAcc] = useState(() => (data.accounts.find((a) => a.type === 'cash' && !a.hidden && a.currency === 'TWD') ?? data.accounts.find((a) => a.id === data.settings.defaultAccountId))?.id ?? '');
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);

  async function onFile(e) {
    const file = e.target.files?.[0]; if (!file) return;
    setErr('');
    try {
      const list = parseInvoices(await readText(await file.arrayBuffer(), '發票號碼'));
      if (!list.length) throw new Error('檔案內沒有發票');
      setInvs(list); setAnswer({}); setOff({}); setCats({}); setResult(null);
    } catch (ex) { setErr(friendlyError(ex)); e.target.value = ''; }
  }

  const rows = useMemo(() => (invs ? matchInvoices(invs, { txns: data.transactions, friendsOweId: data.friendsOwe?.id, known: data.settings.invoices, tree: data.tree }) : [])
    .map((r) => { const a = answer[r.inv.no]; return a === 'same' && r.txn ? { ...r, state: 'done' } : a === 'new' && r.state !== 'done' ? { ...r, state: 'new', txn: null } : r; }), [invs, data, answer]);
  const of = (s) => rows.filter((r) => r.state === s);
  const fresh = useMemo(() => rows.filter((r) => r.state === 'new').map((r) => ({ ...r, guesses: guessInvoice(r.inv, rows, { txns: data.transactions, tree: data.tree }) })), [rows, data]);
  const ask = of('ask'); const done = of('done'); const skipped = of('skip');
  const fills = done.map((r) => ({ ...r, note: noteFor(r.txn, r.inv, data.pending_items) })).filter((r) => r.note);
  const catOf = (r) => cats[r.inv.no] ?? r.guesses[0];
  const add = fresh.filter((r) => !off[r.inv.no]);
  const missing = add.filter((r) => !catOf(r)).length;
  const nFill = fill ? fills.length : 0;

  async function save() {
    await run(async () => {
      if (add.length && !data.accById.get(acc)) throw new Error('請選擇付款帳戶');
      if (missing) throw new Error(`還有 ${missing} 筆未選擇分類`);
      const marks = done.map((r) => ({ inv: r.inv, id: r.txn.id }));
      const total = add.length + nFill; let n = 0; const count = { add: 0, fill: 0 };
      const remind = (extra = []) => actions.updateSettings({ invoices: remember(data.settings.invoices, [...marks, ...extra]) });
      try {
        for (const r of add) {
          setProgress({ done: n++, total }); const id = uid(); const category_id = catOf(r);
          await actions.saveTxn({ id, type: 'expense', amount: r.inv.total, account_id: acc, category_id, occurred_at: r.inv.at, note: invoiceNote(r.inv), fx_rate: 1,
            is_exception: data.useExc && !!exceptionSource(data.tree, category_id, data.settings.exceptionCats), source: 'manual' });
          marks.push({ inv: r.inv, id }); count.add++;
        }
        if (fill) for (const r of fills) { setProgress({ done: n++, total }); await actions.updateRow('transactions', r.txn.id, { note: r.note }); count.fill++; }
        await remind(fresh.filter((r) => off[r.inv.no]).map((r) => ({ inv: r.inv })));
        setResult(count); setInvs(null);
      } catch (e) { await remind().catch(() => {}); throw e; } finally { setProgress(null); }
    });
  }

  const edit = (r) => openEntry({ initial: { type: 'expense', amount: r.inv.total, note: invoiceNote(r.inv), occurred_at: r.inv.at, account_id: acc || undefined, category_id: catOf(r) } });
  const main = (r) => <div className="main"><div className="title">{shopName(r.inv.seller)}</div><div className="sub">{when(r.inv.at)}{itemsText(r.inv) && ` · ${itemsText(r.inv)}`}</div></div>;

  return (
    <Page title="匯入電子發票" onBack={() => (invs && !busy ? setInvs(null) : back('files'))}>
      {!invs && (
        <>
          {result && <div className="notice" role="status">匯入完成：新增 {result.add} 筆、補上 {result.fill} 筆品項。</div>}
          <div className="card prose">
            <p style={{ marginTop: 0 }}>用手機條碼載具的消費明細，找出漏記的消費，並為已記的帳補上購買品項。</p>
            <ol>
              <li>登入<a href="https://www.einvoice.nat.gov.tw/" target="_blank" rel="noreferrer">財政部電子發票整合服務平台</a></li>
              <li>點選「手機條碼發票查詢」，選擇日期並下載 CSV</li>
              <li>回到這裡選擇檔案</li>
            </ol>
            <p className="small muted">檔案僅在此裝置讀取，不會上傳。消費後約 2 天才查得到發票。</p>
          </div>
          <Field label="消費明細（CSV）"><input className="input file" type="file" accept=".csv,text/csv" onChange={onFile} /></Field>
          {err && <div className="error" role="alert">{err}</div>}
          {result && <button type="button" className="btn block" onClick={() => go('transactions')}>查看交易紀錄</button>}
        </>
      )}
      {invs && (
        <>
          <div className="card inv-sum"><div><b>{rows.length}</b><span>張發票</span></div><div><b>{done.length}</b><span>已記帳</span></div><div><b>{fresh.length}</b><span>未記帳</span></div>{ask.length > 0 && <div><b>{ask.length}</b><span>待確認</span></div>}{skipped.length > 0 && <div><b>{skipped.length}</b><span>不記帳</span></div>}</div>

          {ask.length > 0 && (
            <Section title={`待確認（${ask.length}）`}>
              <div className="list">
                {ask.map((r) => {
                  const t = r.txn; const to = t.type === 'transfer';
                  return (
                    <div key={r.inv.no} className="item inv">
                      {main(r)}<Money value={r.inv.total} tone="expense" />
                      <div className="sub ask">與{to ? '轉帳' : '已記的'}「{to ? `${data.accById.get(t.account_id)?.name ?? ''} → ${data.accById.get(t.to_account_id)?.name ?? ''}` : t.note || data.tree.byId.get(t.category_id)?.name || '支出'}」（{when(t.occurred_at)}，{fmt(t.amount, data.accById.get(t.account_id)?.currency)}）是否為同一筆？</div>
                      <div className="row-flex inv-act">
                        <button type="button" className="btn small" onClick={() => setAnswer((s) => ({ ...s, [r.inv.no]: 'new' }))}>分開記帳</button>
                        <button type="button" className="btn small primary" onClick={() => setAnswer((s) => ({ ...s, [r.inv.no]: 'same' }))}>同一筆</button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </Section>
          )}

          <Section title={`未記帳（${fresh.length}）`}>
            {fresh.length === 0 ? <Empty>沒有漏記的消費</Empty> : (
              <>
                <div className="card inv-acc"><Field label="付款帳戶" hint="發票未記載付款方式"><AccountSelect value={acc} onChange={setAcc} filter={(a) => a.currency === 'TWD' && !['friends_owe', 'brokerage'].includes(a.type)} /></Field></div>
                <div className="list">
                  {fresh.map((r) => {
                    const no = r.inv.no; const cur = catOf(r); const chips = [...new Set([...(cats[no] && !r.guesses.includes(cats[no]) ? [cats[no]] : []), ...r.guesses])];
                    return (
                      <div key={no} className={`item inv${off[no] ? ' off' : ''}`}>
                        <button type="button" className={`tick${off[no] ? '' : ' on'}`} aria-pressed={!off[no]} aria-label={`記帳：${shopName(r.inv.seller)} ${fmt(r.inv.total)}`} onClick={() => setOff((s) => ({ ...s, [no]: !s[no] }))}>{!off[no] && <Icon name="check" />}</button>
                        {main(r)}<Money value={r.inv.total} tone="expense" />
                        {!off[no] && (
                          <div className="chips wrap pend-cats" role="group" aria-label="分類">
                            {chips.map((id) => <button key={id} type="button" className="chip" aria-pressed={cur === id} onClick={() => setCats((s) => ({ ...s, [no]: id }))}>{data.tree.byId.get(id).name}</button>)}
                            <button type="button" className="chip" onClick={() => setPicking(r)}>{chips.length ? '其他分類' : '選擇分類'}</button>
                            <button type="button" className="link inv-edit" onClick={() => edit(r)}>編輯</button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </Section>

          {(done.length > 0 || skipped.length > 0) && (
            <Section title={`已記帳（${done.length}）`}>
              {fills.length > 0 && (
                <button type="button" className="card inv-fill" aria-pressed={fill} onClick={() => setFill((x) => !x)}>
                  <span className={`tick${fill ? ' on' : ''}`}>{fill && <Icon name="check" />}</span>
                  <span className="main"><b>補上 {fills.length} 筆的店名與品項</b><small className="muted">寫入備註，不會更改你自行輸入的內容</small></span>
                </button>
              )}
              <details className="card inv-done">
                <summary>查看明細</summary>
                {done.map((r) => { const f = fills.find((x) => x.inv === r.inv); return <div key={r.inv.no} className="inv-line"><span className="main">{f && fill ? f.note : r.txn.note || itemsText(r.inv) || shopName(r.inv.seller)}<small className="muted">{when(r.txn.occurred_at)}{r.txn.category_id && ` · ${data.tree.byId.get(r.txn.category_id)?.name ?? ''}`}</small></span><Money value={r.inv.total} /></div>; })}
                {skipped.map((r) => <div key={r.inv.no} className="inv-line"><span className="main">{invoiceNote(r.inv)}<small className="muted">先前選擇不記帳</small></span><button type="button" className="btn small" onClick={() => setAnswer((s) => ({ ...s, [r.inv.no]: 'new' }))}>記帳</button></div>)}
              </details>
            </Section>
          )}

          {progress && <div className="card" role="status" style={{ display: 'grid', gap: 8 }}><span className="small">匯入中… {progress.done}/{progress.total}</span><div className="progress"><i style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div></div>}
          <button type="button" className="btn primary block" disabled={busy || !(add.length + nFill)} onClick={save}>
            {add.length + nFill ? [add.length && `新增 ${add.length} 筆`, nFill && `補上 ${nFill} 筆品項`].filter(Boolean).join('、') : '沒有需要匯入的內容'}
          </button>
          {ask.length > 0 && <p className="small muted center">待確認的 {ask.length} 筆未處理前不會匯入</p>}
        </>
      )}
      {picking && <CategoryPicker kind="expense" value={catOf(picking)} onClose={() => setPicking(null)} onPick={(id) => { setCats((s) => ({ ...s, [picking.inv.no]: id })); setPicking(null); }} />}
    </Page>
  );
}
