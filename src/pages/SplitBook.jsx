// 共用分帳本畫面（登入的人和拿連結進來的訪客共用）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Empty, Field, Group, Icon, Page, Section, Sheet, Tile, UIProvider, useAction, useUI } from '../ui/kit.jsx';
import { CategoryButton } from '../ui/pickers.jsx';
import { AutoSync, PayWith } from '../ui/useSplitLedger.jsx';
import { bookKeys, bookNets, bookSettles, checkItem, inBook, involves, linkOf, openBook, openRow, payerText, paysOf, sealBook, sealRow } from '../lib/splitbook.js';
import { splitShares } from '../lib/ledger.js';
import { fmt, round2 } from '../lib/money.js';
import { dayLabel, todayStr } from '../lib/dates.js';

export const CURRENCIES = ['TWD', 'JPY', 'KRW', 'USD', 'EUR', 'THB', 'HKD', 'CNY', 'SGD', 'GBP', 'AUD', 'VND', 'MYR', 'PHP'];
const CATS = [['food', '吃'], ['coffee', '喝'], ['bag', '買'], ['shirt', '衣服'], ['home', '住'], ['bus', '交通'], ['plane', '機票'], ['film', '玩'], ['receipt', '其他']];
const uuid = () => crypto.randomUUID();
const num = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null; };
const md = (d) => d.slice(5).replace('-', '/');

/** 讀寫一本分帳本：先全部拿，之後每 15 秒拿有變動的 */
export function useBook(api, token) {
  const [st, setSt] = useState({ status: 'loading' });
  const ref = useRef({ keys: null, since: null, rows: new Map() });
  const publish = useCallback((book) => {
    const rows = [...ref.current.rows.values()];
    setSt((s) => ({
      status: 'ok', book: book ?? s.book,
      people: rows.filter((r) => r.rk === 'person' && !r.deleted).sort((a, b) => a.at.localeCompare(b.at)),
      items: rows.filter((r) => r.rk === 'item' && !r.deleted).sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at)),
    }));
  }, []);
  const pull = useCallback(async (full) => {
    const c = ref.current;
    if (!c.keys) c.keys = await bookKeys(token);
    const { lookup, key } = c.keys;
    const r = await api.get(lookup, full ? null : c.since);
    if (!r) { setSt({ status: 'missing' }); return; }
    const book = await openBook(key, lookup, r.enc);
    for (const row of r.rows) {
      if (row.deleted) { c.rows.set(row.id, { id: row.id, rk: row.kind, deleted: true, at: row.updated_at }); continue; }
      try {
        const v = await openRow(key, lookup, row.id, row.kind, row.enc);
        const prev = c.rows.get(row.id);
        c.rows.set(row.id, { ...v, id: row.id, rk: row.kind, at: prev?.at ?? row.updated_at });
      } catch { /* 解不開的列略過 */ }
    }
    c.since = new Date(Date.parse(r.now) - 10000).toISOString();
    publish(book);
    return [...c.rows.values()].filter((x) => x.rk === 'person' && !x.deleted).length;
  }, [api, token, publish]);

  useEffect(() => {
    let alive = true;
    pull(true).catch((e) => alive && setSt({ status: 'error', error: e }));
    const tick = () => { if (document.visibilityState === 'visible') pull(false).catch(() => {}); };
    const t = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [pull]);

  const put = useCallback(async (kind, id, obj, deleted = false) => {
    const { lookup, key } = ref.current.keys;
    const enc = await sealRow(key, lookup, id, kind, deleted ? {} : obj);
    const at = await api.put(lookup, id, kind, enc, deleted);
    const prev = ref.current.rows.get(id);
    ref.current.rows.set(id, deleted ? { id, rk: kind, deleted: true, at } : { ...obj, id, rk: kind, at: prev?.at ?? at });
    publish();
  }, [api, publish]);
  /** 只剩我一個人的分帳本：雲端上的內容也清掉 */
  const wipe = useCallback(async () => {
    for (const r of [...ref.current.rows.values()].filter((x) => !x.deleted)) await put(r.rk, r.id, null, true);
  }, [put]);
  const rename = useCallback(async (book) => {
    const { lookup, key } = ref.current.keys;
    await api.rename(lookup, await sealBook(key, lookup, book));
    publish(book);
  }, [api, publish]);
  return { ...st, put, wipe, rename, reload: () => pull(true) };
}

/** 邀請：手機跳分享，不行就複製連結 */
export async function shareBook(token, name, toast) {
  const url = linkOf(token);
  try {
    if (navigator.share) { await navigator.share({ title: name, text: `一起記「${name}」的分帳`, url }); return; }
  } catch { return; }
  try { await navigator.clipboard.writeText(url); toast('已複製邀請連結'); } catch { toast(url); }
}

/** 建一本新的（要登入）：回傳邀請碼 */
export async function createBook(api, { name, currency, me }) {
  const { newToken } = await import('../lib/splitbook.js');
  const token = newToken();
  const { lookup, key } = await bookKeys(token);
  await api.create(lookup, await sealBook(key, lookup, { name, currency }));
  const pid = uuid();
  await api.put(lookup, pid, 'person', await sealRow(key, lookup, pid, 'person', { name: me }));
  return { token, me: pid };
}

/** 刪除分帳本：只有我就整本刪；還有別人就只從我這邊拿掉 */
async function askDelete(b, name, confirm, run, onDelete) {
  const n = b.status === 'ok' ? await b.reload().catch(() => 2) : 0; // 剛好有人加入也算進去；讀不到就當作還有別人
  const others = n > 1;
  const yes = await confirm(others ? `刪除「${name}」？你這邊會拿掉，其他人還是能繼續用。已經記進你帳裡的不會動。` : `刪除「${name}」？已經記進你帳裡的不會動。`, { ok: '刪除', danger: true });
  if (yes) await run(() => onDelete(b.status === 'ok' && !others ? b.wipe : null), '已刪除');
}

/**
 * 分帳本頁。me / setMe：我是哪個成員（登入的人存在設定，訪客存在這台手機）。
 * ledger：登入才有（見 ui/useSplitLedger.jsx），可以把跟我有關的記進自己帳本。
 */
export function SplitBookView({ api, token, me, setMe, onBack, onLoaded, onDelete, listName, ledger, footer }) {
  const b = useBook(api, token);
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [sheet, setSheet] = useState(null);
  const del = onDelete && (() => askDelete(b, b.book?.name || listName || '分帳本', confirm, run, onDelete));
  const delLink = del && <button className="link" disabled={busy} onClick={del}>刪除</button>;
  useEffect(() => { if (b.status === 'ok') onLoaded?.(b.book); }, [b.status, b.book]); // eslint-disable-line react-hooks/exhaustive-deps

  if (b.status === 'loading') return <Page title="分帳本" onBack={onBack}><p className="center muted">載入中…</p></Page>;
  if (b.status === 'missing') return <Page title="分帳本" onBack={onBack} right={delLink}><Empty>找不到這本分帳本，連結可能貼錯了。</Empty></Page>;
  if (b.status === 'error') return <Page title="分帳本" onBack={onBack}><Empty>讀不到分帳本，確認網路後再試一次。<div style={{ marginTop: 12 }}><button className="btn" onClick={b.reload}>重試</button></div></Empty></Page>;
  const known = b.people.some((p) => p.id === me);
  return (
    <Page title={b.book.name} onBack={onBack} right={known ? <button className="link" onClick={() => setSheet({ type: 'book' })}>設定</button> : delLink}>
      <BookBody b={b} token={token} me={me} setMe={setMe} ledger={ledger} footer={footer} api={api} sheet={sheet} setSheet={setSheet} onDelete={del} />
    </Page>
  );
}

/** 分帳本的內容（分帳本頁、旅行頁共用）。sheet 由外面管，外面的按鈕也能打開「記一筆」 */
export function BookBody({ b, api, token, me, setMe, ledger, footer, sheet, setSheet, own, onDelete, sheetsOnly = false }) {
  const { toast } = useUI();
  const { book, people, items } = b;
  const cur = book.currency;
  const meP = people.find((p) => p.id === me);
  if (!meP) return <WhoAmI people={people} onPick={setMe} onNew={async (name) => { const id = uuid(); await b.put('person', id, { name }); setMe(id); }} />;

  const nets = bookNets(people, items);
  const mine = nets[me] ?? 0;
  const nameOf = (id) => (id === me ? '我' : people.find((p) => p.id === id)?.name ?? '（已移除）');
  const invite = () => shareBook(token, book.name, toast);
  const byDate = [];
  for (const it of items) {
    const last = byDate[byDate.length - 1];
    if (last?.date === it.date) last.list.push(it); else byDate.push({ date: it.date, list: [it] });
  }

  return (
    <>
      {ledger && <AutoSync b={b} ledger={ledger} />}
      {!sheetsOnly && <>
      <div className="card hero">
        <div>
          <div className="label">{meP.name}</div>
          <div className={`big num ${mine > 0.005 ? 'income' : mine < -0.005 ? 'expense' : 'muted'}`}>
            {mine > 0.005 ? `別人要給你 ${fmt(mine, cur)}` : mine < -0.005 ? `你要給別人 ${fmt(-mine, cur)}` : '已結清'}
          </div>
          <div className="small muted">{people.length} 人 · {items.filter((i) => i.kind === 'expense').length} 筆</div>
        </div>
      </div>
      <div className="sb-actions">
        <button type="button" onClick={invite}><Tile name="gift" size={44} /><span>邀請</span></button>
        <button type="button" onClick={() => setSheet({ type: 'settle' })}><Tile name="coins" size={44} /><span>結算</span></button>
        <button type="button" onClick={() => setSheet({ type: 'members' })}><Tile name="people" size={44} /><span>成員</span></button>
      </div>
      <button className="btn primary block" onClick={() => setSheet({ type: 'item' })}>＋ 記一筆</button>
      {ledger?.Notice(b)}

      {byDate.length ? byDate.map((g) => (
        <Section key={g.date} title={g.date.replaceAll('-', '/')}>
          <div className="list">
            {g.list.map((it) => {
              const share = Number(it.shares?.[me] ?? 0);
              return (
                <button key={it.id} type="button" className="item" onClick={() => setSheet({ type: 'item', it })}>
                  <Tile name={it.kind === 'pay' ? 'coins' : (it.cat || 'receipt')} round size={38} />
                  <div className="main">
                    <div className="title">{it.kind === 'pay' ? `${nameOf(it.payer)} 給 ${nameOf(Object.keys(it.shares)[0])}` : it.title}</div>
                    <div className="sub">{it.kind === 'pay' ? '還款' : `${payerText(it, nameOf)} 付 ${fmt(it.amount, it.currency)}`}</div>
                  </div>
                  <div className="value">
                    {it.kind === 'pay' ? <b className="num">{fmt(it.amount, it.currency)}</b>
                      : share > 0 ? <b className="num expense">{fmt(share, it.currency)}</b>
                        : <span className="small muted">沒分到你</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </Section>
      )) : <Empty pose="hamster_front" title="還沒有花費">按「邀請」把連結傳給大家，不用註冊也能記</Empty>}
      {footer}
      </>}

      {sheet?.type === 'item' && <ItemSheet b={b} me={me} original={sheet.it} ledger={ledger} nameOf={nameOf} api={api} own={own} onClose={() => setSheet(null)} />}
      {sheet?.type === 'settle' && <SettleSheet b={b} nets={nets} me={me} nameOf={nameOf} ledger={ledger} onClose={() => setSheet(null)} />}
      {sheet?.type === 'members' && <MembersSheet b={b} me={me} onClose={() => setSheet(null)} />}
      {sheet?.type === 'book' && <BookSheet b={b} onDelete={onDelete} onClose={() => setSheet(null)} onSwitch={() => { setSheet(null); setMe(null); }} />}
    </>
  );
}

function WhoAmI({ people, onPick, onNew }) {
  const [name, setName] = useState('');
  const [run, busy] = useAction();
  return (
    <>
      <div className="card small">你是哪一位？選了之後這台手機會記住。</div>
      <div className="list">
        {people.map((p) => (
          <button key={p.id} type="button" className="item" onClick={() => onPick(p.id)}>
            <Tile name="people" round size={36} /><div className="main"><div className="title">{p.name}</div></div>
          </button>
        ))}
      </div>
      <Section title="名單裡沒有你">
        <div className="row-flex" style={{ gap: 8 }}>
          <input className="input grow" maxLength={20} value={name} placeholder="你的名字" onChange={(e) => setName(e.target.value)} />
          <button className="btn primary" disabled={busy || !name.trim()} onClick={() => run(() => onNew(name.trim()))}>加入</button>
        </div>
      </Section>
    </>
  );
}

function ItemSheet({ b, me, original, ledger, nameOf, api, own, onClose }) {
  const { confirm, prompt } = useUI();
  const [run, busy] = useAction();
  const { book } = b;
  const people = useMemo(() => [...b.people].sort((x, y) => Number(y.id === me) - Number(x.id === me)), [b.people, me]); // 我排第一個
  const isPay = original?.kind === 'pay';
  const [title, setTitle] = useState(original?.title ?? '');
  const [cat, setCat] = useState(original?.cat ?? 'food');
  const [date, setDate] = useState(original?.date ?? todayStr());
  const [currency, setCurrency] = useState(original?.currency ?? (localStorage.getItem('mountney.split.cur') || book.currency));
  const [amount, setAmount] = useState(original ? String(original.amount) : '');
  const [rate, setRate] = useState(original ? String(original.rate) : '1');
  const [payer, setPayer] = useState(original?.payer ?? me);
  // 好幾個人一起付：填其他人付多少，剩下的算 payer 付
  const [multi, setMulti] = useState(!!original?.payers);
  const [pays, setPays] = useState(() => Object.fromEntries(Object.entries(original?.payers ?? {}).filter(([id]) => id !== original.payer).map(([k, v]) => [k, String(v)])));
  const [who, setWho] = useState(() => new Set(original ? Object.keys(original.shares) : people.map((p) => p.id)));
  const [fixed, setFixed] = useState(() => (original ? Object.fromEntries(Object.entries(original.shares).map(([k, v]) => [k, String(v)])) : {}));
  const [custom, setCustom] = useState(!!original && !isPay && new Set(Object.values(original.shares).map(String)).size > 1);
  const [note, setNote] = useState(original?.note ?? '');
  const [rateNote, setRateNote] = useState('');
  const touchedRate = useRef(!!original);
  const idRef = useRef(original?.id ?? uuid()); // 存到一半失敗再按一次，還是同一筆
  // 登入的人：我的部分自動算進自己的帳，只要選用什麼付
  const [more, setMore] = useState(!!original?.note);
  const [acc, setAcc] = useState(() => ledger?.accountOf(original) ?? null);
  const [catId, setCatId] = useState(() => ledger?.categoryOf(original ?? { cat: 'food' }) ?? null);
  const pickedCat = useRef(!!original && !!ledger?.has(original.id));
  const chooseCat = (k) => { setCat(k); if (ledger && !pickedCat.current) setCatId(ledger.categoryOf({ cat: k })); };

  // 換幣別或日期：自動抓匯率（換成帳本幣別）；自己改過就不動
  useEffect(() => {
    if (touchedRate.current) return;
    if (currency === book.currency) { setRate('1'); setRateNote(''); return; }
    let alive = true;
    (async () => {
      const r = async (c) => (c === 'TWD' ? 1 : Number(await api.rate(c, date)) || null);
      const [a, z] = await Promise.all([r(currency), r(book.currency)]);
      if (!alive) return;
      if (a && z) { setRate(String(Math.round((a / z) * 1e6) / 1e6)); setRateNote('自動帶入台銀匯率，可以改'); } else setRateNote('抓不到匯率，請自己填');
    })().catch(() => alive && setRateNote('抓不到匯率，請自己填'));
    return () => { alive = false; };
  }, [currency, date, book.currency, api]);

  const list = people.filter((p) => who.has(p.id));
  const total = num(amount) ?? 0;
  const shares = splitShares(total, list.map((p) => (custom ? num(fixed[p.id]) : null)));
  const shareOf = Object.fromEntries(list.map((p, i) => [p.id, round2(shares[i])]));
  const otherPays = multi ? Object.fromEntries(people.filter((p) => p.id !== payer && num(pays[p.id]) > 0).map((p) => [p.id, round2(num(pays[p.id]))])) : {};
  const restPay = round2(total - Object.values(otherPays).reduce((a, v) => a + v, 0));
  const payers = Object.keys(otherPays).length ? { ...(restPay ? { [payer]: restPay } : {}), ...otherPays } : null;
  const toggle = (id) => setWho((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const build = () => {
    const it = isPay
      ? { ...original, amount: total, date, currency, rate: num(rate), note: note.trim() }
      : { kind: 'expense', title: title.trim() || '花費', cat, date, currency, amount: total, rate: num(rate), payer, shares: shareOf, note: note.trim(), ...(payers ? { payers } : {}) };
    if (restPay < 0) throw new Error('大家付的加起來超過總額了');
    if (isPay) it.shares = { [Object.keys(original.shares)[0]]: total };
    const err = checkItem(it);
    if (err) throw new Error(err);
    const { id: _i, kind: _k, at: _a, rk: _r, ...clean } = it;
    return { kind: isPay ? 'pay' : 'expense', ...clean };
  };
  const receiver = isPay ? Object.keys(original.shares)[0] : null;
  const iPay = isPay ? original.payer === me || receiver === me : payers ? Number(payers[me] ?? 0) > 0 : payer === me;
  const myShare = isPay ? 0 : shareOf[me] ?? 0;
  const related = !!ledger && (iPay || myShare > 0);
  const onlyMe = !isPay && !payers && payer === me && list.length === 1 && list[0].id === me;
  const asOwn = !!own && !original && onlyMe; // 旅行裡只有我的：不放進大家的分帳本
  const save = () => run(async () => {
    const it = { ...build(), id: idRef.current };
    if (related && iPay && !acc) throw new Error(isPay ? '請選帳戶' : '請選用什麼付');
    const { id, ...body } = it;
    const work = async () => {
      if (asOwn) { own(await ledger.saveOwn(b, it, acc, catId), date); return; }
      await b.put('item', id, body);
      if (related || (original && ledger?.has(original.id))) await ledger.sync(b, [{ id, item: it, accountId: iPay ? acc : null, categoryId: catId }]);
    };
    await (ledger ? ledger.busyWith(work) : work());
    try { localStorage.setItem('mountney.split.cur', currency); } catch { /* ignore */ }
    onClose();
  });
  const del = async () => {
    if (await confirm(`刪除「${isPay ? '這筆還款' : original.title}」？${people.length > 1 ? '其他人那邊也會刪掉。' : ''}`, { ok: '刪除', danger: true }) && await run(async () => {
      const work = async () => {
        await b.put('item', original.id, null, true);
        if (ledger?.has(original.id)) await ledger.sync(b, [{ id: original.id, item: null }]);
      };
      await (ledger ? ledger.busyWith(work) : work());
    })) onClose();
  };
  const addPerson = async () => {
    const n = await prompt('一起分的人叫什麼？', { ok: '加入', placeholder: '名字' });
    if (!n?.trim()) return;
    const id = uuid();
    if (await run(() => b.put('person', id, { name: n.trim().slice(0, 20) }))) setWho((x) => new Set([...x, id]));
  };
  // 一句話講結果：這筆記下去，誰要給誰多少
  const say = (() => {
    if (isPay || !(total > 0) || !list.length) return null;
    const money = (v) => `${fmt(v, currency)}${currency !== book.currency && num(rate) > 0 ? `（約 ${fmt(round2(v * num(rate)), book.currency)}）` : ''}`;
    if (onlyMe) return people.length > 1 && asOwn ? '只有你的，其他人看不到這筆' : null;
    const others = (payers ? people : list).filter((p) => p.id !== me).map((p) => p.name); const them = others.length <= 2 ? others.join('、') : '其他人';
    const paidMe = payers ? Number(payers[me] ?? 0) : payer === me ? total : 0; const diff = round2(paidMe - myShare);
    if (diff > 0.005) return `${them} ${others.length > 1 ? '一共' : ''}要給你 ${money(diff)}`;
    if (diff < -0.005) return `你要給 ${payers ? them : nameOf(payer)} ${money(-diff)}`;
    return myShare > 0 ? '這筆你付的剛好是你的部分' : '這筆跟你沒關係';
  })();

  return (
    <Sheet title={isPay ? '還款' : original ? '修改' : '記一筆'} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        {isPay && <div className="card center"><b>{nameOf(original.payer)} 給 {nameOf(Object.keys(original.shares)[0])}</b></div>}
        <div className="row-flex it-amt" style={{ gap: 8 }}>
          <select className="input" style={{ width: 100 }} value={currency} onChange={(e) => { touchedRate.current = false; setCurrency(e.target.value); }} aria-label="幣別">
            {[...new Set([book.currency, ...CURRENCIES])].map((c) => <option key={c}>{c}</option>)}
          </select>
          <input className="input num grow" inputMode="decimal" value={amount} placeholder="金額" onChange={(e) => setAmount(e.target.value)} />
        </div>
        {!isPay && (
          <>
            <input className="input" maxLength={60} value={title} placeholder="買了什麼" aria-label="買了什麼" onChange={(e) => setTitle(e.target.value)} />
            <div className="sb-cats">{CATS.map(([k, l]) => <button key={k} type="button" aria-pressed={cat === k} onClick={() => chooseCat(k)}><Tile name={k} size={40} /><span>{l}</span></button>)}</div>
            {people.length > 1 && (
              <Group label="誰付的">
                <div className="chips wrap">
                  {people.map((p) => <button key={p.id} type="button" className="chip" aria-pressed={!multi && payer === p.id} onClick={() => { setMulti(false); setPays({}); setPayer(p.id); }}>{nameOf(p.id)}</button>)}
                  <button type="button" className="chip" aria-pressed={multi} onClick={() => { setMulti(true); setPayer(me); }}>一起付</button>
                </div>
              </Group>
            )}
            {multi && (
              <div className="list">
                {people.map((p) => (
                  <div key={p.id} className="item">
                    <span className="grow">{nameOf(p.id)}付了</span>
                    {p.id === payer ? <span className={`num ${restPay < 0 ? 'expense' : ''}`}>{fmt(restPay, currency)}</span>
                      : <input className="input num" style={{ width: 110 }} inputMode="decimal" aria-label={`${p.name}付了多少`} value={pays[p.id] ?? ''} placeholder="0" onChange={(e) => setPays({ ...pays, [p.id]: e.target.value })} />}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {ledger && iPay && <Group label={isPay ? (receiver === me ? '收到哪裡' : '用什麼付') : '我用什麼付'}><PayWith ledger={ledger} value={acc} currency={currency} onChange={setAcc} /></Group>}
        {!isPay && (
          <Group label="分給誰">
            <div className="chips wrap">
              {people.map((p) => <button key={p.id} type="button" className="chip" aria-pressed={who.has(p.id)} onClick={() => toggle(p.id)}>{nameOf(p.id)}</button>)}
              <button type="button" className="chip add" onClick={addPerson} disabled={busy}>＋ 加人</button>
            </div>
            {list.length > 1 && (custom ? (
              <div className="list" style={{ marginTop: 8 }}>
                {list.map((p) => (
                  <div key={p.id} className="item"><span className="grow">{nameOf(p.id)}</span>
                    <input className="input num" style={{ width: 110 }} inputMode="decimal" aria-label={`${nameOf(p.id)}的部分`} value={fixed[p.id] ?? ''} placeholder={fmt(shareOf[p.id] ?? 0, currency, { symbol: false })} onChange={(e) => setFixed({ ...fixed, [p.id]: e.target.value })} /></div>
                ))}
              </div>
            ) : null)}
{list.length > 1 && <div className="row-flex small muted" style={{ marginTop: 6 }}><span>{custom ? '沒填的人平分剩下的' : total > 0 ? `平分，每人 ${fmt(total / list.length, currency)}` : '平分'}</span><button type="button" className="link small" onClick={() => { setCustom(!custom); setFixed({}); }}>{custom ? '改回平分' : '每人不一樣'}</button></div>}
          </Group>
        )}
        {say && <div className="notice it-say">{say}</div>}
        <button type="button" className="adv-toggle" aria-expanded={more} onClick={() => setMore(!more)}><span>{date === todayStr() ? '日期、備註' : `${dayLabel(date)}、備註`}{currency !== book.currency ? '、匯率' : ''}</span><Icon name="chev" className={`chev ${more ? 'up' : 'down'}`} /></button>
        {more && (
          <>
            <Field label="日期"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
            {currency !== book.currency && (
              <Field label={`匯率：1 ${currency} = ? ${book.currency}`} hint={rateNote}>
                <input className="input num" inputMode="decimal" value={rate} onChange={(e) => { touchedRate.current = true; setRate(e.target.value); }} />
              </Field>
            )}
            {ledger && myShare > 0 && <div className="formlist"><div className="frow"><span className="lbl">我的分類</span><div className="ctrl"><CategoryButton kind="expense" value={catId} onChange={(id) => { pickedCat.current = true; setCatId(id); }} /></div></div></div>}
            <Field label="備註"><input className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          </>
        )}
        {original && <button type="button" className="btn danger block" onClick={del}>刪除</button>}
      </div>
    </Sheet>
  );
}

function SettleSheet({ b, nets, me, nameOf, ledger, onClose }) {
  const [run, busy] = useAction();
  const { book, people, items } = b;
  const sugg = bookSettles(people, items);
  const mineIn = !!ledger && sugg.some((s) => s.from === me || s.to === me);
  const [acc, setAcc] = useState(() => ledger?.accountOf(null) ?? null);
  const pay = (s) => run(async () => {
    const id = uuid();
    const it = { kind: 'pay', date: todayStr(), currency: book.currency, rate: 1, amount: s.amount, payer: s.from, shares: { [s.to]: s.amount }, note: '' };
    const work = async () => {
      await b.put('item', id, it);
      if (ledger && acc && involves(it, me)) await ledger.sync(b, [{ id, item: { ...it, id }, accountId: acc }]);
    };
    await (ledger ? ledger.busyWith(work) : work());
  }, '記好了');
  const mineFirst = [...sugg].sort((x, y) => Number(y.from === me || y.to === me) - Number(x.from === me || x.to === me));
  return (
    <Sheet title="誰要給誰" onClose={onClose}>
      <div className="form">
        {mineIn && <Group label={nets[me] < 0 ? '我用什麼付' : '收到哪裡'}><PayWith ledger={ledger} value={acc} currency={book.currency} onChange={setAcc} /></Group>}
        {sugg.length ? (
          <div className="list">
            {mineFirst.map((s, i) => (
              <div key={i} className="item">
                <div className="main"><div className="title">{nameOf(s.from)} 給 {nameOf(s.to)}</div><div className="sub num">{fmt(s.amount, book.currency)}</div></div>
                <button className="btn small primary" disabled={busy} onClick={() => pay(s)}>{s.to === me ? '收到了' : '給了'}</button>
              </div>
            ))}
          </div>
        ) : <div className="card small muted center">都結清了</div>}
      </div>
    </Sheet>
  );
}

function MembersSheet({ b, me, onClose }) {
  const [run, busy] = useAction();
  const [name, setName] = useState('');
  const used = useMemo(() => new Set(b.items.flatMap((i) => [...Object.keys(paysOf(i)), ...Object.keys(i.shares ?? {})])), [b.items]);
  const { prompt, confirm } = useUI();
  return (
    <Sheet title="成員" onClose={onClose}>
      <div className="form">
        <div className="list">
          {b.people.map((p) => (
            <div key={p.id} className="item">
              <div className="main"><div className="title">{p.name}{p.id === me ? '（你）' : ''}</div></div>
              <button className="link small" onClick={async () => {
                const n = await prompt('改名字', { value: p.name });
                if (n && n.trim()) run(() => b.put('person', p.id, { name: n.trim().slice(0, 20) }));
              }}>改名</button>
              {!used.has(p.id) && p.id !== me && (
                <button className="link small" style={{ marginLeft: 10 }} onClick={async () => {
                  if (await confirm(`移除「${p.name}」？`, { ok: '移除', danger: true })) run(() => b.put('person', p.id, null, true));
                }}>移除</button>
              )}
            </div>
          ))}
        </div>
        <Field label="先幫還沒加入的人建名字" hint="他用邀請連結打開時，選這個名字就好">
          <div className="row-flex" style={{ gap: 8 }}>
            <input className="input grow" maxLength={20} value={name} placeholder="名字" onChange={(e) => setName(e.target.value)} />
            <button className="btn" disabled={busy || !name.trim()} onClick={() => run(async () => { await b.put('person', uuid(), { name: name.trim() }); setName(''); })}>新增</button>
          </div>
        </Field>
      </div>
    </Sheet>
  );
}

function BookSheet({ b, onClose, onSwitch, onDelete }) {
  const [run, busy] = useAction();
  const [name, setName] = useState(b.book.name);
  const [currency, setCurrency] = useState(b.book.currency);
  const save = () => run(async () => { await b.rename({ name: name.trim() || b.book.name, currency }); onClose(); });
  return (
    <Sheet title="分帳本設定" onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Field label="名稱"><input className="input" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="結算幣別" hint="大家欠多少用這個幣別算；每筆花費可以用不同幣別記">
          <select className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        </Field>
        {currency !== b.book.currency && <p className="small muted" style={{ margin: 0 }}>改幣別後，已經記的外幣花費匯率不會自動重算。</p>}
        <button type="button" className="btn block" onClick={onSwitch}>我不是這個人（重新選）</button>
        {onDelete && <button type="button" className="btn danger block" onClick={onDelete}>刪除分帳本</button>}
      </div>
    </Sheet>
  );
}

export { inBook };

const GUEST_KEY = 'mountney.split.guest';
const guestMap = () => { try { return JSON.parse(localStorage.getItem(GUEST_KEY) || '{}'); } catch { return {}; } };

/** 沒登入的訪客：我是誰記在這台手機 */
export function GuestSplit({ api, token }) {
  const [me, setMeState] = useState(() => guestMap()[token] ?? null);
  const setMe = (id) => {
    const m = guestMap();
    if (id) m[token] = id; else delete m[token];
    try { localStorage.setItem(GUEST_KEY, JSON.stringify(m)); } catch { /* ignore */ }
    setMeState(id);
  };
  return (
    <UIProvider>
      <div className="app">
      <SplitBookView api={api} token={token} me={me} setMe={setMe}
        footer={(
          <div className="card small center" style={{ marginTop: 12 }}>
            你現在是訪客，不用註冊也能記。想記自己的帳？
            <div style={{ marginTop: 8 }}><button className="btn small" onClick={() => { location.hash = ''; location.reload(); }}>註冊 Mountney</button></div>
          </div>
        )} />
      </div>
    </UIProvider>
  );
}
