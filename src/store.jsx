// 整個 app 的資料中心：載入資料、算出餘額／淨資產／持股，提供所有「寫入」動作。
// 畫面只透過 useLedger() 拿資料、呼叫 actions，不直接碰後端。

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { TABLES, applyDelete, planDelete } from './data/relations.js';
import { friendlyError } from './data/errors.js';
import { OFFLINE_TABLES, applyOp, applyOps, flushOps, isNetworkError, readOutbox, stampRows, writeOutbox } from './data/outbox.js';
import { SNAP_VERSION, hasSnapshot, readSnapshot, writeSnapshot } from './data/snapshot.js';
import { keepSame, mergeShared, sharedPlan } from './data/sync.js';
import { buildTree, exceptionSource } from './lib/categories.js';
import { makeFx } from './lib/fx.js';
import { computeBalances, costRate, foreignFeeOf, netWorth, netWorthSeries, buildSplit, splitGroupOf, regroup, buildFee, statView, refundedOf, spreadFields, uid } from './lib/ledger.js';
import { runFifo, makePriceBook, valuePositions, stockValueByAccount, tradeNetAmount, realizedTxnPlan, botTradeForm } from './lib/stocks.js';
import { dueOccurrences, rescheduleIndex, splitMine } from './lib/recurring.js';
import { sortInvoices } from './lib/invoiceInbox.js';
import { matchRecurring, merchantKey } from './lib/cardMatch.js';
import { prepaidEnd, renewedEnd } from './lib/subscriptions.js';
import { DEFAULT_SETTINGS, defaultAccountRows, defaultCategoryRows, missingSystemRows } from './lib/defaults.js';
import { CURRENCIES, round2 } from './lib/money.js';
import { addDays, cmp, localDate, sortByTime, startOfDayIso, tms, todayStr } from './lib/dates.js';
import { dividendPlan } from './lib/dividends.js';
import { markPaid, readBills, undoPaid } from './lib/bills.js';
import { checkExpense, expenseRows, settleRow } from './lib/groups.js';
import { fixedId, itemSig, ledgerRows, myPart } from './lib/splitbook.js';

const Ctx = createContext(null);
export const useLedger = () => useContext(Ctx);

export { hasSnapshot };
const isNetwork = isNetworkError;

function mergeById(list, rows) {
  const key = (r) => r.id ?? r.user_id;
  const map = new Map(list.map((r) => [key(r), r]));
  rows.forEach((r) => map.set(key(r), r));
  return [...map.values()];
}

export const remember = {
  get(k, d = null) { try { return JSON.parse(localStorage.getItem(`ledger.pref.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`ledger.pref.${k}`, JSON.stringify(v)); } catch { /* ignore */ } },
};

export function LedgerProvider({ backend, user, children }) {
  const [tables, setTables] = useState(null);
  const [shared, setShared] = useState({ fx_rates: [], stock_prices: [] });
  // 匯率、股價讀完了沒（讀完之前不要說「缺少匯率」）
  const [sharedReady, setSharedReady] = useState(false);
  const [status, setStatus] = useState({ loading: true, error: null, offline: false });
  // 這次開 app 有沒有從伺服器讀到最新資料（秒開時畫面先用上次存的快照，那份可能是舊的，不能拿來寫回去）
  const [synced, setSynced] = useState(false);
  const [dueAt, setDueAt] = useState(0);
  const syncedRef = useRef(false);
  const tablesRef = useRef(null);
  tablesRef.current = tables;
  const sharedRef = useRef(shared);
  sharedRef.current = shared;
  // 每次寫入都先算出新的資料，同步放進 tablesRef，下一個動作讀到的一定是最新的
  // writes 記錄寫入次數：背景重新載入時如果中途有寫入，就再載一次，避免剛記的帳被舊資料蓋掉
  const writes = useRef(0);
  // 手機存的那份跟著改（只寫有變的表）：下次秒開看到的就是最後的樣子；切到背景時馬上存
  const snapT = useRef(null);
  const snapNow = useRef(() => {});
  snapNow.current = () => {
    clearTimeout(snapT.current); snapT.current = null;
    if (backend.kind !== 'supabase' || backend.pending || !syncedRef.current || !tablesRef.current) return;
    writeSnapshot(user.id, { tables: tablesRef.current, shared: sharedRef.current });
  };
  useEffect(() => {
    if (backend.kind !== 'supabase' || !syncedRef.current) return;
    clearTimeout(snapT.current);
    snapT.current = setTimeout(() => snapNow.current(), 1200);
  }, [tables, shared, synced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden' && snapT.current) snapNow.current(); };
    document.addEventListener('visibilitychange', hide);
    return () => { document.removeEventListener('visibilitychange', hide); clearTimeout(snapT.current); };
  }, []);
  // 設定是整份寫回去：還在用快照（可能是舊的）的時候先等，讀到最新的再合併送出
  const waitSynced = () => new Promise((res) => {
    const t0 = Date.now();
    const check = () => (syncedRef.current || statusRef.current?.offline || Date.now() - t0 > 20e3 ? res() : setTimeout(check, 150));
    check();
  });
  const commit = (fn) => { writes.current += 1; const next = fn(tablesRef.current); tablesRef.current = next; setTables(next); };

  // ---------- 離線待上傳 ----------
  const statusRef = useRef(status);
  statusRef.current = status;
  const outbox = useRef(readOutbox(user.id));
  const settingsQ = useRef(Promise.resolve()); // 設定寫入排隊，一次送一個
  const settingsPending = useRef([]);
  const [queued, setQueued] = useState(outbox.current.length);
  const setOutbox = (ops) => { outbox.current = ops; writeOutbox(user.id, ops); setQueued(ops.length); };
  /** 交易在沒網路（或前面還有沒傳完的）時先排隊；回傳 true 表示已排隊 */
  const shouldQueue = (table) => OFFLINE_TABLES.has(table) && (statusRef.current.offline || outbox.current.length > 0);
  const enqueue = (op) => {
    setOutbox([...outbox.current, op]);
    commit((t) => applyOp(t, op));
    flush();
  };
  const flushing = useRef(null);
  const flush = useCallback(() => {
    if (flushing.current || !outbox.current.length || backend.offline || backend.pending) return flushing.current;
    flushing.current = (async () => {
      try {
        while (outbox.current.length) {
          const ops = outbox.current;
          const { remaining, failed } = await flushOps(backend, ops);
          // 上傳期間又有新的排進來：保留新的
          const added = outbox.current.slice(ops.length);
          setOutbox([...remaining, ...added]);
          if (failed.length) {
            setStatus((s) => ({ ...s, warning: `${failed.length} 筆離線紀錄上傳失敗：${friendlyError(failed[0].error)}` }));
          }
          if (remaining.length) return false;
        }
        if (statusRef.current.offline) setStatus((s) => ({ ...s, offline: false }));
        return true;
      } finally { flushing.current = null; }
    })();
    return flushing.current;
  }, [backend]);

  // ---------- 低階寫入（同步畫面上的資料） ----------
  const guard = (table) => {
    if (table && OFFLINE_TABLES.has(table)) return;
    if (statusRef.current.offline) throw new Error('離線中：可記帳，其他設定請於連線後修改');
  };

  const insertRows = useCallback(async (table, rows, opts) => {
    guard(table);
    if (!rows.length) return [];
    const queue = () => {
      const stamped = stampRows(rows, user.id);
      enqueue({ op: 'insert', table, rows: stamped });
      const confirmed = new Set(stamped.map((r) => r.pending_item_id).filter(Boolean));
      if (confirmed.size) commit((t) => ({ ...t, pending_items: t.pending_items.map((p) => (confirmed.has(p.id) ? { ...p, status: 'confirmed' } : p)) }));
      return stamped;
    };
    if (shouldQueue(table)) return queue();
    let saved;
    try { saved = await backend.insert(table, rows, opts); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); return queue(); }
      throw e;
    }
    commit((t) => {
      let next = { ...t, [table]: mergeById(t[table], saved) };
      // 資料庫觸發器會把確認過的待確認項目改成「已確認」，畫面同步一下
      const confirmed = new Set(saved.map((r) => r.pending_item_id).filter(Boolean));
      if (confirmed.size) {
        next = { ...next, pending_items: next.pending_items.map((p) => (confirmed.has(p.id) ? { ...p, status: 'confirmed' } : p)) };
      }
      return next;
    });
    return saved;
  }, [backend, status.offline]);

  const updateRow = useCallback(async (table, id, patch) => {
    guard(table);
    const queue = () => { enqueue({ op: 'update', table, id, patch }); return tablesRef.current[table].find((r) => r.id === id); };
    if (shouldQueue(table)) return queue();
    let row;
    try { row = await backend.update(table, id, patch); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); return queue(); }
      throw e;
    }
    commit((t) => ({ ...t, [table]: mergeById(t[table], [row]) }));
    return row;
  }, [backend, status.offline]);

  const removeRows = useCallback(async (table, ids) => {
    guard(table);
    if (!ids.length) return;
    const plan = planDelete(tablesRef.current, table, ids);
    if (plan.blocked) throw new Error(plan.blocked);
    if (shouldQueue(table)) { enqueue({ op: 'remove', table, ids }); return; }
    try { await backend.remove(table, ids); } catch (e) {
      if (OFFLINE_TABLES.has(table) && isNetwork(e)) { setStatus((s) => ({ ...s, offline: true })); enqueue({ op: 'remove', table, ids }); return; }
      throw e;
    }
    commit((t) => applyDelete(t, plan));
  }, [backend, status.offline]);

  // ---------- 載入 ----------
  const loadShared = useCallback(async (t) => {
    // 常用幣別都載入（刷卡、記外幣時隨時可能用到），再加上帳戶、交易用到的
    const currencies = [...new Set([...CURRENCIES, ...t.accounts.map((a) => a.currency), ...t.stock_trades.map((x) => x.currency),
      ...t.transactions.map((x) => x.orig_currency).filter(Boolean)])].filter((c) => c !== 'TWD');
    const symbols = [...new Set(t.stock_trades.map((x) => x.symbol))];
    // 股價從第一筆股票交易開始（淨資產走勢要用當時的市價），沒有交易就只抓近一年
    const first = t.stock_trades.reduce((m, x) => (x.trade_date < m ? x.trade_date : m), addDays(todayStr(), -400));
    const since = addDays(first, -14);
    const plan = sharedPlan(sharedRef.current, { currencies, symbols, since });
    const got = await backend.loadShared({ currencies, symbols, since, recent: plan.recent });
    const sh = plan.recent ? mergeShared(sharedRef.current, got, plan.meta) : { ...got, meta: plan.meta };
    sharedRef.current = sh;
    setShared(sh);
    setSharedReady(true);
    return sh;
  }, [backend]);

  /** 第一次登入：建立設定、預設帳戶與分類；之後每次檢查系統項目還在 */
  async function bootstrap(t) {
    if (!t.profiles.length) {
      // 新帳號：例外系統預設關掉（比較單純，要用再到設定打開）；第一次打開會跑新手引導
      const created = await backend.insert('profiles', [{ settings: { useExceptions: false, onboarding: 'new' } }], { ignoreDuplicates: true, onConflict: 'user_id' });
      if (created.length) {
        t.profiles = created;
        if (!t.accounts.length) t.accounts = await backend.insert('accounts', defaultAccountRows());
        if (!t.categories.length) t.categories = await backend.insert('categories', defaultCategoryRows());
      } else {
        return backend.loadAll(); // 另一台裝置剛好同時建好了
      }
    }
    const plan = missingSystemRows(t.accounts, t.categories);
    if (plan.insertAccounts.length) t.accounts = [...t.accounts, ...await backend.insert('accounts', plan.insertAccounts)];
    for (const u of plan.updateAccounts) t.accounts = mergeById(t.accounts, [await backend.update('accounts', u.id, u.patch)]);
    for (const u of plan.updateCategories) t.categories = mergeById(t.categories, [await backend.update('categories', u.id, u.patch)]);
    if (plan.insertCategories.length) t.categories = [...t.categories, ...await backend.insert('categories', plan.insertCategories)];
    return t;
  }

  /** 打開 app 時：把到期但還沒產生的固定收支補進待確認清單 */
  async function syncRecurring(t) {
    const today = todayStr();
    for (const rule of t.recurring_rules) {
      const due = dueOccurrences(rule, today);
      if (!due.length) continue;
      await insertRows('pending_items', due.map((o) => ({
        source: 'recurring', recurring_id: rule.id, occurrence_index: o.k, due_date: o.date, payload: {},
      })), { ignoreDuplicates: true, onConflict: 'recurring_id,due_date' });
      await updateRow('recurring_rules', rule.id, { next_index: due[due.length - 1].k + 1 });
    }
  }

  /** 賣出的已實現損益記進月收支（每次用 FIFO 重算，跟現有交易比對後只寫有變的） */
  async function syncRealized() {
    const t = tablesRef.current;
    const key = (k) => t.categories.find((c) => c.system_key === k)?.id;
    const fx = makeFx(sharedRef.current.fx_rates);
    const curOf = (id) => t.accounts.find((a) => a.id === id)?.currency;
    const plan = realizedTxnPlan({ trades: t.stock_trades, txns: t.transactions, gainCatId: key('stock_gain'), lossCatId: key('stock_loss'), rateFor: fx.rateOn, accountCurrency: curOf });
    if (plan.insert.length) await insertRows('transactions', plan.insert);
    for (const u of plan.update) await updateRow('transactions', u.id, u.patch);
    for (const l of plan.link) await updateRow('stock_trades', l.tradeId, { pnl_txn_id: l.txnId });
    if (plan.remove.length) await removeRows('transactions', plan.remove);
  }

  const prevOk = useRef(false); // 手上這份能不能拿來跟伺服器比對（只抓有變動的）
  const load = useCallback(async () => {
    // 先用上次存在這台裝置的資料把畫面打開，再到背景抓最新的換上去
    let cached = null;
    if (backend.kind === 'supabase' && !tablesRef.current) {
      cached = await readSnapshot(user.id);
      if (tablesRef.current) cached = null; // 讀的時候另一次載入已經放好了
    }
    if (cached?.tables) {
      prevOk.current = cached.v === SNAP_VERSION; // 版本不同的舊資料只拿來先畫，不拿來比對
      cached.tables = applyOps(cached.tables, outbox.current);
      tablesRef.current = cached.tables; setTables(cached.tables);
      if (cached.shared) { sharedRef.current = cached.shared; setShared(cached.shared); }
      if (cached.shared?.fx_rates?.length) setSharedReady(true);
      setStatus({ loading: false, refreshing: true, error: null, offline: false });
    } else if (!tablesRef.current) {
      setStatus((s) => ({ ...s, loading: true, error: null }));
    }
    if (backend.pending) return; // 秒開：先只畫存好的資料，連上線後換成真的後端會再讀一次
    try {
      // 先把離線時記的帳傳上去，再抓最新資料
      if (outbox.current.length && (await flush()) === false) throw new Error('offline');
      let t;
      for (let i = 0; i < 3; i++) {
        const before = writes.current;
        t = await backend.loadAll(prevOk.current ? tablesRef.current : null);
        if (writes.current === before) break;
      }
      t = keepSame(tablesRef.current, await bootstrap(t));
      prevOk.current = true;
      setTables(t);
      tablesRef.current = t;
      setSynced(true); syncedRef.current = true;
      // 股價、匯率讀不到不影響記帳：顯示提醒，其他照常（固定收支、股票損益照樣同步）
      let warning = null;
      try { await loadShared(t); } catch (e) { warning = `股價、匯率讀取失敗：${friendlyError(e)}`; console.error(e); }
      setStatus({ loading: false, refreshing: false, error: null, offline: false, warning, at: Date.now() }); // at：最後一次整份讀完
      await syncRecurring(t);
      setDueAt(Date.now()); // 到期的都產生好了，才能比對刷卡通知是不是同一筆
      await syncRealized();
    } catch (e) {
      // 畫面上已經有資料（剛才用快照打開的、或開著時斷線）就接著用
      if (tablesRef.current && isNetwork(e)) {
        const offTables = applyOps(tablesRef.current, outbox.current);
        tablesRef.current = offTables; setTables(offTables);
        setStatus({ loading: false, refreshing: false, error: null, offline: true });
      } else if (tablesRef.current) {
        // 已經用快取打開了：不要整個畫面變錯誤頁，顯示提醒就好
        setStatus({ loading: false, refreshing: false, error: null, offline: false, warning: `更新失敗：${friendlyError(e)}` });
      } else {
        setStatus({ loading: false, error: friendlyError(e), offline: false });
      }
    }
  }, [backend, user?.id]);

  useEffect(() => { load(); }, [load]);

  // 開著的時候：每 10 分鐘更新股價；切回 app 時（超過 2 分鐘沒看）整份重新抓，別台裝置記的帳也會出現
  const lastLoad = useRef(Date.now());
  useEffect(() => {
    if (backend.kind !== 'supabase') return undefined;
    const prices = setInterval(() => {
      if (document.visibilityState === 'visible' && tablesRef.current) loadShared(tablesRef.current).catch(() => {});
    }, 10 * 60e3);
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastLoad.current < 2 * 60e3) return;
      lastLoad.current = Date.now();
      load();
    };
    document.addEventListener('visibilitychange', onVisible);
    // 網路回來：先上傳離線記的帳，再整份重新抓
    const onOnline = () => {
      if (backend.offline) { location.reload(); return; }
      lastLoad.current = Date.now();
      load();
    };
    window.addEventListener('online', onOnline);
    return () => { clearInterval(prices); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); };
  }, [backend, load, loadShared]);

  // ---------- 衍生資料 ----------
  // 換日、或未來日期的交易（例如股票交割）到時間了：重算一次。資料沒變時畫面不會自己重算，所以要另外看時間
  const [dayTick, setDayTick] = useState(() => todayStr());
  useEffect(() => {
    const born = Date.now();
    const futures = (tables?.transactions ?? []).map((t) => tms(t.occurred_at)).filter((x) => x > born);
    const look = () => {
      const due = futures.filter((x) => x <= Date.now()).length;
      setDayTick(due ? `${todayStr()}|${due}` : todayStr());
    };
    const id = setInterval(() => { if (document.visibilityState === 'visible') look(); }, 60e3);
    document.addEventListener('visibilitychange', look);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', look); };
  }, [tables?.transactions]);

  // 分兩段：帳本數字只看帳戶、交易、分類、股票；改設定（倉鼠每個動作都會存設定）不用重算整本帳
  const { accounts: tA, categories: tC, transactions: tT, stock_trades: tS, manual_prices: tP } = tables ?? {};
  const book = useMemo(() => {
    if (!tA) return null;
    const accounts = [...tA].sort((a, b) => (a.sort_order - b.sort_order) || cmp(String(a.created_at), String(b.created_at)));
    const accById = new Map(accounts.map((a) => [a.id, a]));
    const tree = buildTree(tC);
    const fx = makeFx(shared.fx_rates);
    const priceBook = makePriceBook(shared.stock_prices, tP);
    const balances = computeBalances(accounts, tT);
    const positions = runFifo(tS);
    const holdings = valuePositions(positions, priceBook, fx);
    const stockValue = stockValueByAccount(holdings);
    // 證券戶市值換成證券戶的幣別（台幣交割的美股戶顯示台幣）
    for (const [id, v] of stockValue) {
      const acc = accById.get(id);
      const rate = !acc || acc.currency === 'TWD' ? 1 : fx.latest(acc.currency);
      if (rate) v.native = Math.round((v.twd / rate) * 100) / 100;
    }
    // 股票成交日就算進持股，交割款要到交割日才扣；淨資產先把「已成交、待交割」的款項算進去，避免重複計算
    const today = todayStr(); const nowMs = Date.now();
    const tradeDateOf = new Map(tS.flatMap((t) => [[t.settlement_txn_id, t.trade_date], [t.pnl_txn_id, t.trade_date]]).filter(([id]) => id));
    const worthTxns = !tradeDateOf.size ? tT : tT.map((t) => (tradeDateOf.has(t.id) ? { ...t, occurred_at: startOfDayIso(tradeDateOf.get(t.id)) } : t));
    const worthBalances = computeBalances(accounts, worthTxns.filter((t) => tms(t.occurred_at) <= nowMs || (tradeDateOf.get(t.id) ?? '9999') <= today), null);
    const unsettled = new Map(accounts.map((a) => [a.id, Math.round((worthBalances.get(a.id) - balances.get(a.id)) * 100) / 100]).filter(([, v]) => v !== 0));
    const worth = netWorth({ accounts, balances: worthBalances, fx, stockValue });
    const worthStocks = worth.rows.filter((r) => r.account.type === 'brokerage').reduce((x, r) => x + r.twd, 0);
    const worthNoStocks = Math.round((worth.total - worthStocks) * 100) / 100;
    const stockValueAt = (date) => stockValueByAccount(valuePositions(runFifo(tS, { until: date }), priceBook, fx, date));
    const stockStart = new Map();
    for (const t of tS) {
      const cur = stockStart.get(t.brokerage_account_id);
      if (!cur || t.trade_date < cur) stockStart.set(t.brokerage_account_id, t.trade_date);
    }
    const worthSeries = (monthKeys, includeStocks = true) => netWorthSeries({
      accounts, txns: worthTxns, monthKeys, fx, stockValueAt, includeStocks, stockStart,
    });
    return {
      transactions: sortByTime(tT, true), accounts, accById, tree, fx, priceBook, balances, positions, holdings,
      stockValue, worth, worthStocks, worthNoStocks, stockValueAt, worthSeries, unsettled, worthTxns,
      friendsOwe: accounts.find((a) => a.system_key === 'friends_owe'),
      feeCat: tree.bySystemKey('fee'), dividendCat: tree.bySystemKey('dividend'),
      rateFor: (currency, date) => fx.rateOn(currency, date),
    };
  }, [tA, tC, tT, tS, tP, shared, dayTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // 設定關掉「例外」：統計全部當一般收支，首頁／報表也不再分含不含
  const useExc = tables ? (tables.profiles[0]?.settings?.useExceptions ?? DEFAULT_SETTINGS.useExceptions) !== false : true;
  // 統計用：平攤的支出拆到後面幾個月、退款變成負支出（報表、預算、首頁本月收支、年度回顧）
  const statTxns = useMemo(() => (book ? sortByTime(statView(book.transactions, { useExceptions: useExc }), true) : null), [book, useExc]);

  // 台股股利：發放日到了還沒記的（due）、接下來會發的（next）
  const divSkip = tables?.profiles[0]?.settings?.divSkip; const settleTW = tables?.profiles[0]?.settings?.settlementTW;
  const dividendDue = useMemo(() => (book ? dividendPlan({
    events: shared.dividend_events, trades: tS, dividends: tables.dividends, txns: tT, dividendCats: new Set(tables.categories.filter((c) => c.kind === 'income' && (c.system_key === 'dividend' || /股利|股息|配息/.test(c.name))).map((c) => c.id)), skip: divSkip,
    settlement: settleTW && book.accById.has(settleTW) ? settleTW : null, nameOf: (x) => book.priceBook.name('TW', x), today: todayStr(),
  }) : { due: [], next: [] }), [book, tables?.dividends, divSkip, settleTW, shared.dividend_events]); // eslint-disable-line react-hooks/exhaustive-deps

  const derived = useMemo(() => {
    if (!book) return null;
    const settings = { ...DEFAULT_SETTINGS, ...(tables.profiles[0]?.settings ?? {}) };
    const waiting = tables.pending_items.filter((p) => p.status === 'pending').sort((a, b) => cmp(a.due_date, b.due_date));
    const { pending, done: invoiceDone } = sortInvoices(waiting, { ...tables, settings, tree: book.tree, friendsOweId: book.friendsOwe?.id });
    return { ...tables, ...book, statTxns, settings, useExc, ratesReady: sharedReady, pending, invoiceDone, dividendDue };
  }, [tables, book, statTxns, useExc, sharedReady, dividendDue]);

  // ---------- 動作 ----------
  const actions = useMemo(() => {
    if (!derived) return null;
    const d = derived;
    const T = () => tablesRef.current;

    /** 記帳表單存檔（新增或修改）。form.split = { mine } 代表分帳 */
    async function saveTxn(form, original) {
      const base = {
        type: form.type, occurred_at: form.occurred_at, account_id: form.account_id,
        amount: round2(Number(form.amount)), fx_rate: Number(form.fx_rate) || 1,
        note: (form.note ?? '').trim(), is_exception: !!form.is_exception,
      };
      if (form.counterparty !== undefined || original?.counterparty) base.counterparty = form.counterparty || null;
      // 平攤 N 個月（只影響統計）
      const spreadOf = () => ({ spread_months: base.spread_months ?? null, spread_from: base.spread_from ?? null });
      if (form.spread_months !== undefined || original?.spread_months) {
        const n = Math.round(Number(form.spread_months) || 0);
        Object.assign(base, spreadFields(form.type, n, form.spread_from, form.occurred_at));
      }
      // 台幣帳戶付外幣：留原本的外幣金額
      const orig = form.type !== 'transfer' && form.orig_currency && Number(form.orig_amount) > 0;
      if (orig || original?.orig_currency) {
        base.orig_currency = orig ? form.orig_currency : null;
        base.orig_amount = orig ? round2(Number(form.orig_amount)) : null;
      }
      if (form.type === 'transfer') {
        Object.assign(base, { to_account_id: form.to_account_id, to_amount: round2(Number(form.to_amount)), to_fx_rate: Number(form.to_fx_rate) || 1, category_id: null });
      } else {
        Object.assign(base, { category_id: form.category_id, to_account_id: null, to_amount: null, to_fx_rate: null });
      }
      const fee = Number(form.fee) || 0;
      if (!original) {
        let rows;
        if (form.split && form.type === 'expense') {
          rows = buildSplit({
            accountId: base.account_id, total: base.amount, mine: Number(form.split.mine), categoryId: base.category_id,
            occurredAt: base.occurred_at, note: base.note, friendsOweId: d.friendsOwe.id, fxRate: base.fx_rate, isException: base.is_exception,
            counterparty: base.counterparty, people: form.split.people ?? null, paid: !!form.split.paid, paidTo: form.split.paidTo ?? null,
          });
          if (base.spread_months) rows.filter((r) => r.type === 'expense').forEach((r) => Object.assign(r, spreadOf()));
          rows[0].pending_item_id = form.pending_item_id ?? null; // 固定收支分帳：確認待確認項目
        } else {
          const row = { id: form.id ?? uid(), ...base, source: form.source ?? 'manual', pending_item_id: form.pending_item_id ?? null };
          rows = [row];
          if (form.type === 'transfer' && fee > 0) rows.push(buildFee({ transfer: row, fee, feeCategoryId: d.feeCat.id }));
        }
        await insertRows('transactions', rows);
        // 刷卡自動記帳：記住「銀行消費類別 → 你的分類」，下次同類別自動帶入
        const p = form.pending_item_id && T().pending_items.find((x) => x.id === form.pending_item_id);
        const bc = p?.source === 'card' ? p.payload?.bank_category : null;
        if (bc && base.category_id && (d.settings.bankCatMap ?? {})[bc] !== base.category_id) {
          await updateSettings({ bankCatMap: { ...(d.settings.bankCatMap ?? {}), [bc]: base.category_id } });
        }
      } else if (form.whole_split) {
        // 整筆分帳一起改（total、自己的部分、跟誰分），或關掉分帳變回一般的一筆
        const g = splitGroupOf(original, T().transactions, d.friendsOwe?.id);
        if (!g) throw new Error('此筆分帳已變更，請重新開啟');
        const refunds = g.expense ? T().transactions.filter((t) => t.refund_of === g.expense.id) : [];
        const mine = form.type !== 'expense' ? 0 : form.split ? Number(form.split.mine) : base.amount;
        if (refunds.length && refundedOf({ ...g.expense, account_id: base.account_id, fx_rate: base.fx_rate }, refunds) > mine + 0.005) throw new Error('此筆已有退款，我的分攤金額不可低於退款金額');
        let plan;
        if (form.split && form.type === 'expense') {
          const rows = buildSplit({
            accountId: base.account_id, total: base.amount, mine, categoryId: base.category_id,
            occurredAt: base.occurred_at, note: base.note, friendsOweId: d.friendsOwe.id, fxRate: base.fx_rate, isException: base.is_exception,
            counterparty: base.counterparty, people: form.split.people ?? null, paid: !!form.split.paid, paidTo: form.split.paidTo ?? null,
          });
          rows.filter((r) => r.type === 'expense').forEach((r) => Object.assign(r, spreadOf()));
          plan = regroup(g.rows, rows, original.group_id);
        } else {
          const main = g.expense ?? g.rows[0];
          plan = { update: [[main.id, { ...base, group_id: null, source: 'manual' }]], insert: [], remove: g.rows.filter((r) => r.id !== main.id).map((r) => r.id) };
        }
        for (const [id, f] of plan.update) await updateRow('transactions', id, f);
        if (plan.insert.length) await insertRows('transactions', plan.insert);
        if (plan.remove.length) await removeRows('transactions', plan.remove);
        for (const r of refunds) if (r.category_id !== base.category_id) await updateRow('transactions', r.id, { category_id: base.category_id });
      } else if (form.split && form.type === 'expense' && !original.group_id && !original.parent_id) {
        // 已經記好的一般支出，後來改成分帳：原本那筆變成「我的部分」，另外加代墊的轉帳
        if (T().transactions.some((t) => t.refund_of === original.id)) throw new Error('此筆已有退款，無法改為分帳');
        const rows = buildSplit({
          accountId: base.account_id, total: base.amount, mine: Number(form.split.mine), categoryId: base.category_id,
          occurredAt: base.occurred_at, note: base.note, friendsOweId: d.friendsOwe.id, fxRate: base.fx_rate, isException: base.is_exception,
          counterparty: base.counterparty, people: form.split.people ?? null, paid: !!form.split.paid, paidTo: form.split.paidTo ?? null,
        });
        const [first, ...rest] = rows;
        const { id: _drop, source: _src, ...firstFields } = first;
        if (firstFields.type === 'expense' && base.spread_months) Object.assign(firstFields, spreadOf());
        Object.assign(firstFields, { orig_currency: null, orig_amount: null });
        if (firstFields.type !== 'expense') Object.assign(firstFields, { category_id: null, spread_months: null, spread_from: null });
        await updateRow('transactions', original.id, firstFields);
        if (rest.length) await insertRows('transactions', rest);
      } else {
        const refunds = T().transactions.filter((t) => t.refund_of === original.id);
        if (refunds.length && form.type !== 'expense') throw new Error('此筆已有退款，無法改為收入或轉帳');
        await updateRow('transactions', original.id, base);
        // 退款跟著原支出的分類
        for (const r of refunds) if (r.category_id !== base.category_id) await updateRow('transactions', r.id, { category_id: base.category_id });
        const child = T().transactions.find((t) => t.parent_id === original.id);
        if (form.type === 'transfer' && fee > 0) {
          if (child) await updateRow('transactions', child.id, { amount: round2(fee), occurred_at: base.occurred_at, account_id: base.account_id, fx_rate: base.fx_rate });
          else await insertRows('transactions', [buildFee({ transfer: { ...original, ...base }, fee, feeCategoryId: d.feeCat.id })]);
        } else if (child) await removeRows('transactions', [child.id]);
      }
      if (form.split?.paidTo) remember.set('lastBack', form.split.paidTo);
      if (base.account_id !== d.friendsOwe?.id && !['asset', 'loan'].includes(d.accById.get(base.account_id)?.type)) remember.set('lastAccount', base.account_id);
      if (base.category_id) remember.set(`lastCategory.${base.type}`, base.category_id);
    }

    /** 退款：記成退回帳戶的收入、分類沿用原支出；統計時當成原分類的負支出。refund 有值就是修改 */
    async function saveRefund(form, refund) {
      const o = form.original;
      const amount = round2(Number(form.amount));
      if (!(amount > 0)) throw new Error('請輸入退款金額');
      const acc = d.accById.get(form.account_id);
      if (!acc) throw new Error('請選擇退回帳戶');
      let fx = 1;
      if (form.account_id === o.account_id) fx = Number(o.fx_rate) || 1;
      else if (acc.currency !== 'TWD') {
        fx = d.rateFor(acc.currency, form.occurred_at.slice(0, 10)) ?? d.fx.latest(acc.currency);
        if (!fx) throw new Error(`找不到 ${acc.currency} 匯率`);
      }
      const others = T().transactions.filter((t) => t.refund_of === o.id && t.id !== refund?.id);
      const left = round2(Number(o.amount) - refundedOf(o, others));
      const asOrig = round2((amount * fx) / (Number(o.fx_rate) || 1));
      if (asOrig > left + 0.005) throw new Error(`可退款上限為 ${left}`);
      const row = {
        type: 'income', refund_of: o.id, category_id: o.category_id, account_id: acc.id, amount, fx_rate: fx,
        occurred_at: form.occurred_at, note: (form.note ?? '').trim(), is_exception: !!o.is_exception,
        to_account_id: null, to_amount: null, to_fx_rate: null,
      };
      if (refund) await updateRow('transactions', refund.id, row);
      else await insertRows('transactions', [{ id: uid(), ...row, source: 'manual' }]);
    }

    /** 刪交易：分帳的兩筆一起刪；轉帳的手續費由資料庫一起刪 */
    async function deleteTxn(t) {
      const ids = t.group_id ? T().transactions.filter((x) => x.group_id === t.group_id).map((x) => x.id) : [t.id];
      await removeRows('transactions', ids);
    }

    async function saveAccount(form, original) {
      const row = {
        name: form.name.trim(), type: form.type, currency: form.currency, icon: form.icon || null,
        opening_balance: round2(Number(form.opening_balance) || 0), hidden: !!form.hidden,
      };
      // 海外交易手續費：空白＝預設（信用卡 1.5%）
      const fee = form.foreign_fee_pct === '' || form.foreign_fee_pct == null ? null : Number(form.foreign_fee_pct);
      if (fee != null && !(fee >= 0 && fee <= 10)) throw new Error('海外交易手續費需介於 0～10');
      if (form.type === 'credit_card' || original?.foreign_fee_pct != null) row.foreign_fee_pct = form.type === 'credit_card' ? fee : null;
      // 刷卡自動記帳對應的卡：末四碼、錢包卡片名稱
      if (form.card_text !== undefined) {
        const keys = [...new Set(String(form.card_text).split(/[、,，;；\n]+/).map((x) => x.trim()).filter(Boolean))];
        if (keys.length > 20) throw new Error('末四碼最多 20 組');
        if (keys.length || original?.card_keys?.length) row.card_keys = keys;
      }
      // 同名檢查（加密帳號的名稱在資料庫是亂碼，資料庫擋不到，要在這裡擋）
      if (T().accounts.some((a) => a.id !== original?.id && a.name === row.name)) throw new Error('已有同名帳戶');
      if (original) return updateRow('accounts', original.id, row);
      return (await insertRows('accounts', [{ ...row, sort_order: d.accounts.length }]))[0];
    }

    async function saveCategory(form, original) {
      const row = { name: form.name.trim(), parent_id: form.parent_id || null, kind: form.kind, archived: !!form.archived, icon: form.icon || null };
      if (T().categories.some((c) => c.id !== original?.id && c.name === row.name && c.kind === row.kind && (c.parent_id ?? null) === row.parent_id)) {
        throw new Error('同一層級已有同名分類');
      }
      if (original) return updateRow('categories', original.id, row);
      return (await insertRows('categories', [{ ...row, sort_order: 50 }]))[0];
    }

    async function saveTemplate(form, original) {
      const row = {
        name: form.name.trim(), mode: form.mode, type: form.type, account_id: form.account_id || null,
        to_account_id: form.type === 'transfer' ? form.to_account_id || null : null,
        category_id: form.type === 'transfer' ? null : form.category_id || null,
        amount: form.amount === '' || form.amount == null ? null : round2(Number(form.amount)),
        note: (form.note ?? '').trim(), is_exception: !!form.is_exception,
      };
      if (original) return updateRow('templates', original.id, row);
      return (await insertRows('templates', [row]))[0];
    }

    /** 一鍵範本直接記帳（用現在時間、自動帶匯率） */
    async function useInstantTemplate(tpl) {
      const acc = d.accById.get(tpl.account_id);
      const to = d.accById.get(tpl.to_account_id);
      const today = todayStr();
      const rate = d.rateFor(acc.currency, today);
      if (rate == null) throw new Error(`查無 ${acc.currency} 匯率，請於記帳畫面手動輸入`);
      const form = {
        type: tpl.type, amount: tpl.amount, account_id: tpl.account_id, category_id: tpl.category_id,
        occurred_at: new Date().toISOString(), note: tpl.note, is_exception: tpl.is_exception, fx_rate: rate, source: 'template',
      };
      if (tpl.type === 'transfer') {
        const toRate = d.rateFor(to.currency, today);
        if (toRate == null) throw new Error(`查無 ${to.currency} 匯率，請於記帳畫面手動輸入`);
        Object.assign(form, { to_account_id: to.id, to_fx_rate: toRate, to_amount: round2(tpl.amount * rate / toRate) });
      }
      await saveTxn(form);
    }

    async function saveRecurring(form, original) {
      const row = {
        name: form.name.trim(), type: form.type, account_id: form.account_id,
        to_account_id: form.type === 'transfer' ? form.to_account_id : null,
        category_id: form.type === 'transfer' ? null : form.category_id,
        amount: round2(Number(form.amount)), note: (form.note ?? '').trim(),
        interval_unit: form.interval_unit, interval_count: Number(form.interval_count) || 1,
        start_date: form.start_date, end_date: form.end_date || null, active: !!form.active,
        split: form.type === 'expense' && form.split ? form.split : null,
      };
      let saved;
      if (original) {
        // 改了起始日或週期：還沒確認的待確認是照舊日期產生的，刪掉；
        // 之後從「已確認／跳過的最後一天」之後、而且不早於今天的那一次重新開始
        const changed = original.start_date !== row.start_date || original.interval_unit !== row.interval_unit
          || Number(original.interval_count) !== row.interval_count;
        if (changed) {
          const items = T().pending_items.filter((p) => p.recurring_id === original.id);
          const stale = items.filter((p) => p.status === 'pending').map((p) => p.id);
          if (stale.length) await removeRows('pending_items', stale);
          row.next_index = rescheduleIndex(row, items.filter((p) => p.status !== 'pending').map((p) => p.due_date), todayStr());
        }
        saved = await updateRow('recurring_rules', original.id, row);
      } else saved = (await insertRows('recurring_rules', [row]))[0];
      await syncRecurring({ ...T(), recurring_rules: [saved] });
      // 標成訂閱的：名稱、金額、帳戶、分類跟著固定收支走
      for (const s of T().subscriptions.filter((x) => x.recurring_id === saved.id)) {
        await updateRow('subscriptions', s.id, { name: saved.name.slice(0, 40), amount: saved.amount, account_id: saved.account_id, category_id: saved.category_id ?? s.category_id, end_date: saved.end_date ?? null });
      }
      if (form.subscription !== undefined && saved.type === 'expense') await setRecurringSubscription(saved, !!form.subscription);
      return saved;
    }

    /** 確認待確認項目（固定收支一鍵確認；外幣找不到匯率時請畫面改用表單） */
    async function confirmRecurring(item) {
      const rule = T().recurring_rules.find((r) => r.id === item.recurring_id);
      if (!rule) throw new Error('找不到此固定收支');
      const acc = d.accById.get(rule.account_id);
      const rate = d.rateFor(acc.currency, item.due_date);
      if (rate == null) throw new Error('NEED_FORM');
      const form = {
        type: rule.type, amount: rule.amount, account_id: rule.account_id, category_id: rule.category_id,
        occurred_at: startOfDayIso(item.due_date), note: rule.note || rule.name, is_exception: false, fx_rate: rate,
        source: 'recurring', pending_item_id: item.id,
      };
      if (rule.split && rule.type === 'expense') {
        form.split = { mine: splitMine(rule.amount, rule.split) };
        form.counterparty = rule.split.who || null;
      }
      if (rule.type === 'transfer') {
        const to = d.accById.get(rule.to_account_id);
        const toRate = d.rateFor(to.currency, item.due_date);
        if (toRate == null) throw new Error('NEED_FORM');
        Object.assign(form, { to_account_id: to.id, to_fx_rate: toRate, to_amount: round2(rule.amount * rate / toRate) });
      }
      await saveTxn(form);
    }

    const skipPending = (item) => updateRow('pending_items', item.id, { status: 'skipped' });

    /** 這筆刷卡就是某個固定收支：只留固定收支那筆，並記住這家店，下次自動合併 */
    async function sameAsRecurring(item, m) {
      let date = m.date;
      if (!m.item) { // 比預定日早扣款：提前產生這一次，日期用刷卡那天
        date = localDate(item.payload.at);
        await insertRows('pending_items', [{ source: 'recurring', recurring_id: m.rule.id, occurrence_index: m.k, due_date: date, payload: {} }], { ignoreDuplicates: true, onConflict: 'recurring_id,due_date' });
        await updateRow('recurring_rules', m.rule.id, { next_index: m.k + 1 });
      }
      await skipPending(item);
      const key = merchantKey(item.payload.merchant) || `#${m.rule.id}`; // last：那一次已經併過，同店再刷就是另一筆
      const { [key]: _old, ...rest } = T().profiles[0]?.settings?.cardRules ?? {};
      await updateSettings({ cardRules: Object.fromEntries([...Object.entries(rest), [key, { rule: m.rule.id, last: date }]].slice(-60)) });
    }

    /** 股票成交：寫成交紀錄，並在交割日產生交割戶扣款／入帳（轉帳，不算收支） */
    async function saveTrade(form, original) {
      const trade = {
        brokerage_account_id: form.brokerage_account_id, market: form.market, symbol: form.symbol.trim().toUpperCase(),
        name: (form.name ?? '').trim(), kind: form.kind, side: form.side, trade_date: form.trade_date,
        settle_date: form.side === 'opening' ? null : form.settle_date || null,
        shares: Number(form.shares), price: Number(form.price), fee: Number(form.fee) || 0, tax: Number(form.tax) || 0,
        currency: form.currency, settlement_account_id: form.side === 'opening' ? null : form.settlement_account_id || null,
        settle_amount: null, order_no: form.order_no?.trim() || null, note: (form.note ?? '').trim(),
      };
      let txn = null;
      if (trade.settlement_account_id) {
        const net = tradeNetAmount(trade);
        const settleAcc = d.accById.get(trade.settlement_account_id);
        const date = trade.settle_date || trade.trade_date;
        const settleRate = settleAcc.currency === 'TWD' ? 1 : d.rateFor(settleAcc.currency, date);
        const typed = Number(form.settle_amount) || 0; // 對帳單上實際扣／入的金額（交割戶幣別）
        const tradeRate = trade.currency === 'TWD' ? 1
          : d.rateFor(trade.currency, date) ?? (typed && settleRate && net ? (typed * settleRate) / net : null);
        if (!tradeRate || !settleRate) throw new Error(`找不到 ${trade.currency} 匯率，請輸入實際扣款或入帳金額`);
        const settleAmount = settleAcc.currency === trade.currency ? net : round2(typed || net * tradeRate / settleRate);
        // 證券戶那一邊用證券戶的幣別記（台幣證券戶裡的美股 → 記台幣）
        const brkAcc = d.accById.get(trade.brokerage_account_id);
        const brkSame = brkAcc.currency === trade.currency;
        const brkRate = brkSame ? tradeRate : brkAcc.currency === settleAcc.currency ? settleRate : (d.rateFor(brkAcc.currency, date) ?? tradeRate);
        const brkAmount = brkSame ? net : brkAcc.currency === settleAcc.currency ? settleAmount : round2(net * tradeRate / brkRate);
        trade.settle_amount = settleAmount;
        const label = `${trade.side === 'buy' ? '買進' : '賣出'} ${trade.symbol}${trade.name ? ` ${trade.name}` : ''} ${trade.shares} 股`;
        txn = trade.side === 'buy'
          ? { account_id: settleAcc.id, amount: settleAmount, fx_rate: settleRate, to_account_id: trade.brokerage_account_id, to_amount: brkAmount, to_fx_rate: brkRate }
          : { account_id: trade.brokerage_account_id, amount: brkAmount, fx_rate: brkRate, to_account_id: settleAcc.id, to_amount: settleAmount, to_fx_rate: settleRate };
        Object.assign(txn, { type: 'transfer', category_id: null, occurred_at: startOfDayIso(date), note: label, source: 'stock', is_exception: false });
      }
      if (!original) {
        const [t] = txn ? await insertRows('transactions', [{ id: uid(), ...txn }]) : [null];
        let saved;
        try {
          saved = (await insertRows('stock_trades', [{ ...trade, settlement_txn_id: t?.id ?? null, pending_item_id: form.pending_item_id ?? null }]))[0];
        } catch (e) {
          if (t) await removeRows('transactions', [t.id]);
          throw e;
        }
        await syncRealized();
        return saved;
      }
      let txnId = original.settlement_txn_id;
      if (txn && txnId) await updateRow('transactions', txnId, txn);
      else if (txn) txnId = (await insertRows('transactions', [{ id: uid(), ...txn }]))[0].id;
      else if (txnId) { await removeRows('transactions', [txnId]); txnId = null; }
      const saved = await updateRow('stock_trades', original.id, { ...trade, settlement_txn_id: txnId });
      await syncRealized();
      return saved;
    }

    async function deleteTrade(trade) {
      const ids = [trade.settlement_txn_id, trade.pnl_txn_id].filter(Boolean);
      await removeRows('stock_trades', [trade.id]);
      if (ids.length) await removeRows('transactions', ids);
      await syncRealized(); // 刪掉一筆買進，後面賣出的成本會變
    }

    /** 股利：實拿金額記成收入「投資收入-股利」，總額與預扣存在股利紀錄 */
    async function saveDividend(form, original) {
      const gross = round2(Number(form.gross)); const withholding = round2(Number(form.withholding) || 0);
      const nhi = round2(Number(form.nhi_premium) || 0);
      const net = round2(gross - withholding - nhi);
      if (net < 0) throw new Error('預扣稅額與二代健保合計不可超過股利總額');
      const dep = d.accById.get(form.deposit_account_id);
      const rateDiv = d.rateFor(form.currency, form.pay_date);
      const rateDep = d.rateFor(dep.currency, form.pay_date);
      if (rateDiv == null || rateDep == null) throw new Error('找不到當天匯率');
      const amount = dep.currency === form.currency ? net : round2(net * rateDiv / rateDep);
      const txn = {
        type: 'income', occurred_at: startOfDayIso(form.pay_date), account_id: dep.id, amount, fx_rate: rateDep,
        category_id: d.dividendCat.id, note: `${form.symbol} 股利`, source: 'dividend', is_exception: false,
        to_account_id: null, to_amount: null, to_fx_rate: null,
      };
      const div = {
        brokerage_account_id: form.brokerage_account_id, market: form.market, symbol: form.symbol.trim().toUpperCase(),
        pay_date: form.pay_date, gross, withholding, nhi_premium: nhi, currency: form.currency, note: (form.note ?? '').trim(),
      };
      if (original) {
        await updateRow('transactions', original.transaction_id, txn);
        return updateRow('dividends', original.id, div);
      }
      const [t] = await insertRows('transactions', [{ id: uid(), ...txn, pending_item_id: form.pending_item_id ?? null }]);
      try {
        return (await insertRows('dividends', [{ ...div, transaction_id: t.id }]))[0];
      } catch (e) { await removeRows('transactions', [t.id]); throw e; }
    }

    /** 台股股利入帳（待確認按「入帳了」） */
    const confirmTwDividend = (x) => saveDividend({ ...x, market: 'TW', currency: 'TWD', withholding: x.wire, nhi_premium: x.nhi, note: '' });
    /** 這次不記（例如已經用別的方式記過）；只留最近 60 個 */
    const skipTwDividend = (x) => updateSettings({ divSkip: [...(T().profiles[0]?.settings?.divSkip ?? []), x.key].slice(-60) });
    const deleteDividend = (div) => removeRows('transactions', [div.transaction_id]);

    /** 排序：照 ids 的順序把 sort_order 設成 0, 1, 2…（只寫有變的） */
    async function reorder(table, ids) {
      for (let i = 0; i < ids.length; i++) {
        const r = T()[table].find((x) => x.id === ids[i]);
        if (r && r.sort_order !== i) await updateRow(table, ids[i], { sort_order: i });
      }
    }

    async function saveManualPrice({ market, symbol, price_date, close }) {
      // 同一天已經有就更新（加密帳號的代號在資料庫是亂碼，不能靠資料庫比對）
      const old = T().manual_prices.find((p) => p.market === market && p.symbol === symbol && p.price_date === price_date);
      if (old) return updateRow('manual_prices', old.id, { close: Number(close) });
      return (await insertRows('manual_prices', [{ market, symbol, price_date, close: Number(close) }], { onConflict: 'user_id,market,symbol,price_date' }))[0];
    }

    /** 分類「一律算例外」：開關設定，applyPast 時把過去還沒標例外的也一起改 */
    async function setCategoryException(catId, on, applyPast = false) {
      const cur = d.settings.exceptionCats ?? [];
      const next = on ? [...new Set([...cur, catId])] : cur.filter((x) => x !== catId);
      await updateSettings({ exceptionCats: next });
      if (!on || !applyPast) return 0;
      const ids = pastNotException(catId).map((t) => t.id);
      if (!ids.length) return 0;
      guard();
      const saved = await backend.updateMany('transactions', ids, { is_exception: true });
      commit((t) => ({ ...t, transactions: mergeById(t.transactions, saved) }));
      return saved.length;
    }

    /** 這個分類（含子分類）過去還沒標例外的支出 */
    function pastNotException(catId) {
      const set = d.tree.descendants(catId);
      return T().transactions.filter((t) => t.type !== 'transfer' && set.has(t.category_id) && !t.is_exception);
    }

    // 設定（倉鼠存檔也在這裡）：先改手機上的資料，再一個一個照順序送出。
    // 以前是等伺服器回來才改，兩個寫入同時在路上時，後到的會帶著舊的倉鼠存檔把新的蓋掉（抽到的東西不見）
    async function updateSettings(patch) {
      const p0 = T().profiles[0];
      const id = p0.user_id;
      const me = { patch };
      settingsPending.current.push(me);
      const withPending = (base) => Object.assign({ ...(base ?? {}) }, ...settingsPending.current.map((x) => x.patch));
      const setLocal = (settings) => commit((t) => ({ ...t, profiles: t.profiles.map((p) => (p.user_id === id ? { ...p, settings } : p)) }));
      setLocal({ ...(T().profiles.find((p) => p.user_id === id)?.settings ?? {}), ...patch });
      const run = settingsQ.current.then(waitSynced).then(async () => {
        const cur = T().profiles.find((p) => p.user_id === id) ?? p0; // 送出時用最新的全部設定，前面排隊的改動都在裡面
        try {
          const row = await updateRow('profiles', id, { settings: { ...(cur.settings ?? {}) } });
          return row;
        } finally {
          settingsPending.current = settingsPending.current.filter((x) => x !== me);
          // 伺服器回來的那份可能還沒有之後排隊的改動：補回去，畫面不會跳回舊的
          const now = T().profiles.find((p) => p.user_id === id);
          if (now && settingsPending.current.length) setLocal(withPending(now.settings));
        }
      });
      settingsQ.current = run.catch(() => {});
      return run;
    }

    // ---------------- 帳單（存在設定 bills，見 lib/bills.js） ----------------
    async function putBill(id, row) {
      const before = readBills(T().profiles[0].settings);
      const bills = before.map((b) => (b.id === id ? row : b));
      try { await updateSettings({ bills }); } catch (e) {
        // 沒存成功（例如沒網路）：畫面退回原本的，不要看起來像繳了
        commit((t) => ({ ...t, profiles: t.profiles.map((p) => (p.settings?.bills === bills ? { ...p, settings: { ...p.settings, bills: before } } : p)) }));
        throw e;
      }
    }
    /** 繳了一期。record＝順便記一筆（信用卡記成轉帳）；link＝對到自己早就記好的那筆 */
    async function payBill(bill, { at, amount, account_id, category_id, record, link = null }) {
      const cur = readBills(T().profiles[0].settings).find((b) => b.id === bill.id);
      if (!cur) throw new Error('找不到此帳單，請重新整理');
      if ((cur.paid ?? []).at(-1)?.due === bill.due) throw new Error('本期已有繳款紀錄');
      const tx = record ? uid() : link?.id ?? null;
      await putBill(cur.id, { ...markPaid({ ...cur, due: bill.due }, { at, amount, tx, link: !!link }), ...(account_id ? { account_id } : {}), ...(category_id ? { category_id } : {}) });
      if (!record) return;
      const base = { id: tx, amount, account_id, fx_rate: 1, note: bill.name, occurred_at: at === todayStr() ? new Date().toISOString() : new Date(`${at}T12:00:00`).toISOString() };
      try {
        await saveTxn(bill.kind === 'card' ? { ...base, type: 'transfer', to_account_id: cur.card_id, to_amount: amount, to_fx_rate: 1, note: '繳卡費' }
          : { ...base, type: 'expense', category_id, is_exception: d.useExc && !!exceptionSource(d.tree, category_id, d.settings.exceptionCats) });
      } catch (e) { await putBill(cur.id, cur).catch(() => {}); throw e; }
    }
    /** 取消最近一次：回到那一期，順便記的那筆也刪掉 */
    async function undoBill(bill) {
      const cur = readBills(T().profiles[0].settings).find((b) => b.id === bill.id);
      const last = cur?.paid?.at(-1);
      if (!last) return;
      await putBill(cur.id, undoPaid(cur));
      const t = last.tx && !last.link && T().transactions.find((x) => x.id === last.tx);
      if (t) await deleteTxn(t);
    }

    // ---------------- 分帳群組（存在設定 splitGroups，跟我有關的部分另外記交易） ----------------
    const groupsOf = () => T().profiles[0]?.settings?.splitGroups ?? [];
    const putGroups = (list) => updateSettings({ splitGroups: list });
    const needFo = () => { if (!d.friendsOwe) throw new Error('找不到「應收款」帳戶'); return d.friendsOwe.id; };
    const dropGroupTxns = async (gid) => {
      const ids = T().transactions.filter((t) => t.group_id === gid).map((t) => t.id);
      if (ids.length) await removeRows('transactions', ids);
    };

    async function saveGroup(form, original) {
      const name = form.name.trim();
      const members = [...new Set(form.members.map((m) => m.trim()).filter(Boolean))];
      if (!name) throw new Error('請輸入分帳本名稱');
      if (members.length < 2) throw new Error('至少需有一位其他成員');
      if (groupsOf().some((g) => g.id !== original?.id && g.name === name)) throw new Error('已有同名分帳本');
      if (original) {
        const used = new Set([...(original.expenses ?? []).flatMap((e) => [e.payer, ...Object.keys(e.shares ?? {})]), ...(original.settles ?? []).flatMap((x) => [x.from, x.to])]);
        const gone = [...used].filter((m) => !members.includes(m));
        if (gone.length) throw new Error(`${gone.join('、')} 已有花費紀錄，無法移除`);
        if (original.name !== name) {
          const ids = new Set([...(original.expenses ?? []), ...(original.settles ?? [])].map((x) => x.id));
          const rows = T().transactions.filter((t) => ids.has(t.group_id) && t.counterparty === original.name).map((t) => t.id);
          for (const id of rows) await updateRow('transactions', id, { counterparty: name });
        }
        return putGroups(groupsOf().map((g) => (g.id === original.id ? { ...g, name, members } : g)));
      }
      return putGroups([...groupsOf(), { id: uid(), name, members, expenses: [], settles: [], created: todayStr() }]);
    }

    async function deleteGroup(group) {
      for (const x of [...(group.expenses ?? []), ...(group.settles ?? [])]) await dropGroupTxns(x.id);
      return putGroups(groupsOf().filter((g) => g.id !== group.id));
    }

    /** 新增／修改一筆群組花費；accountId＝我付的時候從哪個帳戶，categoryId＝我那份的分類 */
    async function saveGroupExpense(groupId, form, { accountId, categoryId }, original) {
      const group = groupsOf().find((g) => g.id === groupId);
      if (!group) throw new Error('找不到此分帳本');
      const exp = { id: original?.id ?? uid(), date: form.date, desc: form.desc.trim() || '花費', payer: form.payer, amount: round2(Number(form.amount)), shares: form.shares };
      const err = checkExpense(exp);
      if (err) throw new Error(err);
      const mine = Number(exp.shares['我'] ?? 0);
      if (exp.payer === '我' && !accountId) throw new Error('請選擇付款帳戶');
      if (mine > 0 && !categoryId) throw new Error('請選擇分類');
      const rows = expenseRows({ group, exp, accountId, categoryId, foId: needFo(), uid, at: startOfDayIso(exp.date) });
      if (original) await dropGroupTxns(exp.id);
      if (rows.length) await insertRows('transactions', rows);
      const list = original ? group.expenses.map((e) => (e.id === exp.id ? exp : e)) : [...group.expenses, exp];
      return putGroups(groupsOf().map((g) => (g.id === groupId ? { ...g, expenses: list } : g)));
    }

    async function deleteGroupExpense(groupId, exp) {
      await dropGroupTxns(exp.id);
      return putGroups(groupsOf().map((g) => (g.id === groupId ? { ...g, expenses: g.expenses.filter((e) => e.id !== exp.id), settles: g.settles ?? [] } : g)));
    }

    /** 記一筆結清（例如小華還我 400）；跟我有關才記交易 */
    async function settleGroup(groupId, { from, to, amount, date }, accountId) {
      const group = groupsOf().find((g) => g.id === groupId);
      if (!group) throw new Error('找不到此分帳本');
      const settle = { id: uid(), date: date ?? todayStr(), from, to, amount: round2(Number(amount)) };
      if (!(settle.amount > 0)) throw new Error('請輸入金額');
      if ((from === '我' || to === '我') && !accountId) throw new Error('請選擇帳戶');
      const row = settleRow({ group, settle, accountId, foId: needFo(), uid, at: startOfDayIso(settle.date) });
      if (row) await insertRows('transactions', [row]);
      return putGroups(groupsOf().map((g) => (g.id === groupId ? { ...g, settles: [...(g.settles ?? []), settle] } : g)));
    }

    async function deleteGroupSettle(groupId, settle) {
      await dropGroupTxns(settle.id);
      return putGroups(groupsOf().map((g) => (g.id === groupId ? { ...g, settles: (g.settles ?? []).filter((x) => x.id !== settle.id) } : g)));
    }

    // ---------------- 共用分帳本 → 我的帳本 ----------------
    const booksOf = () => T().profiles[0]?.settings?.splitBooks ?? [];
    /** 改自己這邊記的分帳本資料（我是誰、記過哪些）；沒有就加一本 */
    async function patchBook(token, patch) {
      const cur = booksOf().find((b) => b.token === token);
      const next = { token, me: null, name: '', rec: [], ...cur, ...(typeof patch === 'function' ? patch(cur) : patch) };
      // 分帳本改名：應收款的對象跟著改，才不會分成兩個人
      if (cur?.name && next.name !== cur.name) {
        const ids = new Set(Object.keys(cur.sig ?? {}));
        for (const t of T().transactions.filter((x) => ids.has(x.group_id) && x.counterparty === cur.name)) await updateRow('transactions', t.id, { counterparty: next.name });
      }
      return updateSettings({ splitBooks: cur ? booksOf().map((b) => (b.token === token ? next : b)) : [...booksOf(), next] });
    }
    /** 分帳本從我的清單拿掉（用它的旅行也解除）；已經記進我帳本的交易不動 */
    const removeBook = (token) => {
      const trips = T().profiles[0]?.settings?.trips ?? [];
      return updateSettings({ splitBooks: booksOf().filter((b) => b.token !== token),
        ...(trips.some((t) => t.book === token) ? { trips: trips.map(({ book, ...t }) => (book && book !== token ? { ...t, book } : t)) } : {}) });
    };
    /** 幫沒寫對象的代墊補上是誰（連同已經扣到它的還款） */
    async function nameFriend(txns, name) {
      const who = name.trim().slice(0, 20); if (!who) throw new Error('請輸入姓名');
      for (const t of txns) if (!t.counterparty?.trim()) await updateRow('transactions', t.id, { counterparty: who });
    }
    /** 分帳本一筆 → 我帳本的交易（帳戶、匯率、手續費、例外都算好） */
    function rowsFor(p, { book, people, meId, name }) {
      const { item } = p; const date = item.date;
      const needAcc = item.kind === 'pay' || myPart(item, meId).paid > 0;
      const acc = p.accountId ? d.accById.get(p.accountId) : null;
      if (needAcc && !acc) throw new Error('請選擇付款帳戶');
      const share = Number(item.shares?.[meId] ?? 0);
      const feePct = needAcc && item.kind !== 'pay' ? foreignFeeOf(acc) : 0;
      if (item.kind !== 'pay' && (share > 0 || (feePct > 0 && item.currency !== 'TWD')) && !p.categoryId) throw new Error('請選擇分類');
      const toTwd = book.currency === 'TWD' ? 1 : p.toTwd ?? d.rateFor(book.currency, date) ?? d.fx.latest(book.currency);
      if (!toTwd) throw new Error(`找不到 ${book.currency} 匯率`);
      const old = T().transactions.filter((t) => t.group_id === p.id);
      const accRate = !acc || acc.currency === 'TWD' ? 1 : costRate(T().transactions.filter((t) => t.group_id !== p.id), acc, date) ?? d.rateFor(acc.currency, date) ?? d.fx.latest(acc.currency);
      if (!accRate) throw new Error(`找不到 ${acc.currency} 匯率`);
      const at = p.at && localDate(p.at) === date ? p.at : old[0] && localDate(old[0].occurred_at) === date ? old[0].occurred_at : date === todayStr() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString();
      let n = 0; const key = [p.id, itemSig(item, meId), acc?.id ?? '', p.categoryId ?? ''].join('|');
      const made = ledgerRows({ name, currency: book.currency, item, meId, people, toTwd, foId: needFo(), acc, accRate, feePct, categoryId: p.categoryId, at, uid: () => fixedId(`${key}|${n++}`) });
      const exc = d.useExc && p.categoryId && exceptionSource(d.tree, p.categoryId, d.settings.exceptionCats);
      if (exc || p.exc) made.forEach((r) => { if (r.type === 'expense') r.is_exception = true; });
      if (p.pendingId && made[0]) made[0].pending_item_id = p.pendingId; // 待確認的刷卡：記進分帳本就算確認
      return made;
    }
    /** 旅行裡只有我自己的一筆：不進分帳本，直接記成一般支出。回傳交易 id */
    async function saveOwnItem({ book, people, meId, item, accountId, categoryId }) {
      const [row] = rowsFor({ id: item.id, item, accountId, categoryId }, { book, people, meId, name: book.name });
      const { group_id: _g, counterparty: _c, ...rest } = row;
      await insertRows('transactions', [{ ...rest, note: item.title === '花費' ? '' : item.title, source: 'manual' }], { ignoreDuplicates: true, onConflict: 'id' });
      remember.set('lastAccount', accountId);
      return row.id;
    }
    /**
     * 把分帳本的幾筆記進（或更新、拿掉）我的帳本。
     * plans：[{ id, item, accountId, categoryId, off, keep }]；item 是 null＝分帳本裡已經刪掉；off＝這筆不用記（記過的拿掉）；
     * keep＝我帳本裡的照舊，只是不要再問；已經記好的帳移進分帳本時：at＝原本的時間、toTwd＝實際扣的匯率、pendingId＝待確認、replace＝被換掉的交易
     */
    async function syncSplit({ token, book, people, meId, plans }) {
      const name = booksOf().find((b) => b.token === token)?.name || book.name;
      const rows = []; const sig = {};
      for (const p of plans) {
        if (!p.item) continue;
        if (p.off) { sig[p.id] = '-'; continue; }
        sig[p.id] = itemSig(p.item, meId);
        if (p.keep) continue;
        rows.push(...rowsFor(p, { book, people, meId, name }));
      }
      const ids = new Set(plans.filter((p) => !p.keep).map((p) => p.id));
      const had = T().transactions.filter((t) => ids.has(t.group_id)); const keep = new Set(rows.map((r) => r.id));
      const fresh = rows.filter((r) => !had.some((t) => t.id === r.id)); // 內容完全一樣的不用動
      const swap = new Set(plans.flatMap((p) => p.replace ?? []));
      const old = [...had.filter((t) => !keep.has(t.id)), ...T().transactions.filter((t) => swap.has(t.id))].map((t) => t.id);
      // 先記新的再拿掉舊的：中途斷線最多是重複，再按一次就會整理好，不會不見
      if (fresh.length) await insertRows('transactions', fresh, { ignoreDuplicates: true, onConflict: 'id' });
      if (old.length) await removeRows('transactions', old);
      // 刷卡自動記帳：在這裡確認的，也記住「銀行消費類別 → 你的分類」
      for (const p of plans.filter((x) => x.pendingId && x.categoryId)) {
        const q = T().pending_items.find((x) => x.id === p.pendingId); const bc = q?.source === 'card' ? q.payload?.bank_category : null; const map = T().profiles[0]?.settings?.bankCatMap ?? {};
        if (bc && map[bc] !== p.categoryId) await updateSettings({ bankCatMap: { ...map, [bc]: p.categoryId } });
      }
      await patchBook(token, (cur) => {
        const s = { ...(cur?.sig ?? {}), ...sig }; const rec = new Set(cur?.rec ?? []);
        for (const p of plans) { if (p.item) rec.add(p.id); else { rec.delete(p.id); delete s[p.id]; } }
        return { rec: [...rec], sig: s };
      });
    }

    /** 大量寫入（匯入用），每 500 筆回報進度 */
    async function bulkInsert(table, rows, onProgress) {
      guard();
      const out = [];
      for (let i = 0; i < rows.length; i += 500) {
        out.push(...await backend.insert(table, rows.slice(i, i + 500)));
        onProgress?.(Math.min(rows.length, i + 500), rows.length);
      }
      commit((t) => ({ ...t, [table]: mergeById(t[table], out) }));
      return out;
    }

    /**
     * 查帳機器人送來的成交：照「記一筆成交」存好。
     * 用小樹點數折抵的，交割戶會被扣一筆轉帳，另外記一筆收入「點數折抵」把它補回來。
     */
    async function applyBrokerPending(item) {
      const p = item.payload ?? {};
      // 股息：記成股利（交割戶收入）；預扣稅＝總額－實拿
      if (p.kind === 'dividend') {
        return saveDividend({
          brokerage_account_id: p.brokerage_account_id, market: p.market, symbol: p.symbol, pay_date: p.pay_date,
          gross: p.gross, withholding: round2(Number(p.gross) - Number(p.net)), nhi_premium: 0, currency: p.currency,
          deposit_account_id: p.settlement_account_id, note: '查帳機器人', pending_item_id: item.id,
        });
      }
      const saved = await saveTrade(botTradeForm(p, item.id, d.settings));
      const points = Number(p.points) || 0;
      if (points > 0 && saved.settlement_account_id) {
        let cat = d.categories.find((c) => c.kind === 'income' && !c.archived && c.name === '點數折抵');
        if (!cat) [cat] = await insertRows('categories', [{ id: uid(), kind: 'income', name: '點數折抵', parent_id: null, sort_order: 99 }]);
        await insertRows('transactions', [{
          id: uid(), type: 'income', occurred_at: startOfDayIso(saved.settle_date || saved.trade_date), account_id: saved.settlement_account_id,
          amount: points, fx_rate: 1, category_id: cat.id, note: `小樹點數折抵 ${saved.symbol}`, source: 'stock', is_exception: false,
        }]);
      }
      return saved;
    }

    // ---------- 訂閱 ----------
    /** 一次付：記一筆支出（平攤 N 個月），到期日＝起算日＋N 個月的前一天 */
    async function paySubscription(sub, { date, amount }) {
      const acc = d.accById.get(sub.account_id);
      const rate = acc.currency === 'TWD' ? 1 : d.rateFor(acc.currency, date);
      if (rate == null) throw new Error(`找不到 ${acc.currency} 匯率`);
      await saveTxn({
        type: 'expense', amount, account_id: sub.account_id, category_id: sub.category_id, occurred_at: startOfDayIso(date),
        note: `${sub.name}（${sub.period_months} 個月）`, is_exception: false, fx_rate: rate,
        spread_months: sub.period_months >= 2 ? sub.period_months : null, source: 'manual',
      });
    }

    async function saveSubscription(form, original) {
      const row = {
        name: form.name.trim(), billing: form.billing, amount: round2(Number(form.amount)),
        period_months: form.billing === 'prepaid' ? Math.max(1, Math.round(Number(form.period_months) || 1)) : 1,
        account_id: form.account_id, category_id: form.category_id, start_date: form.start_date, note: (form.note ?? '').trim(),
      };
      if (original) {
        // 每月扣款：金額、帳戶、分類同步到固定收支（之後的扣款才會用新的）
        if (original.recurring_id && row.billing === 'monthly') {
          const rule = T().recurring_rules.find((r) => r.id === original.recurring_id);
          if (rule) await updateRow('recurring_rules', rule.id, { name: row.name, amount: row.amount, account_id: row.account_id, category_id: row.category_id, split: form.split ?? null });
        }
        return updateRow('subscriptions', original.id, { ...row, start_date: original.start_date });
      }
      if (row.billing === 'monthly') {
        const rule = await saveRecurring({
          name: row.name, type: 'expense', account_id: row.account_id, category_id: row.category_id, amount: row.amount,
          note: '訂閱', interval_unit: 'month', interval_count: 1, start_date: row.start_date, end_date: '', active: true, split: form.split ?? null,
        });
        return (await insertRows('subscriptions', [{ ...row, recurring_id: rule.id, end_date: null }]))[0];
      }
      if (form.record !== false) await paySubscription(row, { date: row.start_date, amount: row.amount });
      return (await insertRows('subscriptions', [{ ...row, recurring_id: null, end_date: prepaidEnd(row.start_date, row.period_months) }]))[0];
    }

    /** 停訂（每月扣款）：固定收支設結束日，之後不再產生 */
    async function stopSubscription(sub, date) {
      if (sub.recurring_id) await updateRow('recurring_rules', sub.recurring_id, { end_date: date });
      return updateRow('subscriptions', sub.id, { end_date: date });
    }

    /** 重新訂閱（每月扣款）：固定收支從新的日期再開始 */
    async function restartSubscription(sub, date) {
      const rule = T().recurring_rules.find((r) => r.id === sub.recurring_id);
      if (rule) await saveRecurring({ ...rule, amount: String(rule.amount), start_date: date, end_date: '', active: true }, rule);
      else {
        const r = await saveRecurring({
          name: sub.name, type: 'expense', account_id: sub.account_id, category_id: sub.category_id, amount: sub.amount,
          note: '訂閱', interval_unit: 'month', interval_count: 1, start_date: date, end_date: '', active: true,
        });
        await updateRow('subscriptions', sub.id, { recurring_id: r.id });
      }
      return updateRow('subscriptions', sub.id, { end_date: null, start_date: date });
    }

    /** 續訂（一次付）：再記一筆，到期日往後延 */
    async function renewSubscription(sub, { date, amount, months }) {
      const m = Math.max(1, Math.round(Number(months) || sub.period_months));
      const next = { ...sub, period_months: m, amount: round2(Number(amount)) };
      await paySubscription(next, { date, amount: next.amount });
      return updateRow('subscriptions', sub.id, { amount: next.amount, period_months: m, end_date: renewedEnd(sub, date, m) });
    }

    /** 固定收支標成訂閱／取消標記（取消只拿掉訂閱，固定收支照舊） */
    async function setRecurringSubscription(rule, on) {
      const linked = T().subscriptions.filter((s) => s.recurring_id === rule.id);
      if (on && !linked.length) {
        if (rule.type !== 'expense') throw new Error('僅支出類的固定收支可列為訂閱');
        return (await insertRows('subscriptions', [{
          name: rule.name.slice(0, 40), billing: 'monthly', amount: rule.amount, period_months: 1, account_id: rule.account_id,
          category_id: rule.category_id, recurring_id: rule.id, start_date: rule.start_date, end_date: rule.end_date ?? null, note: '',
        }]))[0];
      }
      if (!on && linked.length) await removeRows('subscriptions', linked.map((s) => s.id));
      return null;
    }

    /** 刪除訂閱：已記的帳不動；每月扣款的固定收支一起刪（還沒確認的待確認項目也會刪） */
    async function deleteSubscription(sub) {
      await removeRows('subscriptions', [sub.id]);
      if (sub.recurring_id) await removeRows('recurring_rules', [sub.recurring_id]);
    }

    return {
      saveSubscription, setRecurringSubscription, stopSubscription, restartSubscription, renewSubscription, deleteSubscription,
      applyBrokerPending, confirmTwDividend, skipTwDividend,
      setCategoryException, pastNotException,
      saveTxn, saveRefund, deleteTxn, saveGroup, deleteGroup, saveGroupExpense, deleteGroupExpense, settleGroup, deleteGroupSettle, saveAccount, saveCategory, saveTemplate, useInstantTemplate, saveRecurring,
      confirmRecurring, skipPending, sameAsRecurring, saveTrade, deleteTrade, saveDividend, deleteDividend, saveManualPrice,
      updateSettings, payBill, undoBill, patchBook, removeBook, nameFriend, syncSplit, saveOwnItem, bulkInsert, insertRows, updateRow, removeRows, reorder, reload: load,
    };
  }, [derived, insertRows, updateRow, removeRows, load]);

  // 查帳機器人送來、資料齊全的券商成交：打開 app 時自動入帳（失敗的留在待確認讓人檢查）
  const autoTried = useRef(new Set());
  useEffect(() => {
    if (!derived || !actions || backend.kind !== 'supabase' || backend.pending) return;
    const todo = derived.pending.filter((p) => p.source === 'broker' && p.payload?.auto && !autoTried.current.has(p.id));
    if (!todo.length) return;
    todo.forEach((p) => autoTried.current.add(p.id));
    (async () => {
      for (const p of todo.sort((a, b) => String(a.payload.trade_date).localeCompare(String(b.payload.trade_date)))) {
        try { await actions.applyBrokerPending(p); } catch (e) { console.warn('查帳機器人成交自動入帳失敗', p.id, e); }
      }
    })();
  }, [derived, actions, backend.kind]);

  // 刷卡通知就是訂閱扣款（名稱、金額、帳戶都對得上）：併進固定收支那筆，不再問一次
  const cardTried = useRef(new Set());
  useEffect(() => {
    if (!dueAt || !derived || !actions || backend.pending || status.offline) return;
    const todo = derived.pending.filter((p) => p.source === 'card' && !cardTried.current.has(p.id));
    todo.forEach((p) => cardTried.current.add(p.id));
    (async () => {
      for (const p of todo) {
        const t = tablesRef.current; const m = matchRecurring(p, { ...t, settings: t.profiles[0]?.settings });
        if (m?.sure) { try { await actions.sameAsRecurring(p, m); } catch (e) { console.warn('刷卡併入固定收支失敗', e); } }
      }
    })();
  }, [dueAt]); // eslint-disable-line react-hooks/exhaustive-deps

  // 信件送來的電子發票：帳上已經有的補上品項後收掉，不用問
  const invBusy = useRef(false); const invTried = useRef(new Set());
  useEffect(() => {
    if (!dueAt || !derived || !actions || backend.pending || status.offline || invBusy.current) return;
    const todo = derived.invoiceDone.filter((x) => !invTried.current.has(x.p.id)); if (!todo.length) return;
    invBusy.current = true; todo.forEach((x) => invTried.current.add(x.p.id));
    (async () => {
      for (const { p, txn, note } of todo) {
        try { if (note) await actions.updateRow('transactions', txn.id, { note }); await actions.skipPending(p); } catch (e) { console.warn('電子發票整理失敗', e); }
      }
      invBusy.current = false;
    })();
  }, [dueAt, derived, actions, backend.pending, status.offline]);

  // 股票頁開著時每分鐘重讀股價（排程盤中每 10 分鐘寫一次）
  const refreshPrices = useCallback(() => (tablesRef.current ? loadShared(tablesRef.current) : Promise.resolve()), [loadShared]);

  const fullStatus = useMemo(() => ({ ...status, queued, synced }), [status, queued, synced]);
  const value = useMemo(() => ({ backend, user, status: fullStatus, data: derived, actions, refreshPrices }), [backend, user, fullStatus, derived, actions, refreshPrices]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export { TABLES };
