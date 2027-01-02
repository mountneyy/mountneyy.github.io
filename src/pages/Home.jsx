// 首頁：本月收支與結餘、淨資產（含股票市值）、待確認清單、範本、最近明細
import { DeviceCards } from '../ui/Local.jsx';
import { BudgetCard } from './Budget.jsx';
import { Suspense, useMemo, useRef, useState } from 'react';
import { useLedger, remember } from '../store.jsx';
import { Empty, EyeButton, Icon, Money, Page, Section, Tile, go, useAction, useBal, useHideBalance, useUI } from '../ui/kit.jsx';
import { TxnRow } from '../ui/TxnList.jsx';
import { counts, summarize, twdOf } from '../lib/ledger.js';
import { fmt, round2 } from '../lib/money.js';
import { DividendSheet } from './Stocks.jsx';
import { addDays, dayLabel, localDate, monthRange, parseYmd, todayStr } from '../lib/dates.js';
import { describe, splitMine } from '../lib/recurring.js';
import { useBackupHealth } from '../ui/useBackup.js';
import { expiringSoon } from '../lib/subscriptions.js';
import { BILL_KINDS, billState, cardOwed, currentBill, dueBills, expiringPolicies, leftLabel, readBills, shortDate } from '../lib/bills.js';
import { groupList } from '../lib/grouplist.js';
import { activeTrip, tripDays, tripLinks, tripState, tripSummary } from '../lib/trips.js';
import { lazyPage } from '../ui/lazy.jsx';
import { HomeStocks } from './Stocks.jsx';
import { HamsterInvite, HomeHamster } from './Hamster.jsx';
import { POLICY_DATE } from '../config.js';
import { matchRecurring, recurringMaybeDone } from '../lib/cardMatch.js';
import { guessInbox } from '../lib/inboxGuess.js';

const VIA = { notify: '推播', applepay: 'Apple Pay', sms: '簡訊', email: 'Email', shortcut: '捷徑' };
const cardVia = (x) => (x?.vias ?? []).map((v) => VIA[v] ?? v).join('＋') || '刷卡';
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('zh-TW', { hour12: false, hour: '2-digit', minute: '2-digit' }) : '');

export function PendingList() {
  const { data, actions } = useLedger();
  const { openEntry, openTrade, confirm, toast } = useUI();
  const [run, busy] = useAction();
  const [divSheet, setDivSheet] = useState(null);   // 機器人送來的股息：打開股利表單確認
  const [all, setAll] = useState(false);
  const [chosen, setChosen] = useState({}); // 刷卡：自己點的分類（待確認 id → 分類 id）
  const pend0 = useMemo(() => data.pending.map((x) => { const p = guessInbox(x, data); return { ...p, match: matchRecurring(p, data), done: recurringMaybeDone(p, data) }; }), [data]);
  const pend = pend0.map((p) => (chosen[p.id] ? { ...p, payload: { ...p.payload, category_id: chosen[p.id] } } : p));
  const divs = data.dividendDue.due;
  if (!data.pending.length && !divs.length) return null;
  const today = todayStr();

  const openDiv = (x) => setDivSheet({ ...x, market: 'TW', withholding: x.wire, nhi_premium: x.nhi });
  async function quickConfirm(p) {
    const r = await run(async () => {
      try { await actions.confirmRecurring(p); return 'done'; } catch (e) { if (e.message === 'NEED_FORM') return 'form'; throw e; }
    });
    if (r === 'form') openFromPending(p); // 外幣找不到匯率 → 打開表單手動填
    else if (r === 'done') toast('已確認');
  }
  function openFromPending(p) {
    if (p.source === 'broker' && p.payload?.kind === 'dividend') {
      const x = p.payload;
      setDivSheet({ brokerage_account_id: x.brokerage_account_id, market: x.market, symbol: x.symbol, pay_date: x.pay_date, gross: x.gross,
        withholding: round2(Number(x.gross) - Number(x.net)), nhi_premium: 0, deposit_account_id: x.settlement_account_id, note: '查帳機器人', pending_item_id: p.id });
      return;
    }
    if (p.source === 'broker') { openTrade({ initial: { ...p.payload, pending_item_id: p.id } }); return; }
    if (p.source === 'card' || p.invoice) {
      const x = p.payload ?? {};
      openEntry({
        initial: {
          type: 'expense', amount: x.amount, note: x.note ?? x.merchant ?? '', occurred_at: x.at ?? new Date().toISOString(),
          account_id: x.account_id ?? undefined, category_id: x.category_id ?? undefined, pending_item_id: p.id, source: p.source,
        },
      });
      return;
    }
    if (p.source === 'shortcut') {
      const x = p.payload ?? {};
      openEntry({
        initial: {
          type: x.type ?? 'expense', amount: x.amount, note: x.note ?? '', occurred_at: x.at ?? new Date().toISOString(),
          account_id: x.account_id ?? undefined, category_id: x.category_id ?? undefined, pending_item_id: p.id, source: 'shortcut',
        },
      });
      return;
    }
    const rule = data.recurring_rules.find((r) => r.id === p.recurring_id);
    openEntry({
      initial: {
        type: rule.type, amount: rule.amount, account_id: rule.account_id, to_account_id: rule.to_account_id,
        category_id: rule.category_id, note: rule.note || rule.name, occurred_at: new Date(`${p.due_date}T00:00:00`).toISOString(),
        pending_item_id: p.id, source: 'recurring',
        ...(rule.split && rule.type === 'expense' ? { split_mine: splitMine(rule.amount, rule.split), counterparty: rule.split.who || null } : {}),
      },
    });
  }
  // 刷卡：帳戶、分類都猜到了，直接記
  async function quickCard(p) {
    const x = p.payload ?? {};
    const acc = data.accById.get(x.account_id);
    if (!acc || acc.currency !== 'TWD' || !data.tree.byId.get(x.category_id)) { openFromPending(p); return; }
    await run(() => saveCard(p), '已記帳');
  }
  // 金額、帳戶、分類都清楚的可以一次記好；可能重複的、外幣的、券商的還是要一筆一筆看
  const twdAcc = (id) => data.accById.get(id)?.currency === 'TWD';
  const easy = pend.filter((p) => {
    if (p.match || p.done) return false;
    if (p.source === 'card' || p.invoice) return !p.payload?.maybe_dup && Number(p.payload?.amount) > 0 && twdAcc(p.payload?.account_id) && data.tree.byId.has(p.payload?.category_id);
    const rule = p.source === 'recurring' && data.recurring_rules.find((r) => r.id === p.recurring_id);
    return rule && p.due_date <= today && twdAcc(rule.account_id) && (!rule.to_account_id || twdAcc(rule.to_account_id));
  });
  async function confirmAll() {
    if (!(await confirm(`確認全部 ${easy.length} 筆？將依清單上的金額、帳戶與分類記帳。`, { ok: '全部確認' }))) return;
    await run(async () => { for (const p of easy) { if (p.source === 'card' || p.invoice) await saveCard(p); else await actions.confirmRecurring(p); } }, `已記帳 ${easy.length} 筆`);
  }
  const saveCard = (p) => actions.saveTxn({
    type: 'expense', amount: p.payload.amount, account_id: p.payload.account_id, category_id: p.payload.category_id, occurred_at: p.payload.at, note: p.payload.note ?? p.payload.merchant ?? '',
    fx_rate: 1, is_exception: false, pending_item_id: p.id, source: p.source,
  });
  const LIMIT = 3; const rest = all ? 0 : Math.max(0, pend.length - LIMIT);
  async function skip(p) {
    if (await confirm('略過此筆？略過後不會記帳。', { ok: '略過' })) run(() => actions.skipPending(p), '已略過');
  }

  const same = (p) => run(() => actions.sameAsRecurring(p, p.match), '已合併為同一筆');

  return (
    <Section title={`待確認（${pend.length + divs.length}）`} action={easy.length > 1 && <button type="button" className="link" disabled={busy} onClick={confirmAll}>全部確認（{easy.length}）</button>}>
      <div className="list">
        {divs.map((x) => (
          <div key={x.key} className="item" style={{ flexWrap: 'wrap' }}>
            <div className="main">
              <div className="title">{x.name || x.symbol} 股利</div>
              <div className="sub">{dayLabel(x.pay_date)}發放 · {x.shares.toLocaleString()} 股 × {x.cash >= 0.01 ? Number(x.cash.toFixed(4)) : x.cash} 元</div>
            </div>
            <Money value={x.net} tone="income" />
            <div className="row-flex" style={{ width: '100%', justifyContent: 'flex-end' }}>
              <button className="btn small" disabled={busy} onClick={async () => { if (await confirm('略過此次股利？略過後不會記帳。', { ok: '略過' })) run(() => actions.skipTwDividend(x), '已略過'); }}>略過</button>
              <button className="btn small" disabled={busy} onClick={() => openDiv(x)}>編輯</button>
              <button className="btn small primary" disabled={busy} onClick={() => (x.deposit_account_id ? run(() => actions.confirmTwDividend(x), '已記帳') : openDiv(x))}>確認</button>
            </div>
          </div>
        ))}
        {(rest ? pend.slice(0, LIMIT) : pend).map((p) => {
          const rule = data.recurring_rules.find((r) => r.id === p.recurring_id);
          const acc = data.accById.get(rule?.account_id ?? p.payload?.brokerage_account_id);
          const card = p.source === 'card' || p.invoice;
          const inbox = p.source === 'shortcut' || card;
          const quick = p.source === 'recurring' ? () => quickConfirm(p) : card && p.payload?.account_id && p.payload?.category_id ? () => quickCard(p) : null; // 按一下就能記好的
          const cardAcc = card ? data.accById.get(p.payload?.account_id) : null;
          const title = card ? (p.payload?.merchant || p.payload?.bank_category || '刷卡')
            : p.source === 'broker' && p.payload?.kind === 'dividend' ? `${p.payload.symbol} 股息`
            : p.source === 'broker'
            ? `${p.payload?.side === 'sell' ? '賣出' : '買進'} ${p.payload?.symbol ?? ''} ${p.payload?.name ?? ''}`
            : p.source === 'shortcut' ? (p.payload?.note || p.payload?.category || '捷徑記帳')
              : rule?.name ?? '固定收支';
          const sub = p.invoice ? `電子發票 · 可能漏記${p.payload.timed ? ` · ${timeOf(p.payload.at)}` : ''}${p.payload.note.includes('・') ? ` · ${p.payload.note.split('・').slice(1).join('・')}` : ''}`
            : card ? `${cardVia(p.payload)} · ${timeOf(p.payload?.at)} · ${cardAcc?.name ?? (p.payload?.last4 ? `末四碼 ${p.payload.last4}` : p.payload?.card || '未指定帳戶')}${p.payload?.maybe_dup ? ' · 可能重複' : ''}`
            : p.source === 'broker' && p.payload?.kind === 'dividend' ? `實拿 ${p.payload.net} ${p.payload.currency}（稅前 ${p.payload.gross}）`
            : p.source === 'broker' ? `券商成交 · ${p.payload?.shares ?? '?'} 股 @ ${p.payload?.price ?? '?'}`
            : p.source === 'shortcut' ? `捷徑${p.payload?.category && !p.payload?.category_id ? ` · ${p.payload.category}（無此分類）` : ''}${p.payload?.maybe_dup ? ' · 可能重複' : ''}`
              : `${describe(rule)}${rule?.split ? ` · 分帳 · 總額 ${fmt(rule.amount)}` : ''} · ${acc?.name ?? ''}`;
          return (
            <div key={p.id} className="item" style={{ flexWrap: 'wrap' }}>
              <div className="main">
                <div className="title">{title}</div>
                <div className="sub">{dayLabel(p.due_date)} · {sub}{p.done ? ' · 可能重複' : ''}</div>
                {p.match && <div className="sub ask">與固定收支「{p.match.rule.name}」{p.match.diff ? `（${fmt(p.match.rule.amount)}）` : ''}是否為同一筆？</div>}
              </div>
              {rule && <Money value={rule.split && rule.type === 'expense' ? splitMine(rule.amount, rule.split) : rule.amount} currency={acc?.currency} tone={rule.type === 'expense' ? 'expense' : rule.type === 'income' ? 'income' : ''} />}
              {inbox && <Money value={p.payload?.amount} currency={p.payload?.currency ?? 'TWD'} tone={p.payload?.type === 'income' ? 'income' : 'expense'} />}
              {card && !p.match && p.payload.guesses?.length > 0 && (
                <div className="chips wrap pend-cats" role="group" aria-label="分類">
                  {p.payload.guesses.map((id) => <button key={id} type="button" className="chip" aria-pressed={p.payload.category_id === id} onClick={() => setChosen((c) => ({ ...c, [p.id]: id }))}>{data.tree.byId.get(id).name}</button>)}
                </div>
              )}
              <div className="row-flex" style={{ width: '100%', justifyContent: 'flex-end' }}>
                {p.match ? <>
                  <button className="btn small" onClick={() => openFromPending(p)} disabled={busy}>分開記帳</button>
                  <button className="btn small primary" onClick={() => same(p)} disabled={busy}>合併</button>
                </> : <>
                  <button className="btn small" onClick={() => skip(p)} disabled={busy}>略過</button>
                  {quick
                    ? <button className="btn small" onClick={() => openFromPending(p)} disabled={busy}>編輯</button>
                    : <button className="btn small primary" onClick={() => openFromPending(p)} disabled={busy}>{!inbox ? '檢視' : !p.payload?.account_id ? '選擇帳戶' : !p.payload?.category_id ? '選擇分類' : '檢視'}</button>}
                  {quick && <button className="btn small primary" onClick={quick} disabled={busy}>確認</button>}
                </>}
              </div>
            </div>
          );
        })}
        {rest > 0 && <button type="button" className="item small muted" onClick={() => setAll(true)}><span className="grow">顯示其他 {rest} 筆</span><Icon name="chev" className="chev" /></button>}
      </div>
      {divSheet && <DividendSheet initial={divSheet} onClose={() => setDivSheet(null)} />}
    </Section>
  );
}

/** 範本：排好順序的清單＋按下去要做什麼（一鍵直接記，或帶入表單） */
export function useTemplates() {
  const { data, actions } = useLedger();
  const { openEntry, confirm } = useUI();
  const [run, busy] = useAction();
  const sorted = [...data.templates].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'zh-Hant'));
  async function use(t) {
    if (t.mode === 'instant') {
      if (!(await confirm(`以範本「${t.name}」記帳 ${fmt(t.amount, data.accById.get(t.account_id)?.currency)}？`, { ok: '記帳' }))) return;
      run(() => actions.useInstantTemplate(t), `已記帳：${t.name}`);
    } else {
      openEntry({ initial: { type: t.type, amount: t.amount, account_id: t.account_id, to_account_id: t.to_account_id, category_id: t.category_id, note: t.note, is_exception: t.is_exception, source: 'template' } });
    }
  }
  return { sorted, use, busy };
}

function TemplateBar() {
  const { sorted, use, busy } = useTemplates();
  if (!sorted.length) return null;
  return (
    <Section title="範本" action={<button className="link" onClick={() => go('templates')}>管理</button>}>
      <div className="chips">
        {sorted.map((t) => (
          <button key={t.id} className="chip" disabled={busy} onClick={() => use(t)}>
            {t.mode === 'instant' && <span aria-label="一鍵">⚡︎ </span>}{t.name}
          </button>
        ))}
      </div>
    </Section>
  );
}

/** 淨資產卡：可以切換含不含股票（設定會記住） */
export function WorthCard({ big = false, eye = true }) {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const bal = useBal();
  const inc = data.settings.worthIncludeStocks;
  const total = inc ? data.worth.total : data.worthNoStocks;
  const stocks = data.accounts.some((a) => a.type === 'brokerage');
  return (
    <div className="card hero" style={{ gap: 6 }}>
      <div className="row-flex">
        <Tile name="layers" size={32} />
        <span className="label grow">淨資產{stocks && !inc ? '（不含股票）' : ''}</span>
        {eye && <EyeButton />}
        {stocks && (
          <button className="chip" aria-pressed={inc} onClick={() => run(() => actions.updateSettings({ worthIncludeStocks: !inc }))} style={{ minHeight: 30, fontSize: 13 }}>
            含股票
          </button>
        )}
      </div>
      <button className="row-flex" style={{ border: 0, background: 'none', padding: 0, textAlign: 'left' }} onClick={() => go('worth')} aria-label="查看淨資產走勢">
        <span className={`num grow ${big ? 'big' : ''}`} style={big ? undefined : { fontSize: 26, fontWeight: 700 }}>{bal(fmt(total))}</span>
        <Icon name="chev" className="chev" />
      </button>
      {inc && data.worthStocks > 0 && <div className="small muted">含股票市值 {bal(fmt(data.worthStocks))}</div>}
      {data.ratesReady && data.worth.missingRate.length > 0 && <div className="small" style={{ color: 'var(--warn)' }}>缺少 {data.worth.missingRate.map((a) => a.currency).join('、')} 匯率，未計入</div>}
    </div>
  );
}

const PaySheet = lazyPage(() => import('./Bills.jsx'), 'PaySheet');
/** 快到期、過期的帳單：直接在首頁按「繳了」 */
function DueBills() {
  const { data } = useLedger();
  const [pay, setPay] = useState(null);
  const today = todayStr();
  const { list, ending } = useMemo(() => {
    const bills = readBills(data.settings);
    if (!bills.length) return { list: [], ending: [] };
    const ctx = { accById: data.accById, txns: data.transactions };
    const owed = (b) => (b.kind === 'card' ? cardOwed({ card: data.accById.get(b.card_id), txns: data.transactions, due: b.due, close: b.close, today }) : null);
    return {
      list: dueBills(bills.map((b) => currentBill(b, ctx, today)), today).map((b) => ({ b, st: billState(b, today), amount: b.kind === 'card' ? owed(b).amount : b.amount })),
      ending: expiringPolicies(bills, today, 14),
    };
  }, [data.settings, data.transactions, data.accById, today]);
  if (!list.length && !ending.length) return null;
  const more = list.length - 3;
  return (
    <>
      <div className="list duebills">
        {list.slice(0, 3).map(({ b, st, amount }) => (
          <div key={b.id} className="item">
            <Tile name={b.icon || BILL_KINDS[b.kind]?.icon || 'receipt'} size={34} />
            <button type="button" className="main plain" onClick={() => go('bills')}>
              <div className="title">{b.name}</div>
              <div className={`sub ${st.state === 'late' ? 'expense' : ''}`}>{leftLabel(st.left)} · {shortDate(b.due, today)}</div>
            </button>
            {amount > 0 && <span className="num">{fmt(amount)}</span>}
            <button type="button" className="btn small" aria-label={`${b.name}繳款`} onClick={() => setPay(b)}>繳款</button>
          </div>
        ))}
        {ending.map((b) => <button key={`e${b.id}`} type="button" className="item" onClick={() => go('bills', 'ins')}><Tile name="shield" size={34} /><div className="main"><div className="title">{b.name}</div><div className="sub">保障於 {dayLabel(b.until)} 到期</div></div><Icon name="chev" className="chev" /></button>)}
        {more > 0 && <button type="button" className="item small muted" onClick={() => go('bills')}><span className="grow">其他 {more} 筆待繳</span><Icon name="chev" className="chev" /></button>}
      </div>
      {pay && <Suspense fallback={null}><PaySheet bill={pay} onClose={() => setPay(null)} /></Suspense>}
    </>
  );
}

/** 旅行中：第幾天、花了多少 */
function TripNow() {
  const { data } = useLedger();
  const bal = useBal();
  const today = todayStr();
  const trip = activeTrip(data.settings, today);
  const s = useMemo(() => (trip ? tripSummary(trip, data.transactions, data.tree, today, { links: tripLinks(data.settings, trip) }) : null), [trip, data.settings, data.transactions, data.tree, today]);
  if (!trip) return null;
  return (
    <div className="list">
      <button type="button" className="item" onClick={() => go('trips', trip.id)}>
        <Tile name="plane" size={34} />
        <div className="main"><div className="title">{trip.name}</div><div className="sub">第 {tripState(trip, today).n}/{tripDays(trip)} 天{s.leftPerDay ? ` · 每日可用 ${bal(fmt(s.leftPerDay))}` : ''}</div></div>
        <span className="num">{bal(fmt(s.total))}</span><Icon name="chev" className="chev" />
      </button>
    </div>
  );
}

/** 分帳入口：沒用過的人看得到有這個功能，用過的人看得到還有多少沒收 */
export function SplitHome() {
  const { data } = useLedger();
  const bal = useBal(); const today = todayStr();
  const groups = useMemo(() => groupList(data.settings, today), [data.settings, today]);
  if (data.settings.homeShowSplit === false) return null;
  const v = data.friendsOwe ? data.balances.get(data.friendsOwe.id) ?? 0 : 0; const has = Math.abs(v) >= 0.5;
  const names = groups.filter((g) => !g.trip || tripState(g.trip, today).s !== 'after').map((g) => g.name);
  return (
    <div className="list">
      <button type="button" className="item" onClick={() => go('people')}>
        <Tile name="people" size={34} />
        <div className="main"><div className="title">分帳</div><div className="sub">{names.length ? names.join('、') : has ? '單筆分帳與代墊款' : '旅行、室友、聚餐，自動算好誰該給誰'}</div></div>
        {has && <div className="value"><b className={`num ${v > 0 ? 'income' : 'expense'}`}>{bal(fmt(Math.abs(v)))}</b><span className="sub">{v > 0 ? '待收' : '待還'}</span></div>}
        <Icon name="chev" className="chev" />
      </button>
    </div>
  );
}

/** 首頁提醒：旅行中、帳單到期、訂閱快到期、備份有問題 */
export function HomeNotices() {
  const { data, user, actions } = useLedger();
  // 政策更新：更新之前就註冊的人提醒一次（新註冊的在註冊頁已經看過）
  const policyNew = !user.demo && data.settings.onboardingDone && data.settings.policySeen !== POLICY_DATE && localDate(data.profiles[0]?.created_at ?? new Date().toISOString()) < POLICY_DATE;
  const ackPolicy = () => { actions.updateSettings({ policySeen: POLICY_DATE }).catch(() => {}); };
  const today = todayStr();
  const backup = useBackupHealth();
  // 備份提醒按叉叉關掉：同一個提醒 7 天內不再出現；換成別的問題就馬上再顯示
  const [hidden, setHidden] = useState(() => remember.get('backupDismissed'));
  const showBackup = backup?.warning && !(hidden?.text === backup.warning && Date.now() - hidden.at < 7 * 86400e3);
  const dismissBackup = () => { const v = { text: backup.warning, at: Date.now() }; remember.set('backupDismissed', v); setHidden(v); };
  return (
    <>
      <TripNow />
      <DueBills />
      {expiringSoon(data.subscriptions, today).map((s) => (
        <button key={s.id} type="button" className="notice warn row-flex" style={{ width: '100%', textAlign: 'left', font: 'inherit', border: 0, cursor: 'pointer' }} onClick={() => go('bills', 'bill')}>
          <span className="grow">{s.name} {s.end_date === today ? '今天' : dayLabel(s.end_date)}到期，請確認是否續訂</span><Icon name="chev" className="chev" />
        </button>
      ))}
      {policyNew && (
        <div className="notice row-flex" style={{ padding: 0, gap: 0 }}>
          <button type="button" className="row-flex grow" style={{ background: 'none', border: 0, color: 'inherit', textAlign: 'left', font: 'inherit', cursor: 'pointer', padding: '10px 4px 10px 14px', gap: 6 }} onClick={() => { ackPolicy(); go('privacy'); }}>
            <span className="grow">隱私權政策與使用條款有更新</span><Icon name="chev" className="chev" />
          </button>
          <button type="button" className="iconbtn" aria-label="關閉政策更新提醒" onClick={ackPolicy} style={{ color: 'inherit', flex: 'none' }}><Icon name="x" /></button>
        </div>
      )}
      {showBackup && (
        <div className="notice warn row-flex" style={{ padding: 0, gap: 0 }}>
          <button type="button" className="row-flex grow" style={{ background: 'none', border: 0, color: 'inherit', textAlign: 'left', font: 'inherit', cursor: 'pointer', padding: '10px 4px 10px 14px', gap: 6 }} onClick={() => go('settings', 'backup')}>
            <span className="grow">備份提醒：{backup.warning}</span><Icon name="chev" className="chev" />
          </button>
          <button type="button" className="iconbtn" aria-label="關閉備份提醒" onClick={dismissBackup} style={{ color: 'inherit', flex: 'none' }}><Icon name="x" /></button>
        </div>
      )}
    </>
  );
}

const WD = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];
/** 這天所在那一週（週一開始）的 7 天 */
/** 左右滑換週：要明顯是橫的、夠快，而且頁面沒有跟著捲動；上下滑到底回彈時手指會歪，不能算 */
export function swipeDir(dx, dy, scrolled, ms) {
  if (Math.abs(dx) < 50 || Math.abs(dy) > Math.abs(dx) / 2 || Math.abs(scrolled) > 8 || ms > 800) return 0;
  return dx < 0 ? 1 : -1;
}
function weekOf(day) {
  const d = parseYmd(day);
  const back = (d.getDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, i) => addDays(day, i - back));
}

export default function Home() {
  const { data, user, actions } = useLedger();
  const [run] = useAction();
  const incExc = !data.useExc || data.settings.includeExceptions !== false;
  const { openEntry } = useUI();
  const today = todayStr();
  const [day, setDay] = useState(today);
  const touch = useRef(null);
  const month = day.slice(0, 7);
  const s = useMemo(() => summarize(data.statTxns, data.accById, { ...monthRange(month), includeExceptions: incExc }), [data, month]);
  const { homeShowWorth, homeShowTemplates, homeShowBudget } = data.settings;
  const week = weekOf(day);
  const byDay = useMemo(() => {
    const m = new Map();
    for (const t of data.transactions) { const k = localDate(t.occurred_at); if (!m.has(k)) m.set(k, []); m.get(k).push(t); }
    return m;
  }, [data.transactions]);
  const dayTxns = byDay.get(day) ?? [];
  let dayExp = 0; let dayInc = 0;
  for (const t of dayTxns) {
    if (!counts(t, data.accById, true)) continue;
    if (t.refund_of) dayExp -= twdOf(t);
    else if (t.type === 'expense') dayExp += twdOf(t); else dayInc += twdOf(t);
  }
  const bal = useBal(); const [hidden] = useHideBalance();
  const shiftWeek = (n) => setDay(addDays(day, 7 * n));
  const [y, m] = month.split('-').map(Number);

  const add = () => openEntry(day === today ? {} : { initial: { type: 'expense', occurred_at: new Date(`${day}T12:00:00`).toISOString() } });

  return (
    <Page title={<>{y} 年 {m} 月{user.demo && <span className="small muted">（範例）</span>}</>} right={<>
      <HomeHamster />
      <label className="iconbtn" aria-label="選日期" style={{ position: 'relative', overflow: 'hidden' }}>
        <Icon name="calendar" />
        <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', minWidth: 0, opacity: 0, WebkitAppearance: 'none', appearance: 'none' }} aria-label="選日期" />
      </label>
      <EyeButton />
      <button className="iconbtn" aria-label="設定" onClick={() => go('settings')}><Icon name="gear" /></button>
    </>}>
      <DeviceCards />
      <HomeNotices />
      <PendingList />
      <HamsterInvite />
      {homeShowWorth && <WorthCard eye={false} />}
      <SplitHome />
      <div className="card" style={{ padding: '10px 8px 14px', display: 'grid', gap: 12 }}
        onTouchStart={(e) => { const t = e.touches[0]; touch.current = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, top: window.scrollY, at: Date.now() } : null; }}
        onTouchCancel={() => { touch.current = null; }}
        onTouchEnd={(e) => { const a = touch.current; touch.current = null; const t = e.changedTouches[0]; const n = a ? swipeDir(t.clientX - a.x, t.clientY - a.y, window.scrollY - a.top, Date.now() - a.at) : 0; if (n) shiftWeek(n); }}>
        <div className="week">
          <button className="iconbtn" aria-label="上一週" onClick={() => shiftWeek(-1)}><Icon name="back" /></button>
          {week.map((d, i) => (
            <button key={d} className={`day ${d === today ? 'today' : ''} ${d > today ? 'future' : ''}`} aria-pressed={d === day} onClick={() => setDay(d)} aria-label={dayLabel(d)}>
              <span className="wd">{WD[i]}</span>
              <span className="dn">{Number(d.slice(8))}</span>
              <span className="dot" style={{ visibility: byDay.has(d) ? 'visible' : 'hidden' }} />
            </button>
          ))}
          <button className="iconbtn" aria-label="下一週" onClick={() => shiftWeek(1)}><Icon name="chev" /></button>
        </div>
        {data.settings.homeShowMonth !== false && <>
        <div className="row-flex" style={{ padding: '0 8px' }}>
          <span className="label small muted grow">{m} 月收支{data.useExc && !incExc ? '（不含例外）' : ''}</span>
          {data.useExc && (
            <button className="chip" aria-pressed={incExc} onClick={() => run(() => actions.updateSettings({ includeExceptions: !incExc }))} style={{ minHeight: 30, fontSize: 13 }}>
              含例外
            </button>
          )}
        </div>
        <div className="stats" style={{ padding: '0 8px' }}>
          <div className="stat"><Tile name="arrowDown" tone="solid income" round size={26} /><span className="label small muted">{m} 月收入</span><b className="num income">{bal(fmt(s.income))}</b></div>
          <div className="stat"><Tile name="arrowUp" tone="solid expense" round size={26} /><span className="label small muted">{m} 月支出</span><b className="num expense">{bal(fmt(s.expense))}</b></div>
          <div className="stat"><Tile name="wallet" tone="solid" round size={26} /><span className="label small muted">結餘</span><b className={`num ${s.net < 0 && !hidden ? 'expense' : ''}`}>{bal(fmt(s.net))}</b></div>
        </div>
        </>}
        {day !== today && <button className="link" style={{ justifySelf: 'center', padding: 0 }} onClick={() => setDay(today)}>回到今天</button>}
      </div>

      {homeShowBudget && <BudgetCard month={month} />}
      <HomeStocks />

      <button className="btn primary block" style={{ minHeight: 52, fontSize: 17 }} onClick={add}>
        <Icon name="plus" className="chev" />記一筆{day !== today ? `（${dayLabel(day)}）` : ''}
      </button>

      <Section title={<>{dayLabel(day)}{day === today ? ' 今天' : ''}<span className="num" style={{ marginLeft: 'auto', fontWeight: 400 }}>
        {dayExp > 0 && <span className="expense">支出 {fmt(dayExp)}</span>}{dayExp > 0 && dayInc > 0 && ' · '}{dayInc > 0 && <span className="income">收入 {fmt(dayInc)}</span>}
      </span></>}>
        {dayTxns.length
          ? <div className="list">{dayTxns.map((t) => <TxnRow key={t.id} t={t} />)}</div>
          : <div className="list"><Empty pose="hamster_t_low" title={data.transactions.length ? '當日無紀錄' : '開始記下第一筆'} /></div>}
        {data.transactions.length > 0 && <button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={() => go('transactions')}>查看所有明細</button>}
      </Section>

      {homeShowTemplates && <TemplateBar />}
    </Page>
  );
}
