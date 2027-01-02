// 記一筆（新增／修改）：支出、收入、轉帳；內建計算機鍵盤；分帳；轉帳手續費；外幣自動帶匯率
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLedger, remember } from '../store.jsx';
import { Cute, Icon, addOverride, Seg, Sheet, Tile, accountIcon, categoryIcon, go, useAction, useBal, usePink, useUI } from './kit.jsx';
import { AccountSelect, CategoryPicker } from './pickers.jsx';
import { AddToBook, BookItem } from '../pages/SplitItem.jsx';
import { evaluate, hasOperator, press } from '../lib/calc.js';
import { fmt, round2 } from '../lib/money.js';
import { addDays, fromInputDateTime, localDate, toInputDateTime, todayStr } from '../lib/dates.js';
import { activeTrip, readTrips } from '../lib/trips.js';
import { catOfNames, catOfTitle } from '../lib/splitbook.js';
import { oweText, typeOf } from '../lib/grouplist.js';
import { confident, guessCategories } from '../lib/guess.js';
import { exceptionSource, validateCategory } from '../lib/categories.js';
import { canPay, costRate, foreignFeeOf, foreignToTwd, shareOut, splitGroupOf, spreadMonthLabel } from '../lib/ledger.js';

const CUR_NAMES = { TWD: '台幣', JPY: '日圓', USD: '美元', KRW: '韓元', EUR: '歐元', THB: '泰銖', HKD: '港幣', CNY: '人民幣', SGD: '新幣', GBP: '英鎊', AUD: '澳幣', CAD: '加幣', CHF: '瑞郎', NZD: '紐幣' };

// 鍵盤：5 欄，數字在左、運算在右（像 CWMoney）
const PAD = [
  ['7', '8', '9', '×', '÷'],
  ['4', '5', '6', '-', 'C'],
  ['1', '2', '3', '+', '⌫'],
];
const LABEL = { '-': '−', C: 'AC', '⌫': '⌫' };
const ARIA = { '⌫': '刪除', C: '清除', '-': '減', '+': '加', '×': '乘', '÷': '除' };

export function Keypad({ onKey, onDone }) {
  return (
    <div className="keypad" role="group" aria-label="計算機">
      <div className="kp-bar"><button type="button" className="kp-hide" onClick={onDone} aria-label="收起鍵盤"><Icon name="chev" /></button></div>
      <div className="kp-grid">
        {PAD.flat().map((k) => (
          <button type="button" key={k} data-k={k} className={/^\d$/.test(k) ? 'num' : 'op'} onClick={() => onKey(k)} aria-label={ARIA[k] ?? k}>
            {k === '⌫' ? <Icon name="arrowLeft" /> : (LABEL[k] ?? k)}
          </button>
        ))}
        <button type="button" className="num" data-k="00" onClick={() => onKey('00')}>00</button>
        <button type="button" className="num" data-k="0" onClick={() => onKey('0')}>0</button>
        <button type="button" className="num" data-k="." onClick={() => onKey('.')} aria-label="小數點">.</button>
        <button type="button" className="ok" onClick={onDone}>OK</button>
      </div>
    </div>
  );
}

function MiniAmount({ label, expr, active, onFocus, currency, placeholder = '0', auto = false }) {
  const v = evaluate(expr);
  return (
    <button type="button" className={`mini-amount ${active ? 'active' : ''}`} onClick={onFocus} aria-label={label}>
      <span className="ph">{hasOperator(expr) ? expr : ''}</span>
      <span className="num">{expr ? (v == null ? expr : fmt(v, currency, { exact: true })) : <span className={auto ? '' : 'ph'}>{placeholder}</span>}</span>
    </button>
  );
}

/** 點到分帳的其中一筆，打開的是整筆分帳；群組裡的要回群組改 */
export default function EntrySheet(props) {
  const { data, backend, user } = useLedger();
  const [opened] = useState(() => {
    const t = props.original; const st = data.settings;
    if (!t?.group_id) return {};
    const trips = readTrips(st);
    const book = (st.splitBooks ?? []).find((b) => (b.rec ?? []).includes(t.group_id) || b.sig?.[t.group_id]);
    const local = (st.splitGroups ?? []).find((g) => [...(g.expenses ?? []), ...(g.settles ?? [])].some((e) => e.id === t.group_id));
    if (book) { const trip = trips.find((x) => x.book === book.token); return { home: { name: book.name, token: book.token, to: trip ? ['trips', trip.id] : ['split', book.token] } }; }
    if (local) return { home: { name: local.name, to: ['group', local.id] } };
    const whole = splitGroupOf(t, data.transactions, data.friendsOwe?.id);
    return whole ? { whole } : {};
  });
  const form = <EntryForm {...props} original={opened.whole?.original ?? props.original} whole={opened.whole} home={opened.home} />;
  return opened.home?.token && backend?.split && !user?.demo ? <BookItem token={opened.home.token} id={props.original.group_id} to={opened.home.to} fallback={form} onClose={() => props.onClose(true)} /> : form;
}

/** 打開時每個人填了多少：剛好平分的留空（改總額會跟著重分），不一樣的帶原本的金額 */
function splitInit(whole, src) {
  if (src.split_mine == null) return { mine: '' };
  const mine = Number(src.split_mine); const list = whole ? whole.mates.map((m) => m.amount) : [Number(src.amount) - mine];
  const same = (r) => Math.abs(r.mine - mine) < 0.005 && r.mates.every((v, i) => Math.abs(v - list[i]) < 0.005);
  const blank = list.map(() => null);
  if (same(shareOut(src.amount, null, blank))) return { mine: '' };
  if (same(shareOut(src.amount, mine, blank))) return { mine: String(mine) };
  return { mine: String(mine), ...Object.fromEntries(list.map((v, i) => [`p_${i + 1}`, String(v)])) };
}

function EntryForm({ original, whole, home, initial = {}, onClose, onSaved }) {
  const { data, actions, backend, user } = useLedger();
  const { confirm, toast, openEntry, prompt } = useUI();
  const [toBook, setToBook] = useState(null); // 要放進群組的內容 { books, draft }
  const [run, busy] = useAction();
  const { accById, settings } = data;
  const feeChild = original ? data.transactions.find((t) => t.parent_id === original.id) : null;
  const locked = original && (original.source === 'stock' || original.source === 'dividend');

  // 別人先付、我還沒還的：帳戶是「應收款」，打開還是用「別人先付」的樣子
  const owed = !!original && !home && original.type === 'expense' && !original.group_id && !original.refund_of && accById.get(original.account_id)?.type === 'friends_owe';
  const firstAccount = () => {
    const cands = [initial.account_id, owed ? null : original?.account_id, settings.defaultAccountId, remember.get('lastAccount')];
    for (const id of cands) { const a = id && accById.get(id); if (a && (!owed || a.currency === 'TWD') && (!a.hidden || id === original?.account_id)) return id; }
    return data.accounts.find((a) => !a.hidden && a.type !== 'brokerage' && a.type !== 'friends_owe' && (!owed || a.currency === 'TWD'))?.id ?? null;
  };
  // 預設分類：'smart' 照時間和金額猜｜'first' 第一個主分類（分類選單最上面那個）｜'last' 上次選的｜'none' 不帶
  const smart = settings.categoryDefault === 'smart';
  // 補記別天的帳（時間是帶進來的中午 12 點）不知道真正幾點，就不看時間
  const guess = (t, iso, amt) => (t === 'transfer' ? [] : guessCategories({ txns: data.transactions, tree: data.tree, type: t, at: new Date(iso), amount: amt, limit: 4, timeKnown: !initial.occurred_at || iso !== initial.occurred_at }));
  const lastCat = (t) => {
    const mode = settings.categoryDefault;
    if (mode === 'smart') { const g = guess(t, initial.occurred_at ?? new Date().toISOString(), null); if (confident(g)) return g[0].id; }
    if (mode === 'none') return null;
    if (mode === 'first') return data.tree.roots[t]?.find((n) => !n.archived)?.id ?? null;
    const id = remember.get(`lastCategory.${t}`);
    const n = id && data.tree.byId.get(id);
    return n && !n.archived && n.kind === t ? id : null;
  };

  const src = original ?? initial;
  const [type, setType] = useState(src.type ?? 'expense');
  const [ex, setEx] = useState(() => ({
    ...(owed ? { mine: '', p_1: '0' } : splitInit(whole, src)), // 欠別人的那筆只記了我的份，所以對方是 0
    amount: original?.orig_currency ? String(Number(original.orig_amount)) : src.amount != null ? String(Number(src.amount)) : '',
    twd: original?.orig_currency ? String(Number(original.amount)) : '',
    fee: feeChild ? String(Number(feeChild.amount)) : '',
    to_amount: original?.to_amount != null ? String(Number(original.to_amount)) : '',
  }));
  const [active, setActive] = useState(original || !settings.keypadOnOpen ? null : 'amount');
  const [accountId, setAccountId] = useState(firstAccount);
  const [toAccountId, setToAccountId] = useState(src.to_account_id ?? null);
  const initCat = src.category_id ?? (src.type === 'transfer' ? null : lastCat(src.type ?? 'expense'));
  const [categoryId, setCategoryId] = useState(initCat);
  const alwaysExc = (id) => data.useExc && !!exceptionSource(data.tree, id, data.settings.exceptionCats);
  const [when, setWhen] = useState(toInputDateTime(src.occurred_at ?? new Date().toISOString()));
  const [note, setNote] = useState(src.note ?? '');
  const [isException, setIsException] = useState(!!src.is_exception || (!original && alwaysExc(initCat)));
  const [split, setSplit] = useState(src.split_mine != null || !!initial.split || owed);
  // 誰先付：'me' 我先付、之後跟大家收｜'other' 別人先付，我只記自己那份
  const [payer, setPayer] = useState(owed ? 'other' : 'me');
  const newMate = useRef(false); const splitRef = useRef(null);
  const [spread, setSpread] = useState(src.spread_months ? String(src.spread_months) : '');
  const [from, setFrom] = useState(src.spread_from?.slice(0, 7) ?? ''); // 計入月份（平攤）從哪個月開始；'' ＝付款當月
  const [who, setWho] = useState(src.counterparty ?? '');
  // 分帳幫好幾個人代墊：每個人一列（名字＋金額；金額沒填就平分）。金額放在 ex[`p_${id}`]，跟計算機共用
  const [mates, setMates] = useState(() => (whole ? whole.mates.map((m, i) => ({ id: i + 1, name: m.name, paid: m.paid })) : [{ id: 1, name: src.counterparty ?? '' }]));
  // 當場就給錢的：收到哪個帳戶（預設上次收的，沒有就現金）
  const canReceive = (a) => a.currency === 'TWD' && !['friends_owe', 'brokerage', 'credit_card', 'asset'].includes(a.type);
  const [paidTo, setPaidTo] = useState(() => whole?.paidTo ?? (() => {
    const l = data.accounts.filter((a) => !a.hidden && canReceive(a)); return (l.find((a) => a.id === remember.get('lastBack')) ?? l.find((a) => a.type === 'cash') ?? l[0])?.id ?? null;
  })());
  const [fxRate, setFxRate] = useState(original ? String(Number(original.fx_rate)) : '');
  const [toFxRate, setToFxRate] = useState(original?.to_fx_rate ? String(Number(original.to_fx_rate)) : '');
  const [manual, setManual] = useState({ fx: !!original, toFx: !!original, toAmount: !!original, twd: !!original?.orig_currency });
  // 台幣帳戶（刷卡、台幣錢包）付外幣：選了外幣就打外幣金額，自動換算台幣；選過的幣別會記住（出國時不用每筆重選）
  const [payCur, setPayCur] = useState(original ? (original.orig_currency ?? null) : (remember.get('tripCurrency') || null));
  const [error, setError] = useState('');
  // 自動猜的分類：自己選過就不再動它
  const picked = useRef(!!src.category_id);
  const excTouched = useRef(false);
  const chooseCat = (id) => { picked.current = true; setCategoryId(id); if (alwaysExc(id)) setIsException(true); setError(''); };
  // 「再記一筆」帶入的金額：第一次按數字直接取代，按運算子則接在後面（例如 +50）
  const [freshAmount, setFreshAmount] = useState(!!initial.repeat);
  const [tplName, setTplName] = useState(null);
  const [fxOpen, setFxOpen] = useState(false);
  const [tab, setTab] = useState(src.type ?? 'expense');
  const optRef = useRef(null);
  const [pickCat, setPickCat] = useState(false);
  // 粉紅主題：分類直接排成格子、計算機一直在下面
  const pink = usePink();
  const mask = useBal();
  const [catTab, setCatTab] = useState('recent');
  const [drill, setDrill] = useState(null);
  const [padOpen, setPadOpen] = useState(true);

  const acc = accById.get(accountId);
  const toAcc = accById.get(toAccountId);
  const currency = acc?.currency ?? 'TWD';
  const toCurrency = toAcc?.currency ?? 'TWD';
  const date = when.slice(0, 10);
  const amount = evaluate(ex.amount);
  const crossCurrency = type === 'transfer' && toAcc && toCurrency !== currency;

  // 換類型時，分類換成該類型上次用的
  const changeType = (t) => {
    setType(t); setError('');
    if (t !== 'transfer' && data.tree.byId.get(categoryId)?.kind !== t) { picked.current = false; setCategoryId(lastCat(t)); }
    if (t !== 'expense') setSplit(false);
    // 計算機停在這個類型沒有的欄位（例如轉帳的手續費）就回到金額
    setActive((a) => ((a === 'mine' && t !== 'expense') || ((a === 'fee' || a === 'to_amount') && t !== 'transfer') || (a === 'twd' && t === 'transfer') ? null : a));
  };

  // 外幣：自動帶當天匯率（當天沒有就用最近一天），可以手動改
  const autoRate = useMemo(() => data.fx.lookup(currency, date), [data.fx, currency, date]);
  // 外幣現金花掉：用換匯成本（當初換的台幣 ÷ 拿到的外幣），花掉的台幣＝當初付的台幣
  const cost = useMemo(() => (currency !== 'TWD' && type === 'expense' ? costRate(data.transactions, acc, date, original?.id) : null),
    [data.transactions, acc, currency, type, date, original?.id]);
  const foreignPay = type !== 'transfer' && currency === 'TWD' && payCur && payCur !== 'TWD' ? payCur : null;
  const payRate = useMemo(() => (foreignPay ? (data.fx.lookup(foreignPay, date)?.rate ?? data.fx.latest(foreignPay)) : null), [data.fx, foreignPay, date]);
  const feePct = type === 'expense' ? foreignFeeOf(acc) : 0;
  const twdAuto = foreignPay ? foreignToTwd(amount, payRate, feePct) : null;
  const twdAmount = foreignPay ? (manual.twd ? evaluate(ex.twd) : twdAuto) : null;
  const autoToRate = useMemo(() => data.fx.lookup(toCurrency, date), [data.fx, toCurrency, date]);
  useEffect(() => {
    if (manual.fx) return;
    setFxRate(currency === 'TWD' ? '1' : cost ? String(Math.round(cost * 1e8) / 1e8) : autoRate ? String(autoRate.rate) : '');
  }, [currency, autoRate, cost, manual.fx]);
  useEffect(() => { if (!manual.toFx) setToFxRate(toCurrency === 'TWD' ? '1' : autoToRate ? String(autoToRate.rate) : ''); }, [toCurrency, autoToRate, manual.toFx]);
  useEffect(() => {
    if (type !== 'transfer' || manual.toAmount) return;
    if (!crossCurrency) { setEx((e) => ({ ...e, to_amount: amount != null ? String(amount) : '' })); return; }
    const r1 = Number(fxRate); const r2 = Number(toFxRate);
    setEx((e) => ({ ...e, to_amount: amount != null && r1 > 0 && r2 > 0 ? String(round2(amount * r1 / r2)) : '' }));
  }, [amount, fxRate, toFxRate, crossCurrency, type, manual.toAmount]);

  // 猜分類：金額停下來再猜，數字打到一半不會一直跳
  const canGuess = !original && !initial.pending_item_id && !initial.repeat && type !== 'transfer';
  const guessAmt = foreignPay ? twdAmount : amount != null && amount > 0 ? amount * (Number(fxRate) || 1) : null;
  const [settled, setSettled] = useState(null);
  useEffect(() => { const t = setTimeout(() => setSettled(guessAmt), 350); return () => clearTimeout(t); }, [guessAmt]);
  const guesses = useMemo(() => (canGuess ? guess(type, fromInputDateTime(when), settled) : []), [canGuess, type, when, settled, data.transactions, data.tree]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!smart || !canGuess || picked.current || !confident(guesses) || guesses[0].id === categoryId) return;
    setCategoryId(guesses[0].id);
    if (!excTouched.current) setIsException(alwaysExc(guesses[0].id));
  }, [guesses]); // eslint-disable-line react-hooks/exhaustive-deps

  // 交換轉出、轉入；跨幣別時金額也一起對調
  const swapAccounts = () => {
    if (!toAccountId) return;
    const from = accountId;
    setAccountId(toAccountId); setToAccountId(from);
    if (crossCurrency) setEx((e) => ({ ...e, amount: e.to_amount, to_amount: e.amount }));
    setManual((m) => ({ ...m, fx: false, toFx: false }));
    setError('');
  };

  const onKey = (k) => {
    setError('');
    const field = active ?? 'amount'; // 粉紅主題的鍵盤一直開著，沒選欄位時就是金額
    if (!active) setActive('amount');
    const replace = freshAmount && field === 'amount' && /^[0-9.]/.test(k);
    if (field === 'amount') setFreshAmount(false);
    // 只有兩個人分：改一邊，另一邊自動補足
    const pair = mates.length === 1 ? { mine: `p_${mates[0].id}`, [`p_${mates[0].id}`]: 'mine' }[field] : null;
    setEx((e) => ({ ...e, ...(pair ? { [pair]: '' } : {}), [field]: press(replace ? '' : e[field] ?? '', k) }));
    if (field === 'to_amount') setManual((m) => ({ ...m, toAmount: true }));
    if (field === 'twd') setManual((m) => ({ ...m, twd: true }));
    if (field === 'amount' && foreignPay) setManual((m) => ({ ...m, twd: false })); // 改了外幣金額 → 台幣重算
  };
  const finishKeypad = () => {
    setEx((e) => { const v = evaluate(e[active]); return v == null ? e : { ...e, [active]: String(v) }; });
    setActive(null);
  };

  const shares = shareOut(amount ?? 0, evaluate(ex.mine), mates.map((m) => evaluate(ex[`p_${m.id}`] ?? '')), foreignPay ?? currency);
  const myPart = shares.mine; // 別人先付時，我只記自己這份；付款人是名單上第一個
  const byOther = split && payer === 'other';
  const owe = byOther && !mates[0].paid; // 還沒還他：不扣帳戶，記成我欠他

  const checkShares = () => {
    if (shares.mine < 0 || shares.mates.some((v) => v < 0)) throw new Error('分攤金額合計超過總額');
    if (Math.abs(shares.diff) > 0.005) throw new Error(`分攤金額合計${shares.diff > 0 ? '少' : '多'} ${fmt(Math.abs(shares.diff), foreignPay ?? currency)}`);
  };
  /** all＝不管分帳那塊，照整筆算（要放進群組時，怎麼分在那邊決定） */
  function buildForm(all = false) {
    const sp = split && !all; const other = byOther && !all;
    if (!(amount > 0)) throw new Error(sp ? '請輸入總額' : '請輸入金額');
    if (!acc) throw new Error('請選擇帳戶');
    if (type !== 'transfer' && !categoryId && !(sp && !other && shares.mine === 0)) throw new Error('請選擇分類');
    if (type === 'transfer') {
      if (!toAcc) throw new Error('請選擇轉入帳戶');
      if (toAcc.id === acc.id) throw new Error('轉出與轉入帳戶不可相同');
    }
    if (!(Number(fxRate) > 0)) throw new Error(`查無 ${currency} 匯率，請手動輸入`);
    if (foreignPay && !(twdAmount > 0)) throw new Error(`查無 ${foreignPay} 匯率，請輸入台幣金額`);
    if (type === 'transfer' && !(Number(toFxRate) > 0)) throw new Error(`請輸入 ${toCurrency} 匯率`);
    const toAmount = type === 'transfer' ? (crossCurrency ? evaluate(ex.to_amount) : amount) : null;
    if (type === 'transfer' && !(toAmount > 0)) throw new Error('請輸入轉入金額');
    const form = {
      type, amount, account_id: acc.id, category_id: categoryId, occurred_at: fromInputDateTime(when),
      note, is_exception: isException, fx_rate: Number(fxRate), to_account_id: toAcc?.id, to_amount: toAmount,
      to_fx_rate: Number(toFxRate) || 1, fee: type === 'transfer' ? evaluate(ex.fee) ?? 0 : 0,
      pending_item_id: initial.pending_item_id, source: initial.source,
      counterparty: friendsXfer ? (who.trim() || null) : acc.type === 'friends_owe' ? original?.counterparty ?? null : null,
      spread_months: type !== 'transfer' && spread ? Number(spread) : null, spread_from: spread && from ? `${from}-01` : null,
    };
    if (foreignPay) Object.assign(form, { amount: twdAmount, fx_rate: 1, orig_currency: foreignPay, orig_amount: amount });
    if (whole) form.whole_split = true;
    if (sp && !data.friendsOwe) throw new Error('找不到「應收款」帳戶');
    if (other) {
      // 別人先付：只記我那份。還沒還他就掛在應收款（我欠他），已經還了就從帳戶扣
      if (!(myPart > 0)) throw new Error('我的分攤金額需大於 0');
      checkShares();
      const code = foreignPay ?? (currency !== 'TWD' ? currency : null);
      if (!owe) Object.assign(form, foreignPay ? { amount: Math.round((twdAmount * myPart) / amount), orig_amount: myPart } : { amount: myPart });
      else Object.assign(form, {
        account_id: data.friendsOwe.id, fx_rate: 1, counterparty: mates[0].name.trim() || null,
        amount: !code ? myPart : Math.round(foreignPay ? (manual.twd ? (twdAmount * myPart) / amount : myPart * payRate) : myPart * Number(fxRate)),
        orig_currency: code, orig_amount: code ? myPart : null,
      });
    } else if (sp) {
      checkShares();
      if (!shares.mates.some((v) => v > 0)) throw new Error('其他人的分攤金額皆為 0，請關閉分帳');
      form.split = { mine: shares.mine };
      form.counterparty = mates.length > 1 ? null : mates[0].name.trim() || null;
      let list = shares.mates;
      if (foreignPay) {
        // 分帳＋外幣：每個人照同樣比例換成台幣，原幣金額寫進備註
        const r = twdAmount / amount;
        form.split.mine = Math.round(shares.mine * r);
        list = list.map((v) => Math.round(v * r));
        list[list.length - 1] += twdAmount - form.split.mine - list.reduce((a, v) => a + v, 0);
        form.note = `${note}${note ? ' ' : ''}（${foreignPay} ${amount}）`;
        form.orig_currency = null; form.orig_amount = null;
      }
      if (mates.length > 1) form.split.people = mates.map((m, i) => ({ name: m.name.trim(), amount: list[i], paid: !!m.paid }));
      if (mates.some((m) => m.paid)) {
        if (!accById.get(paidTo)) throw new Error('請選擇收款帳戶');
        form.split.paidTo = paidTo; form.split.paid = !!mates[0].paid;
      }
    }
    return form;
  }

  /** 「再記一筆」要帶入的資料：剛剛填的內容（不含分帳、手續費、待確認的連結） */
  const repeatInitial = () => ({
    repeat: true, type, amount: evaluate(ex.amount) ?? '', account_id: accountId, to_account_id: toAccountId,
    category_id: type === 'transfer' ? null : categoryId, note, is_exception: isException,
    occurred_at: fromInputDateTime(when), counterparty: who || null,
  });

  /** again = true：存好後馬上開一張帶入同樣資料的新表單 */
  async function save(again = false) {
    let form;
    try { form = buildForm(); } catch (e) { setError(e.message); return; }
    const next = repeatInitial();
    const msg = original ? '已更新' : '已記帳';
    const ok = await run(() => actions.saveTxn(form, original));
    if (!ok) return;
    onSaved?.();
    if (!original && type !== 'transfer' && currency === 'TWD') remember.set('tripCurrency', foreignPay ?? '');
    onClose(true);
    if (again) { toast(msg); openEntry({ initial: next }); return; }
    // 新記的一筆：提示裡附「再記一筆」，不想再記就讓它自己消失
    if (!original && !initial.pending_item_id) toast(msg, { action: { label: '再記一筆', onClick: () => openEntry({ initial: next }) } });
    else toast(msg);
  }

  // 原本那筆支出才能退款（退款本身、分帳轉進應收款的那筆不行）
  const canRefund = original && (!whole || whole.expense) && original.type === 'expense' && type === 'expense' && !original.refund_of;
  const refunded = canRefund ? data.transactions.filter((t) => t.refund_of === original.id) : [];
  function openRefund() { onClose(); openEntry({ refundFor: whole?.expense ?? original }); }
  async function remove() {
    const group = original.group_id ? data.transactions.filter((t) => t.group_id === original.group_id).length : 1;
    const msg = group > 1 ? '分帳的應收款紀錄會一併刪除，確定刪除？'
      : feeChild ? '手續費紀錄會一併刪除，確定刪除？'
        : refunded.length ? `${refunded.length} 筆退款會一併刪除，確定刪除？` : '確定刪除此筆紀錄？';
    if (!(await confirm(msg, { ok: '刪除', danger: true }))) return;
    if (await run(() => actions.deleteTxn(original), '已刪除')) onClose(true);
  }

  async function saveAsTemplate() {
    if (!tplName?.trim()) { setError('請輸入範本名稱'); return; }
    const ok = await run(() => actions.saveTemplate({
      name: tplName, mode: 'fill', type, account_id: accountId, to_account_id: toAccountId, category_id: categoryId,
      amount: amount ?? '', note, is_exception: isException,
    }), '已儲存為範本');
    if (ok) setTplName(null);
  }

  const title = initial.pending_item_id ? (initial.source === 'recurring' ? '確認固定收支' : '確認交易') : original ? '編輯交易' : initial.repeat ? '再記一筆' : '記一筆';
  const canRepeat = !original && !initial.pending_item_id;
  if (locked) {
    return (
      <Sheet title="交易明細" onClose={() => onClose(false)}>
        <div className="notice">此筆由{original.source === 'dividend' ? '股利' : original.type === 'transfer' ? '股票交割' : '股票賣出損益'}自動產生，請至「股票」修改。</div>
        <div className="formlist">
          <div className="frow"><span className="lbl">金額</span><div className="ctrl num">{fmt(original.amount, currency)}</div></div>
          <div className="frow"><span className="lbl">帳戶</span><div className="ctrl">{acc?.name}{toAcc ? ` → ${toAcc.name}` : ''}</div></div>
          <div className="frow"><span className="lbl">備註</span><div className="ctrl">{original.note}</div></div>
        </div>
        <a className="btn block" href="#stocks" onClick={() => onClose(false)}>前往股票頁</a>
      </Sheet>
    );
  }

  const chain = categoryId ? data.tree.chain(categoryId) : [];
  const leaf = chain[chain.length - 1];
  const parentPath = chain.slice(0, -1).map((c) => c.name).join('-');
  const [y, mo, d] = date.split('-');
  const shiftDay = (n) => setWhen(`${addDays(date, n)}${when.slice(10)}`);
  const balanceOf = (a) => (a ? mask(fmt(data.balances.get(a.id), a.currency, { exact: true })) : '');
  const canTemplate = !original && !initial.pending_item_id;
  const toAmountShown = crossCurrency ? evaluate(ex.to_amount) : amount;
  const friendsXfer = type === 'transfer' && (acc?.type === 'friends_owe' || toAcc?.type === 'friends_owe');
  const people = useMemo(() => {
    const m = new Map();
    data.transactions.forEach((t) => { if (t.counterparty) m.set(t.counterparty, (m.get(t.counterparty) ?? 0) + 1); });
    // 群組的名字也記在對象欄，不是人，不列
    const books = new Set([...(settings.splitBooks ?? []), ...(settings.splitGroups ?? [])].map((b) => b.name));
    return [...m].filter(([n]) => !books.has(n)).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  }, [data.transactions, settings.splitBooks, settings.splitGroups]);
  const whoRow = (
    <div className="frow">
      <label htmlFor="who" className="lbl">對象</label>
      <div className="ctrl">
        <input id="who" list="who-list" maxLength={40} value={who} placeholder="姓名（選填）" onFocus={() => setActive(null)} onChange={(e) => setWho(e.target.value)} />
        <datalist id="who-list">{people.map((n) => <option key={n} value={n} />)}</datalist>
      </div>
    </div>
  );

  const fxBlock = (
    <>
      {foreignPay && (
        <button type="button" className={`fxline ${active === 'twd' ? 'active' : ''}`} onClick={() => { setEx((e) => ({ ...e, twd: '' })); setActive('twd'); }} aria-label="台幣金額，可於帳單確認後修改">
          <span className="grow">
            {manual.twd ? '台幣（手動輸入）' : `匯率 ${payRate ? Math.round(payRate * 10000) / 10000 : '—'}${feePct ? `＋海外手續費 ${feePct}%` : ''}`}
          </span>
          <b className="num">{active === 'twd' && ex.twd ? fmt(evaluate(ex.twd) ?? 0) : twdAmount != null ? `≈ ${fmt(twdAmount)}` : '—'}</b>
          <Icon name="chev" className="chev" />
        </button>
      )}
      {currency !== 'TWD' && type === 'expense' && cost && !manual.fx && amount > 0 && (
        <div className="fxline static"><span className="grow">平均換匯成本 1 {currency} ＝ {Math.round(cost * 10000) / 10000} 元</span><b className="num">≈ {fmt(amount * cost)}</b></div>
      )}
    </>
  );
  const cur = foreignPay ?? currency;
  const removeMate = (id) => { setMates((ms) => ms.filter((m) => m.id !== id)); setEx((e) => { const { [`p_${id}`]: _, ...r } = e; return r; }); setActive(null); };
  const patchMate = (id, p) => { setError(''); setMates((ms) => ms.map((m) => (m.id === id ? { ...m, ...p } : m))); };
  const togglePaid = (m) => { setActive(null); patchMate(m.id, { paid: !m.paid }); };
  const addMate = (name = '') => setMates((ms) => [...ms, { id: Math.max(...ms.map((m) => m.id)) + 1, name }]);
  // 點名字：加進來（先填空白那列），再點一次拿掉
  const tapName = (n) => {
    setActive(null);
    const has = mates.find((m) => m.name.trim() === n); const blank = mates.find((m) => !m.name.trim());
    if (has) { if (mates.length > 1) removeMate(has.id); else patchMate(has.id, { name: '' }); } else if (blank) patchMate(blank.id, { name: n }); else addMate(n);
  };
  const even = () => { setActive(null); setEx((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith('p_')).map(([k, v]) => [k, k === 'mine' ? '' : v]))); };
  const isEven = !ex.mine && mates.every((m) => !ex[`p_${m.id}`]);
  const names = people.slice(0, 8);
  const toGet = round2(shares.mates.reduce((a, v, i) => a + (mates[i].paid ? 0 : v), 0));
  const nameInput = (m, placeholder) => <input className="sp-name" maxLength={40} value={m.name} ref={(el) => { if (el && newMate.current && m.id === mates[mates.length - 1].id && !m.name) { newMate.current = false; el.focus(); } }} aria-label="成員姓名" placeholder={placeholder} onFocus={() => setActive(null)} onChange={(e) => patchMate(m.id, { name: e.target.value })} />;
  // 正在填的那格不要被鍵盤蓋住
  useEffect(() => { if (active === 'mine' || active?.startsWith('p_')) { const t = setTimeout(() => splitRef.current?.querySelector('.mini-amount.active')?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60); return () => clearTimeout(t); } return undefined; }, [active]);
  const paidBtn = (m, name) => <button type="button" className="sp-state" aria-pressed={!!m.paid} aria-label={`${m.name.trim() || name}已還款`} onClick={() => togglePaid(m)}><i><Icon name="check" /></i>已還款</button>;
  // 可以放進去的群組（還沒分過、不是還款或退款）
  const intoBooks = backend?.split && !user?.demo && !home && !whole && type === 'expense' && !spread && !refunded.length && !original?.group_id && !original?.refund_of && !original?.parent_id && acc && acc.type !== 'friends_owe'
    ? (settings.splitBooks ?? []).filter((x) => x.me).map((x) => ({ ...x, type: readTrips(settings).some((t) => t.book === x.token) ? 'trip' : x.type })) : [];
  const splitBlock = (
    <>
      {split && (
        <div className="formlist sp" ref={splitRef}>
          {intoBooks.length > 0 && (
            <div className="sp-pad sp-who">
              <span className="lbl">分帳方式</span>
              <div className="chips wrap" role="group" aria-label="分帳方式">
                <button type="button" className="chip" aria-pressed>單筆</button>
                {intoBooks.map((x) => <button key={x.token} type="button" className="chip opt" aria-pressed={false} onClick={() => shareIt([x])}><Icon name={typeOf(x.type).icon} />{x.name || '群組'}</button>)}
              </div>
            </div>
          )}
          <div className="sp-pad"><Seg label="付款人" value={payer} onChange={(v) => { setPayer(v); setError(''); setMates((ms) => ms.map((m) => ({ ...m, paid: false }))); }} options={[{ value: 'me', label: '我付款' }, { value: 'other', label: '其他人付款' }]} /></div>
          <div className="sp-pad sp-who">
            <span className="lbl">分帳對象</span>
            <div className="chips wrap" role="group" aria-label="分帳對象">
              {names.map((n) => <button key={n} type="button" className="chip" aria-pressed={mates.some((m) => m.name.trim() === n)} onClick={() => tapName(n)}>{n}</button>)}
              <button type="button" className="chip add" onClick={() => { setActive(null); newMate.current = true; addMate(); }}>＋ 新增成員</button>
            </div>
          </div>
          <div className="sp-pad sp-head"><span className="lbl">分攤金額</span><button type="button" className="chip" disabled={isEven} onClick={even}>均分</button></div>
          <div className="sp-row">
            <span className="sp-name">我</span>
            <MiniAmount label="我的分攤" expr={ex.mine} active={active === 'mine'} onFocus={() => setActive('mine')} currency={cur} placeholder={fmt(shares.mine, cur)} auto />
            <span className="sp-gap" />{mates.length > 1 && <span className="sp-x" />}
          </div>
          {mates.map((m, i) => (
            <div className="sp-row" key={m.id}>
              {nameInput(m, mates.length > 1 ? `成員 ${i + 1}` : '姓名（選填）')}
              <MiniAmount label={`${m.name.trim() || `成員 ${i + 1}`}的分攤`} expr={ex[`p_${m.id}`] ?? ''} active={active === `p_${m.id}`} onFocus={() => setActive(`p_${m.id}`)} currency={cur} placeholder={fmt(shares.mates[i], cur)} auto />
              {payer === 'me' || i === 0 ? paidBtn(m, `成員 ${i + 1}`)
                : <button type="button" className="sp-state swap" onClick={() => { setActive(null); setMates((ms) => [{ ...m, paid: false }, ...ms.filter((x) => x.id !== m.id).map((x) => ({ ...x, paid: false }))]); }}>設為付款人</button>}
              {mates.length > 1 && <button type="button" className="sp-x" aria-label={`移除${m.name.trim() || `成員 ${i + 1}`}`} onClick={() => removeMate(m.id)}><Icon name="x" /></button>}
            </div>
          ))}
          {!byOther && mates.some((m) => m.paid) && (
            <div className="frow"><span className="lbl">收款帳戶</span><div className="ctrl"><AccountSelect className="" value={paidTo} filter={canReceive} onChange={setPaidTo} /><Icon name="chev" className="chev" /></div></div>
          )}
          {amount > 0 && (Math.abs(shares.diff) > 0.005
            ? <div className="sp-sum expense">合計{shares.diff > 0 ? '少' : '多'} {fmt(Math.abs(shares.diff), cur)}</div>
            : <div className="sp-sum">我的支出 <b className="num">{fmt(shares.mine, cur)}</b>{byOther
              ? owe ? <> · {oweText(-1, [mates[0].name])} <b className="num">{fmt(shares.mine, cur)}</b></> : ` · 由「${acc?.name ?? '帳戶'}」支付`
              : toGet > 0 ? <> · {oweText(1, mates.filter((m) => !m.paid).map((m) => m.name.trim() || '朋友'))} <b className="num">{fmt(toGet, cur)}</b></> : ' · 已全數收回'}</div>)}
        </div>
      )}
      {friendsXfer && <div className="formlist">{whoRow}</div>}
    </>
  );

  // 其他選項：一排按鈕，按了才展開，不用找「進階設定」
  const canSplit = type === 'expense' && (!original || whole || (!original.group_id && !original.parent_id && !original.refund_of));
  const showFx = currency !== 'TWD' || (type === 'transfer' && toCurrency !== 'TWD');
  const reveal = () => setTimeout(() => optRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60);
  const opt = (label, on, onClick, icon) => <button key={label} type="button" className="chip opt" aria-pressed={on} onClick={onClick}><Icon name={icon} />{label}</button>;
  const optChips = (
    <div className="opts" role="group" aria-label="其他選項">
      {canSplit && opt('分帳', split, () => { setSplit(!split); setError(''); if (!split) setTimeout(() => splitRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60); if (active && (active !== 'amount' || amount > 0)) finishKeypad(); }, 'people')}
      {type !== 'transfer' && data.useExc && !pink && opt('例外', isException, () => { excTouched.current = true; setIsException(!isException); }, 'star')}
      {type !== 'transfer' && opt('計入月份', !!spread, () => { if (active) finishKeypad(); setSpread(spread ? '' : '1'); setFrom(''); if (!spread) reveal(); }, 'calendar')}
      {showFx && opt('匯率', fxOpen, () => { if (active) finishKeypad(); setFxOpen(!fxOpen); if (!fxOpen) reveal(); }, 'swap')}
      {canTemplate && opt('存成範本', tplName != null, () => { if (active) finishKeypad(); setTplName(tplName == null ? '' : null); if (tplName == null) reveal(); }, 'bolt')}
      {canRefund && opt(`退款${refunded.length ? `（${refunded.length}）` : ''}`, false, openRefund, 'back')}
    </div>
  );
  const spreadOn = type !== 'transfer' && !!spread;
  const payMonth = when.slice(0, 7); const spFrom = from || payMonth; const addMonth = (ym, n) => { const x = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n; return `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`; };
  const spMonths = Array.from({ length: 16 }, (_, i) => addMonth(payMonth, i - 3)); if (!spMonths.includes(spFrom)) spMonths.unshift(spFrom);
  // 選結束月份就好，不用自己算幾個月；改起始月份時，長度不變、結束跟著移
  const spN = Number(spread) || 1; const spTo = addMonth(spFrom, spN - 1); const spEnds = Array.from({ length: Math.max(36, spN) }, (_, i) => addMonth(spFrom, i));
  const spLabel = (ym) => spreadMonthLabel(ym, payMonth);
  const optRows = (spreadOn || tplName != null || (showFx && fxOpen) || (isException && type !== 'transfer' && data.useExc && !pink)) && (
    <div className="formlist" ref={optRef}>
      {isException && type !== 'transfer' && data.useExc && !pink && <div className="sp-sum">例外：不定期的大額支出，報表可分開統計</div>}
      {spreadOn && [['spfrom', '起始月份', spFrom, spMonths, (v) => setFrom(v === payMonth ? '' : v)], ['spto', '結束月份', spTo, spEnds, (v) => setSpread(String(spEnds.indexOf(v) + 1))]].map(([id, label, value, list, pick]) => (
        <div className="frow" key={id}>
          <label htmlFor={id}>{label}</label>
          <div className="ctrl">
            <select id={id} value={value} onChange={(ev) => pick(ev.target.value)} onFocus={() => setActive(null)}>
              {list.map((m) => <option key={m} value={m}>{spLabel(m)}</option>)}
            </select>
          </div>
        </div>
      ))}
      {spreadOn && amount > 0 && (from || spN > 1) && <div className="sp-sum">{`${Number(when.slice(5, 7))}/${Number(when.slice(8, 10))} ${type === 'income' ? '入帳' : '扣款'}，${spN === 1 ? `報表計入 ${spLabel(spFrom)}` : `報表每月計入 ${fmt((split ? (byOther ? myPart : shares.mine) : amount) / spN, cur)}`}`}</div>}
      {showFx && fxOpen && currency !== 'TWD' && (
        <div className="frow">
          <label htmlFor="fx">{currency} 匯率</label>
          <div className="ctrl"><input id="fx" inputMode="decimal" value={fxRate} placeholder="請輸入" onFocus={() => setActive(null)} onChange={(e) => { setFxRate(e.target.value); setManual((m) => ({ ...m, fx: true })); }} /></div>
        </div>
      )}
      {showFx && fxOpen && type === 'transfer' && toCurrency !== 'TWD' && toCurrency !== currency && (
        <div className="frow">
          <label htmlFor="tofx">{toCurrency} 匯率</label>
          <div className="ctrl"><input id="tofx" inputMode="decimal" value={toFxRate} placeholder="請輸入" onFocus={() => setActive(null)} onChange={(e) => { setToFxRate(e.target.value); setManual((m) => ({ ...m, toFx: true })); }} /></div>
        </div>
      )}
      {tplName != null && (
        <div className="frow">
          <span className="lbl">範本名稱</span>
          <div className="ctrl" style={{ gap: 8 }}>
            <input aria-label="範本名稱" placeholder="例如：早餐" value={tplName} onFocus={() => setActive(null)} onChange={(e) => setTplName(e.target.value)} />
            <button type="button" className="btn small" onClick={saveAsTemplate} disabled={busy}>儲存</button>
          </div>
        </div>
      )}
    </div>
  );

  const applyTemplate = (t) => {
    changeType(t.type);
    setCatTab('recent'); setDrill(null);
    if (t.account_id && accById.get(t.account_id)) setAccountId(t.account_id);
    setToAccountId(t.to_account_id ?? null);
    if (t.type !== 'transfer') { picked.current = !!t.category_id; setCategoryId(t.category_id ?? null); }
    setEx((e) => ({ ...e, amount: t.amount != null && t.amount !== '' ? String(Number(t.amount)) : e.amount }));
    if (t.note) setNote(t.note);
    setIsException(!!t.is_exception);
    setTab(t.type);
    if (t.amount == null || t.amount === '') setActive('amount');
  };

  const templateList = (
    <div className="list">
      {data.templates.length ? data.templates.map((t) => (
        <button key={t.id} type="button" className="item" onClick={() => applyTemplate(t)}>
          {t.type === 'transfer' ? <Tile name="swap" tone="plain" round size={38} /> : <Tile name={categoryIcon(data.tree, t.category_id)} tone={t.type === 'income' ? 'income' : ''} round size={38} />}
          <div className="main"><div className="title">{t.name}</div><div className="sub">{t.type === 'transfer' ? `${accById.get(t.account_id)?.name ?? ''} → ${accById.get(t.to_account_id)?.name ?? ''}` : t.category_id ? data.tree.path(t.category_id) : ''}</div></div>
          {t.amount != null && t.amount !== '' && <span className="num">{fmt(t.amount)}</span>}
        </button>
      )) : <div className="empty">尚無範本</div>}
    </div>
  );

  // 旅行中、有跟別人分帳：一起花的直接去那趟記，不用自己算
  const trip = !original && !initial.pending_item_id && !initial.repeat && type === 'expense' ? activeTrip(settings, todayStr()) : null;
  // 直接放進群組：金額、帳戶、時間照原本的；已經記好的，原本那筆換成我的部分，不會記兩次
  const shareBooks = (original || initial.pending_item_id) && !split ? intoBooks : [];
  function shareIt(books) {
    let form;
    try { form = buildForm(true); } catch (e) { setError(e.message); return; }
    setError(''); setActive(null);
    const names = []; for (let n = data.tree.byId.get(form.category_id); n; n = n.parent_id ? data.tree.byId.get(n.parent_id) : null) names.push(n.name);
    setToBook({ books, draft: {
      title: (form.note.trim() || names[0] || '').split('\n')[0].slice(0, 60), cat: catOfTitle(form.note) ?? catOfNames(names), catId: form.category_id, date: localDate(form.occurred_at),
      currency: form.orig_currency ?? currency, amount: form.orig_amount ?? form.amount, acc: form.account_id,
      ...(form.orig_currency ? { twd: form.amount, feePct } : {}),
      plan: { at: form.occurred_at, exc: form.is_exception, pendingId: form.pending_item_id ?? null, replace: original ? [original.id] : [] },
    } });
  }
  const tripBook = trip?.book && intoBooks.find((x) => x.token === trip.book);
  const tripRow = home ? (
    <button type="button" className="notice row-flex split-notice" onClick={() => { onClose(false); go(...home.to); }}>
      <span className="grow">此筆屬於群組「{home.name}」</span><b>前往修改</b><Icon name="chev" className="chev" />
    </button>
  ) : shareBooks.length ? (
    <button type="button" className="notice row-flex split-notice" onClick={() => shareIt(shareBooks)}>
      <span className="grow">{shareBooks.length === 1 ? `群組「${shareBooks[0].name || '群組'}」` : '和群組分帳'}</span><b>加入群組</b><Icon name="chev" className="chev" />
    </button>
  ) : tripBook && !split && (
    <button type="button" className="notice row-flex split-notice" onClick={() => { if (amount > 0) { shareIt([tripBook]); return; } addOverride.want = trip.id; onClose(false); go('trips', trip.id); }}>
      <span className="grow">群組「{trip.name}」</span><b>加入群組</b><Icon name="chev" className="chev" />
    </button>
  );

  if (toBook) return <AddToBook books={toBook.books} draft={toBook.draft} onClose={() => setToBook(null)} onDone={() => { onSaved?.(); onClose(true); }} />;

  if (pink) {
    const kind = type === 'transfer' ? 'expense' : type;
    const live = (n) => !n.archived || n.id === categoryId;
    const hasKids = (n) => n.children.some(live);
    const roots = (data.tree.roots[kind] ?? []).filter(live);
    const ctab = catTab === 'recent' && type !== 'transfer' ? 'all' : catTab; // 'recent' 是轉帳的主畫面
    const drillNode = drill && data.tree.byId.get(drill)?.kind === kind ? data.tree.byId.get(drill) : null;
    const inChain = (n) => chain.some((c) => c.id === n.id);
    const pick = chooseCat;
    // 新增分類：在主分類那層加主分類，點進某個分類後就加在它底下；新增完直接選它
    const addCategory = async (parentId) => {
      const parent = parentId ? data.tree.byId.get(parentId) : null;
      const name = await prompt(parent ? `在「${parent.name}」底下新增分類` : `新增${kind === 'income' ? '收入' : '支出'}主分類`, { ok: '新增', placeholder: '分類名稱' });
      if (name == null) return;
      const draft = { name: name.trim(), kind, parent_id: parentId ?? null };
      const e = validateCategory(data.tree, draft);
      if (e) { toast(e); return; }
      const saved = await run(() => actions.saveCategory(draft), '已新增分類');
      if (saved?.id) pick(saved.id);
    };
    const addBtn = (parentId) => (
      <button key="add" type="button" className="pe-cat add" onClick={() => addCategory(parentId)}>
        <span className="pe-addicon" aria-hidden="true">＋</span>
        <span>新增分類</span>
      </button>
    );
    const catBtn = (n, { label = n.name, onTap, sel, more = false } = {}) => (
      <button key={`${n.id}-${label}`} type="button" className="pe-cat" aria-pressed={!!sel} onClick={onTap}>
        <Cute name={categoryIcon(data.tree, n.id)} />
        <span>{label}{more && <i aria-label="有子分類"> ›</i>}</span>
      </button>
    );
    const tabs = type === 'transfer'
      ? [['recent', '轉帳', 'swap'], ...(canTemplate ? [['tpl', '範本', 'bolt']] : [])]
      : [['all', '全部', 'list'], ...(canTemplate ? [['tpl', '範本', 'bolt']] : []), ['set', '設定', 'gear']];
    const TYPES = [['expense', '支出', 'user'], ['income', '收入', 'moneybag'], ['transfer', '轉帳', 'card']];
    const ROWS = [['×', '7', '8', '9'], ['÷', '4', '5', '6'], ['-', '1', '2', '3'], ['+', '.', '0', '⌫']];
    const TARGET = { mine: '我的分攤', fee: '手續費', to_amount: '轉入金額', twd: '台幣金額' };
    const shownAmount = hasOperator(ex.amount) ? ex.amount.replace(/-/g, '−') : fmt(amount ?? 0, foreignPay ?? currency, { exact: true });
    return (
      <Sheet title={title} onClose={() => onClose(false)} full bare className="pe-sheet">
        <div className="pe-head">
          <button type="button" className="pe-x" aria-label="取消" onClick={() => onClose(false)}><Icon name="x" /></button>
          {TYPES.map(([v, l, ic]) => (
            <button key={v} type="button" className="pe-type" aria-pressed={type === v} aria-label={l}
              onClick={() => { setTab(v); changeType(v); setDrill(null); if (v === 'transfer' || catTab === 'set') setCatTab('recent'); }}>
              <Cute name={ic} />{type === v && <span>{l}</span>}
            </button>
          ))}
          <button type="button" className="pe-x ok" aria-label="儲存" onClick={() => save()} disabled={busy}><Icon name="check" /></button>
        </div>
        {title !== '記一筆' && <div className="pe-title">{title}</div>}

        <div className="pe-scroll">
          {tripRow}
          <div className="pe-tabs" role="tablist">
            {tabs.map(([v, l, ic]) => (
              <button key={v} type="button" role="tab" aria-selected={ctab === v}
                onClick={() => { if (v === 'set') { onClose(false); go('categories'); return; } setCatTab(v); if (v !== 'all') setDrill(null); }}>
                <Cute name={ic} />{l}
              </button>
            ))}
          </div>

          {ctab === 'tpl' ? templateList : type !== 'transfer' ? (
            (
              <>
                {drillNode && (
                  <div className="pe-crumb">
                    <button type="button" onClick={() => setDrill(drillNode.parent_id ?? null)}><Icon name="back" />{drillNode.parent_id ? data.tree.byId.get(drillNode.parent_id)?.name : '全部'}</button>
                    <b>{drillNode.name}</b>
                  </div>
                )}
                <div className="pe-grid">
                  {drillNode && catBtn(drillNode, { label: `${drillNode.name}（不細分）`, onTap: () => pick(drillNode.id), sel: categoryId === drillNode.id })}
                  {(drillNode ? drillNode.children.filter(live) : roots).map((n) => catBtn(n, {
                    // 主分類一律點進去（裡面有「整個○○」和新增分類）；下一層有子分類才點進去，沒有就直接選
                    onTap: () => { if (!drillNode || hasKids(n)) { setDrill(n.id); setCatTab('all'); } else pick(n.id); },
                    sel: inChain(n), more: !drillNode || hasKids(n),
                  }))}
                  {(!drillNode || data.tree.depth(drillNode.id) < 3) && addBtn(drillNode?.id ?? null)}
                </div>
              </>
            )
          ) : (
            <>
              <div className="pe-xfer">
                <div className="pe-xacc">
                  <Cute name={accountIcon(acc)} />
                  <b>{acc?.name ?? '轉出帳戶'}</b>
                  <span className="num expense">-{fmt(amount ?? 0, currency, { exact: true })}</span>
                  <AccountSelect className="overlay-select" value={accountId} onChange={(v) => { setAccountId(v); setManual((m) => ({ ...m, fx: false })); }} />
                </div>
                <button type="button" className="pe-swap" onClick={swapAccounts} disabled={!toAccountId} aria-label="交換轉出和轉入帳戶"><Icon name="swap" /></button>
                <div className="pe-xacc">
                  <Cute name={toAcc ? accountIcon(toAcc) : 'swap'} />
                  <b>{toAcc?.name ?? '請選擇帳戶'}</b>
                  {toAcc && <span className="num income">+{fmt(toAmountShown ?? 0, toCurrency, { exact: true })}</span>}
                  <AccountSelect className="overlay-select" value={toAccountId} placeholder="選擇轉入帳戶" filter={(a) => a.id !== accountId} onChange={(v) => { setToAccountId(v); setManual((m) => ({ ...m, toFx: false, toAmount: false })); }} />
                </div>
              </div>
              {crossCurrency && (
                <button type="button" className={`fxline ${active === 'to_amount' ? 'active' : ''}`} onClick={() => setActive('to_amount')} aria-label="轉入金額">
                  <span className="grow">轉入金額（{toCurrency}）</span><b className="num">{fmt(toAmountShown ?? 0, toCurrency, { exact: true })}</b><Icon name="chev" className="chev" />
                </button>
              )}
              <div className="efield">
                <span className="elabel">手續費</span>
                <MiniAmount label="手續費" expr={ex.fee} active={active === 'fee'} onFocus={() => setActive('fee')} currency={currency} placeholder="選填" />
              </div>
            </>
          )}

          {ctab !== 'tpl' && type !== 'transfer' && leaf && <div className="pe-sel">已選：{data.tree.path(leaf.id)}{isException && data.useExc && <span className="badge">例外</span>}</div>}
          {fxBlock}
          {ctab !== 'tpl' && optChips}
          {splitBlock}
          {ctab !== 'tpl' && optRows}
          {currency !== 'TWD' && !cost && autoRate && !manual.fx && autoRate.date !== date && (
            <p className="small muted">查無當日匯率，採用 {autoRate.date} 匯率。</p>
          )}
        </div>

        <div className={`pe-pad ${padOpen ? '' : 'closed'}`}>
          <button type="button" className="pe-handle" aria-label={padOpen ? '收起計算機' : '打開計算機'} aria-expanded={padOpen} onClick={() => setPadOpen(!padOpen)}><Icon name={padOpen ? 'down' : 'up'} /></button>
          {error && <div className="pe-err" role="alert">{error}</div>}
          <div className="pe-row">
            {type !== 'transfer' ? (
              <label className="pe-key soft pe-accbtn" aria-label={`帳戶：${acc?.name ?? '未選'}`}>
                <Cute name={accountIcon(acc)} />
                <AccountSelect className="overlay-select" value={accountId} filter={(a) => canPay(a) || a.id === accountId} onChange={(v) => { setAccountId(v); setManual((m) => ({ ...m, fx: false })); }} />
              </label>
            ) : <span />}
            <div className="pe-display">
              <input className="pe-note" placeholder="備註" aria-label="備註" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              <span className="pe-acc">{acc?.name ?? ''}({foreignPay ?? currency})</span>
              <button type="button" className={`pe-amt num ${active && active !== 'amount' ? '' : 'on'}`} onClick={() => setActive('amount')} aria-label={split ? '總額' : '金額'}>{shownAmount}</button>
              {currency === 'TWD' && type !== 'transfer' ? (
                <label className={`pe-cur ${foreignPay ? 'on' : ''}`} aria-label="幣別">
                  {foreignPay ?? '$'}
                  <select aria-label="幣別" value={foreignPay ?? 'TWD'} onChange={(e) => { setPayCur(e.target.value === 'TWD' ? null : e.target.value); setManual((m) => ({ ...m, twd: false })); }}>
                    {Object.entries(CUR_NAMES).map(([c, n]) => <option key={c} value={c}>{n} {c}</option>)}
                  </select>
                </label>
              ) : <span className="pe-cur static">{currency}</span>}
            </div>
          </div>
          {active && active !== 'amount' && <div className="pe-target">正在輸入：{TARGET[active] ?? '成員分攤'}　<button type="button" className="link" onClick={() => setActive('amount')}>返回金額</button></div>}
          <div className="pe-row4">
            {type !== 'transfer' && data.useExc
              ? <button type="button" className="pe-key soft" aria-pressed={isException} onClick={() => { excTouched.current = true; setIsException(!isException); }} aria-label="例外（不定期的大額支出）"><Cute name="face" /><small>例外</small></button>
              : <span />}
            <label className="pe-key soft pe-date">
              <span className="num">{date === todayStr() ? 'TODAY' : `${mo}/${d}`}</span>
              <input type="datetime-local" aria-label="日期時間" value={when} onChange={(e) => e.target.value && setWhen(e.target.value)} />
            </label>
            {original
              ? <button type="button" className="pe-key soft" onClick={remove} disabled={busy} aria-label="刪除"><Icon name="trash" /></button>
              : canRepeat
                ? <button type="button" className="pe-key soft" onClick={() => save(true)} disabled={busy} aria-label="儲存並新增下一筆"><span className="pe-plus">＋</span></button>
                : <span />}
            <button type="button" className="pe-key soft" onClick={() => save()} disabled={busy} aria-label="儲存"><span className="pe-check"><Icon name="check" /></span></button>
          </div>
          {padOpen && (
            <div className="pe-keys">
              {ROWS.flat().map((k) => (
                <button key={k} type="button" className={`pe-key ${/^[\d.]$/.test(k) ? '' : 'soft'}`} onClick={() => onKey(k)} aria-label={ARIA[k] ?? (k === '.' ? '小數點' : k)}>
                  {k === '⌫' ? <span className="pe-del"><Icon name="x" /></span> : k === '-' ? '−' : k}
                </button>
              ))}
            </div>
          )}
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet title={title} onClose={() => onClose(false)} onSave={() => save()} saving={busy} full>
      <div className="etabs" role="tablist">
        {[...(canTemplate ? [['templates', '範本']] : []), ['expense', '支出'], ['income', '收入'], ['transfer', '轉帳']].map(([v, l]) => (
          <button key={v} type="button" role="tab" aria-selected={tab === v} onClick={() => { setTab(v); if (v !== 'templates') changeType(v); }}>{l}</button>
        ))}
      </div>

      {tab === 'templates' ? (
        templateList
      ) : (
        <>
          {tripRow}
          {type !== 'transfer' ? (
            <>
            <div className="ehero">
              <button type="button" className="catcard" onClick={() => { setActive(null); setPickCat(true); }} aria-label={`分類：${leaf ? data.tree.path(leaf.id) : '未選'}`}>
                <Tile name={categoryIcon(data.tree, categoryId)} tone={type === 'income' ? 'income' : ''} round size={52} />
                {parentPath && <span className="cc-parent">{parentPath}</span>}
                <b className="cc-leaf">{leaf ? leaf.name : '選擇分類'}</b>
                <Icon name="chev" className="chev down" />
              </button>
              <div className="hamt-wrap">
                <button type="button" className={`hamt ${active === 'amount' ? 'active' : ''}`} onClick={() => setActive('amount')} aria-label="金額">
                  <span className="cur">{split ? '總額' : ''}</span>
                  <span className="expr num">{hasOperator(ex.amount) ? ex.amount.replace(/-/g, '−') : ''}</span>
                  <span className={`val num ${type}`}>{fmt(amount ?? 0, foreignPay ?? currency, { exact: true })}</span>
                </button>
                {currency === 'TWD' ? (
                  <label className={`curchip ${foreignPay ? 'on' : ''}`}>
                    {foreignPay ? `${CUR_NAMES[foreignPay] ?? foreignPay} ${foreignPay}` : '台幣'}<Icon name="chev" className="caret" />
                    <select aria-label="幣別" value={foreignPay ?? 'TWD'} onChange={(e) => { setPayCur(e.target.value === 'TWD' ? null : e.target.value); setManual((m) => ({ ...m, twd: false })); }}>
                      {Object.entries(CUR_NAMES).map(([c, n]) => <option key={c} value={c}>{n} {c}</option>)}
                    </select>
                  </label>
                ) : <span className="curchip static">{CUR_NAMES[currency] ?? currency} {currency}</span>}
              </div>
            </div>
            {canGuess && guesses.length > 1 && (
              <div className="chips guess" role="group" aria-label="建議分類">
                {guesses.map((g) => <button key={g.id} type="button" className="chip" aria-pressed={categoryId === g.id} onClick={() => chooseCat(g.id)}>{data.tree.byId.get(g.id).name}</button>)}
              </div>
            )}
            {fxBlock}
            </>
          ) : (
            <div className="xfer">
              <div className="xacc">
                <Tile name={accountIcon(acc)} round size={48} />
                <b>{acc?.name ?? '轉出帳戶'}</b>
                <AccountSelect id="acc" className="overlay-select" value={accountId} onChange={(v) => { setAccountId(v); setManual((m) => ({ ...m, fx: false })); }} />
              </div>
              <button type="button" className="swapbtn" onClick={swapAccounts} disabled={!toAccountId} aria-label="交換轉出和轉入帳戶"><Icon name="swap" /></button>
              <div className="xacc right">
                <b>{toAcc?.name ?? '轉入帳戶'}</b>
                {toAcc ? <Tile name={accountIcon(toAcc)} round size={48} /> : <Tile name="plus" tone="plain" round size={48} />}
                <AccountSelect id="to" className="overlay-select" value={toAccountId} placeholder="選擇轉入帳戶" filter={(a) => a.id !== accountId} onChange={(v) => { setToAccountId(v); setManual((m) => ({ ...m, toFx: false, toAmount: false })); }} />
              </div>
              <button type="button" className={`xamt from ${active === 'amount' ? 'active' : ''}`} onClick={() => setActive('amount')} aria-label="轉出金額">
                <span className="lbl">轉出金額 <i>{currency}</i></span>
                <span className="num">{hasOperator(ex.amount) ? ex.amount.replace(/-/g, '−') : fmt(amount ?? 0, currency, { exact: true })}</span>
              </button>
              <button type="button" className={`xamt to ${active === 'to_amount' ? 'active' : ''}`} onClick={() => crossCurrency && setActive('to_amount')} disabled={!crossCurrency} aria-label="轉入金額">
                <span className="lbl">轉入金額 <i>{toCurrency}</i></span>
                <span className="num">{fmt(toAmountShown ?? 0, toCurrency, { exact: true })}</span>
              </button>
            </div>
          )}

          {/* 按鈕緊接在金額下面，按了就在正下方展開，不用捲來捲去找 */}
          {optChips}
          {splitBlock}
          {optRows}

          <div className="datebar">
            <button type="button" aria-label="前一天" onClick={() => shiftDay(-1)}><Icon name="back" /></button>
            <label className="db-mid">
              <span className="num">{y}/{mo}/{d}</span><span className="small muted num">{when.slice(11, 16)}</span>
              <input id="when" type="datetime-local" aria-label="時間" value={when} onChange={(e) => e.target.value && setWhen(e.target.value)} />
            </label>
            <button type="button" aria-label="後一天" onClick={() => shiftDay(1)}><Icon name="chev" /></button>
          </div>

          {owe && <div className="efield"><div className="ebox"><span className="muted small">帳戶</span><span className="grow muted">尚未還款，不會扣款</span></div></div>}
          {type !== 'transfer' ? !owe && (
            <div className="efield">
              <div className="ebox">
                <span className="muted small">帳戶</span><span className="grow">{acc?.name ?? '選擇帳戶'}{acc && acc.currency !== 'TWD' ? `（${acc.currency}）` : ''}</span>
                {acc && acc.type !== 'brokerage' && <span className="small">餘額 <b className={`num ${data.balances.get(acc.id) < 0 ? 'expense' : ''}`}>{balanceOf(acc)}</b></span>}
                <AccountSelect id="acc" className="overlay-select" value={accountId} filter={(a) => canPay(a) || a.id === accountId} onChange={(v) => { setAccountId(v); setManual((m) => ({ ...m, fx: false })); }} />
              </div>
            </div>
          ) : (
            <div className="efield">
              <span className="elabel">手續費</span>
              <MiniAmount label="手續費" expr={ex.fee} active={active === 'fee'} onFocus={() => setActive('fee')} currency={currency} placeholder="請輸入金額" />
            </div>
          )}

          <textarea className="input enote" rows={note.length > 20 || note.includes('\n') ? 3 : 1} maxLength={500} placeholder="備註" aria-label="備註" value={note} onChange={(e) => setNote(e.target.value)} onFocus={() => setActive(null)} />

          {currency !== 'TWD' && !cost && autoRate && !manual.fx && autoRate.date !== date && (
            <p className="small muted">查無當日匯率，採用 {autoRate.date} 匯率。</p>
          )}
          {error && <div className="error" role="alert">{error}</div>}

          {!active && (
            <div className={original || canRepeat ? 'grid2' : ''}>
              {original && <button type="button" className="btn danger" onClick={remove} disabled={busy}><Icon name="trash" className="chev" />刪除</button>}
              {canRepeat && <button type="button" className="btn" onClick={() => save(true)} disabled={busy}>再記一筆</button>}
              <button type="button" className="btn primary block" onClick={() => save()} disabled={busy}>{busy ? '儲存中…' : '儲存'}</button>
            </div>
          )}
          {active && <Keypad onKey={onKey} onDone={finishKeypad} />}
          {pickCat && <CategoryPicker kind={type} value={categoryId} onClose={() => setPickCat(false)} onPick={(id) => { chooseCat(id); setPickCat(false); if (!(amount > 0)) setActive('amount'); }} />}
        </>
      )}
    </Sheet>
  );
}
