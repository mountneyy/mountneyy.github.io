// 群組裡的一筆：新增花費、還款。版面照大家用慣的分帳工具：頭像點誰付、頭像點跟誰分
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon, Item, Seg, Sheet, Tile, go, useAction, useUI } from '../ui/kit.jsx';
import { CategoryButton } from '../ui/pickers.jsx';
import { AvatarPick } from '../ui/Avatar.jsx';
import { PayWith, useSplitLedger } from '../ui/useSplitLedger.jsx';
import { CATS, CURRENCIES, num, useBook, uuid } from '../ui/useBook.js';
import { useLedger } from '../store.jsx';
import { typeOf } from '../lib/grouplist.js';
import { catOfTitle, checkItem, newPerson } from '../lib/splitbook.js';
import { splitShares } from '../lib/ledger.js';
import { fmt, round2 } from '../lib/money.js';
import { todayStr } from '../lib/dates.js';

/** 一段的標題，右邊放切換 */
const Part = ({ label, action, children }) => <div className="gi-part"><div className="gi-head"><span>{label}</span>{action}</div>{children}</div>;

/** draft：已經記好或待確認的一筆要放進來（金額、日期、帳戶都定了，一定是我付的） */
export function ItemSheet({ b, me, original, ledger, nameOf, api, own, draft, from, onClose, onDone }) {
  const { confirm, prompt } = useUI();
  const [run, busy] = useAction();
  const { book } = b;
  const people = b.people;
  const mineFirst = useMemo(() => [...people].sort((x, y) => Number(y.id === me) - Number(x.id === me)), [people, me]); // 我排第一個
  const [kind, setKind] = useState(original?.kind === 'pay' ? 'pay' : 'expense');
  const isPay = kind === 'pay';
  const [title, setTitle] = useState(original?.title ?? draft?.title ?? '');
  const [cat, setCat] = useState(original?.cat ?? draft?.cat ?? 'food');
  const [catOpen, setCatOpen] = useState(false);
  const [date, setDate] = useState(original?.date ?? draft?.date ?? todayStr());
  const [currency, setCurrency] = useState(original?.currency ?? draft?.currency ?? (localStorage.getItem('mountney.split.cur') || book.currency));
  const [amount, setAmount] = useState(original ? String(original.amount) : draft ? String(draft.amount) : '');
  const [rate, setRate] = useState(original ? String(original.rate) : draft?.rate ? String(draft.rate) : '1');
  const [payer, setPayer] = useState(original?.payer ?? me);
  const [to, setTo] = useState(() => (original?.kind === 'pay' ? Object.keys(original.shares)[0] : people.find((p) => p.id !== me)?.id ?? null)); // 還款：給誰
  // 好幾個人一起付：填其他人付多少，剩下的算 payer 付
  const [multi, setMulti] = useState(!!original?.payers);
  const [pays, setPays] = useState(() => Object.fromEntries(Object.entries(original?.payers ?? {}).filter(([id]) => id !== original.payer).map(([k, v]) => [k, String(v)])));
  const [who, setWho] = useState(() => new Set(original && original.kind !== 'pay' ? Object.keys(original.shares) : people.map((p) => p.id)));
  const [fixed, setFixed] = useState(() => (original ? Object.fromEntries(Object.entries(original.shares).map(([k, v]) => [k, String(v)])) : {}));
  const [custom, setCustom] = useState(() => { // 每個人不一樣多才展開；差一兩塊是平分的零頭
    if (!original || original.kind === 'pay') return false;
    const v = Object.values(original.shares).map(Number); const even = splitShares(Number(original.amount), v.map(() => null));
    return [...v].sort((a, z) => a - z).join() !== even.map(round2).sort((a, z) => a - z).join();
  });
  const [note, setNote] = useState(original?.note ?? '');
  const [rateNote, setRateNote] = useState('');
  const touchedRate = useRef(!!original || !!draft?.rate);
  const touchedCat = useRef(!!original || !!draft);
  const idRef = useRef(original?.id ?? uuid()); // 存到一半失敗再按一次，還是同一筆
  // 登入的人：我的部分自動算進自己的帳，只要選用什麼付
  const [acc, setAcc] = useState(() => draft?.acc ?? ledger?.accountOf(original) ?? null);
  const [into, setInto] = useState(() => (original?.kind === 'pay' ? ledger?.accountOf(original) : null) ?? ledger?.receiveAcc() ?? null);
  const [catId, setCatId] = useState(() => draft?.catId ?? ledger?.categoryOf(original ?? { cat: draft?.cat ?? 'food' }) ?? null);
  const pickedCat = useRef(!!draft?.catId || (!!original && !!ledger?.has(original.id)));
  const applyCat = (k) => { setCat(k); if (ledger && !pickedCat.current) setCatId(ledger.categoryOf({ cat: k })); };
  const chooseCat = (k) => { touchedCat.current = true; applyCat(k); setCatOpen(false); };
  const typeTitle = (v) => { setTitle(v); const k = touchedCat.current ? null : catOfTitle(v); if (k && k !== cat) applyCat(k); };

  // 換幣別或日期：自動抓匯率（換成群組幣別）；自己改過就不動
  useEffect(() => {
    if (touchedRate.current) return;
    if (currency === book.currency) { setRate('1'); setRateNote(''); return; }
    let alive = true;
    (async () => {
      const r = async (c) => (c === 'TWD' ? 1 : Number(await api.rate(c, date)) || null);
      const [a, z] = await Promise.all([r(currency), r(book.currency)]);
      if (!alive) return;
      if (a && z) { setRate(String(Math.round((a / z) * 1e6) / 1e6)); setRateNote('臺灣銀行匯率，可修改'); } else setRateNote('無法取得匯率，請手動輸入');
    })().catch(() => alive && setRateNote('無法取得匯率，請手動輸入'));
    return () => { alive = false; };
  }, [currency, date, book.currency, api]);

  const list = mineFirst.filter((p) => who.has(p.id));
  const total = num(amount) ?? 0;
  const shares = splitShares(total, list.map((p) => (custom ? num(fixed[p.id]) : null)));
  const shareOf = Object.fromEntries(list.map((p, i) => [p.id, round2(shares[i])]));
  const otherPays = multi ? Object.fromEntries(people.filter((p) => p.id !== payer && num(pays[p.id]) > 0).map((p) => [p.id, round2(num(pays[p.id]))])) : {};
  const restPay = round2(total - Object.values(otherPays).reduce((a, v) => a + v, 0));
  const payers = Object.keys(otherPays).length ? { ...(restPay ? { [payer]: restPay } : {}), ...otherPays } : null;
  const toggle = (id) => setWho((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const plain = (v) => fmt(v, currency, { symbol: false });

  const build = () => {
    if (isPay && payer === to) throw new Error('付款人與收款人不可相同');
    const it = isPay
      ? { ...(original?.kind === 'pay' ? original : {}), amount: total, date, currency, rate: num(rate), payer, shares: to ? { [to]: total } : {}, note: note.trim() }
      : { title: title.trim() || '花費', cat, date, currency, amount: total, rate: num(rate), payer, shares: shareOf, note: note.trim(), ...(payers ? { payers } : {}) };
    if (!isPay && restPay < 0) throw new Error('付款金額合計超過總額');
    const err = checkItem({ ...it, kind });
    if (err) throw new Error(err);
    const { id: _i, kind: _k, at: _a, rk: _r, ...clean } = it;
    return { kind, ...clean };
  };
  const iPay = isPay ? payer === me || to === me : payers ? Number(payers[me] ?? 0) > 0 : payer === me;
  const myShare = isPay ? 0 : shareOf[me] ?? 0;
  const related = !!ledger && (iPay || myShare > 0);
  const getting = isPay && to === me; const useAcc = getting ? into : acc; // 收錢和付錢各記各的帳戶
  const onlyMe = !isPay && !payers && payer === me && list.length === 1 && list[0].id === me;
  const asOwn = !!own && !original && onlyMe; // 旅行裡只有我的：不放進大家的帳
  const save = () => run(async () => {
    const it = { ...build(), id: idRef.current };
    if (related && iPay && !useAcc) throw new Error(isPay && to === me ? '請選擇入帳帳戶' : '請選擇付款帳戶');
    const { id, ...body } = it;
    const work = async () => {
      if (asOwn) { own(await ledger.saveOwn(b, it, acc, catId), date); return; }
      await b.put('item', id, body);
      if (related || (original && ledger?.has(original.id))) await ledger.sync(b, [{ id, item: it, accountId: iPay ? useAcc : null, categoryId: catId, ...draft?.plan }]);
    };
    await (ledger ? ledger.busyWith(work) : work());
    if (draft) { onDone(); return; }
    try { localStorage.setItem('mountney.split.cur', currency); } catch { /* ignore */ }
    onClose();
  });
  const del = async () => {
    if (await confirm(`刪除「${original.kind === 'pay' ? '此筆還款' : original.title}」？${people.length > 1 ? '其他成員的紀錄也會同步刪除。' : ''}`, { ok: '刪除', danger: true }) && await run(async () => {
      const work = async () => {
        await b.put('item', original.id, null, true);
        if (ledger?.has(original.id)) await ledger.sync(b, [{ id: original.id, item: null }]);
      };
      await (ledger ? ledger.busyWith(work) : work());
    })) onClose();
  };
  const addPerson = async () => {
    const n = await prompt('新增成員', { ok: '新增', placeholder: '姓名' });
    if (!n?.trim()) return;
    const id = uuid();
    if (await run(() => b.put('person', id, newPerson(people, n)))) setWho((x) => new Set([...x, id]));
  };
  // 一句話講結果：這筆記下去，誰要給誰多少
  const say = (() => {
    if (isPay || !(total > 0) || !list.length) return null;
    const money = (v) => `${fmt(v, currency)}${currency !== book.currency && num(rate) > 0 ? `（約 ${fmt(round2(v * num(rate)), book.currency)}）` : ''}`;
    if (onlyMe) return people.length > 1 && asOwn ? '個人支出，其他成員不會看到' : null;
    const others = (payers ? people : list).filter((p) => p.id !== me).map((p) => p.name); const them = others.length <= 2 ? others.join('、') : '其他人';
    const paidMe = payers ? Number(payers[me] ?? 0) : payer === me ? total : 0; const diff = round2(paidMe - myShare);
    if (diff > 0.005) return `待收 ${money(diff)} · ${them}`;
    if (diff < -0.005) return `待還 ${money(-diff)} · ${payers ? them : nameOf(payer)}`;
    return myShare > 0 ? '付款金額等於你的分攤，無需結算' : '你未參與此筆花費';
  })();
  const pickPayer = (id) => { setMulti(false); setPays({}); setPayer(id); if (isPay && id === to) setTo(people.find((p) => p.id !== id)?.id ?? null); };
  const many = people.length > 1;

  return (
    <Sheet title={draft ? `加入「${book.name}」` : original ? (isPay ? '編輯還款' : '編輯花費') : isPay ? '新增還款' : '新增花費'} onClose={onClose} onSave={save} saving={busy} full>
      <div className="form gi">
        {!original && !draft && many && <Seg label="類型" value={kind} onChange={setKind} options={[{ value: 'expense', label: '花費' }, { value: 'pay', label: '還款' }]} />}
        {!isPay && (
          <div className="gi-what">
            <button type="button" className="gi-cat" aria-label="選擇圖示" aria-expanded={catOpen} onClick={() => setCatOpen(!catOpen)}><Tile name={cat} tone={`c-${cat}`} size={52} /></button>
            <input className="input grow" maxLength={60} value={title} placeholder="項目，例如：晚餐" aria-label="項目名稱" onChange={(e) => typeTitle(e.target.value)} />
          </div>
        )}
        {!isPay && catOpen && <div className="gi-cats">{CATS.map(([k, l]) => <button key={k} type="button" aria-pressed={cat === k} onClick={() => chooseCat(k)}><Tile name={k} tone={`c-${k}`} size={42} /><span>{l}</span></button>)}</div>}
        <div className="row-flex it-amt" style={{ gap: 8 }}>
          <select className="input" style={{ width: 100 }} value={currency} disabled={!!draft} onChange={(e) => { touchedRate.current = false; setCurrency(e.target.value); }} aria-label="幣別">
            {[...new Set([book.currency, currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className="input num grow" inputMode="decimal" value={amount} placeholder="金額" aria-label="金額" readOnly={!!draft} onChange={(e) => setAmount(e.target.value)} />
        </div>
        {currency !== book.currency && !draft && (
          <label className="gi-rate"><span>1 {currency} =</span><input className="input num" inputMode="decimal" aria-label="匯率" value={rate} onChange={(e) => { touchedRate.current = true; setRate(e.target.value); }} /><span>{book.currency}</span><small className="muted">{rateNote}</small></label>
        )}

        {many && !draft && (
          <Part label="付款人" action={!isPay && people.length > 1 && <button type="button" className="link small" onClick={() => { setMulti(!multi); setPays({}); if (!multi) setPayer(me); }}>{multi ? '一個人付' : '多人付款'}</button>}>
            <AvatarPick people={mineFirst} label="付款人" nameOf={nameOf} on={(id) => (multi ? id === payer || num(pays[id]) > 0 : payer === id)} onPick={pickPayer} />
            {multi && !isPay && (
              <div className="gi-lines">
                {mineFirst.map((p) => (
                  <label key={p.id}><span className="grow">{nameOf(p.id)}</span>
                    {p.id === payer ? <span className={`num ${restPay < 0 ? 'expense' : ''}`}>{fmt(restPay, currency)}</span>
                      : <input className="input num" inputMode="decimal" aria-label={`${nameOf(p.id)}付款金額`} value={pays[p.id] ?? ''} placeholder="0" onChange={(e) => setPays({ ...pays, [p.id]: e.target.value })} />}
                  </label>
                ))}
              </div>
            )}
          </Part>
        )}
        {isPay && <Part label="收款人"><AvatarPick people={mineFirst} hide={payer} label="收款人" nameOf={nameOf} on={(id) => to === id} onPick={setTo} /></Part>}
        {ledger && iPay && !draft && <Part label={getting ? '我的入帳帳戶' : '我的付款帳戶'}><PayWith ledger={ledger} value={useAcc} currency={currency} receive={getting} onChange={getting ? setInto : setAcc} /></Part>}

        {!isPay && (
          <Part label="分攤成員" action={list.length > 1 && <button type="button" className="link small" onClick={() => { setCustom(!custom); setFixed({}); }}>{custom ? '平均分攤' : '自訂金額'}</button>}>
            <AvatarPick people={mineFirst} multi label="分攤成員" nameOf={nameOf} on={(id) => who.has(id)} onPick={toggle} under={total > 0 && !custom ? (id) => (shareOf[id] != null ? plain(shareOf[id]) : '') : null}>
              <button type="button" className="ava-btn add" onClick={addPerson} disabled={busy}><span className="ava-wrap"><span className="ava plus" style={{ width: 48, height: 48 }}><Icon name="plus" /></span></span><span className="nm">新增</span></button>
            </AvatarPick>
            {custom && list.length > 1 && (
              <div className="gi-lines">
                {list.map((p) => (
                  <label key={p.id}><span className="grow">{nameOf(p.id)}</span><input className="input num" inputMode="decimal" aria-label={`${nameOf(p.id)}的分攤`} value={fixed[p.id] ?? ''} placeholder={plain(shareOf[p.id] ?? 0)} onChange={(e) => setFixed({ ...fixed, [p.id]: e.target.value })} /></label>
                ))}
                <small className="muted">未填寫者平分剩餘金額</small>
              </div>
            )}
          </Part>
        )}
        {say && <div className="notice it-say">{say}</div>}

        <div className="formlist">
          <div className="frow"><label htmlFor="gi-date">日期</label><div className="ctrl"><input id="gi-date" type="date" value={date} disabled={!!draft} onChange={(e) => e.target.value && setDate(e.target.value)} /></div></div>
          {ledger && myShare > 0 && <div className="frow"><span className="lbl">我的分類</span><div className="ctrl"><CategoryButton kind="expense" value={catId} onChange={(id) => { pickedCat.current = true; setCatId(id); }} /></div></div>}
          <div className="frow"><label htmlFor="gi-note">備註</label><div className="ctrl"><input id="gi-note" maxLength={200} value={note} placeholder="選填" onChange={(e) => setNote(e.target.value)} /></div></div>
        </div>
        <button type="button" className="btn primary block" disabled={busy} onClick={save}>{original ? '儲存變更' : draft ? '加入' : '新增'}</button>
        {original && <button type="button" className="btn danger block" onClick={del}>刪除</button>}
        {from}
      </div>
    </Sheet>
  );
}

/** 記一筆畫面裡的「加入群組」：在原地打開，不用跑去那頁再回來。books 超過一個先選 */
export function AddToBook({ books, draft, onClose, onDone }) {
  const [token, setToken] = useState(books.length === 1 ? books[0].token : null);
  if (token) return <AddItem key={token} token={token} draft={draft} onClose={books.length > 1 ? () => setToken(null) : onClose} onDone={onDone} />;
  return (
    <Sheet title="加入群組" onClose={onClose}>
      <div className="list">{books.map((x) => <Item key={x.token} left={<Tile name={typeOf(x.type).icon} />} title={x.name || '群組'} onClick={() => setToken(x.token)} />)}</div>
    </Sheet>
  );
}
function AddItem({ token, draft, onClose, onDone }) {
  const { backend } = useLedger();
  const { toast } = useUI();
  const b = useBook(backend.split, token);
  const ledger = useSplitLedger(token);
  const me = ledger.meId; const meP = b.status === 'ok' && b.people.find((p) => p.id === me);
  if (!meP) {
    return (
      <Sheet title="加入群組" onClose={onClose}>
        <p className="center muted">{b.status === 'loading' ? '載入中…' : b.status === 'ok' ? '請先開啟這個群組，選擇你的名字' : b.status === 'missing' ? '找不到此群組' : '無法載入，請確認網路連線'}</p>
      </Sheet>
    );
  }
  // 卡片實際扣的台幣固定不變：台幣的群組把差額算在匯率，外幣的群組另外帶
  const { twd, feePct = 0, plan, ...rest } = draft; const net = twd ? twd / (1 + feePct / 100) : null; const cur = b.book.currency;
  const d = { ...rest, plan: { ...plan } };
  if (net && cur === 'TWD') d.rate = Math.round((net / rest.amount) * 1e6) / 1e6;
  else if (cur !== 'TWD' && cur === rest.currency) d.plan.toTwd = net ? net / rest.amount : undefined;
  return <ItemSheet b={b} me={me} ledger={ledger} api={backend.split} draft={d} nameOf={(id) => (id === me ? '我' : b.people.find((p) => p.id === id)?.name ?? '')}
    onClose={onClose} onDone={() => { toast(`已加入「${b.book.name}」`); onDone(); }} />;
}

/** 在明細點到群組的其中一筆：直接打開那一筆，不用跑去群組再找一次。讀不到（離線、已經離開）就用 fallback */
export function BookItem({ token, id, to, fallback, onClose }) {
  const { backend } = useLedger();
  const b = useBook(backend.split, token);
  const ledger = useSplitLedger(token); const me = ledger.meId;
  if (b.status === 'loading') return <Sheet title="編輯花費" onClose={onClose} full><div className="gp-wait" aria-label="載入中"><i /><i /></div></Sheet>;
  const it = b.status === 'ok' && b.people.some((p) => p.id === me) && b.items.find((x) => x.id === id);
  if (!it) return fallback;
  return <ItemSheet b={b} me={me} ledger={ledger} api={backend.split} original={it} nameOf={(x) => (x === me ? '我' : b.people.find((p) => p.id === x)?.name ?? '（已移除）')} onClose={onClose}
    from={<button type="button" className="link small" style={{ justifySelf: 'center' }} onClick={() => { onClose(); go(...to); }}>前往群組「{b.book.name}」</button>} />;
}
