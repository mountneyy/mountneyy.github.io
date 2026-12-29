// 交易清單（依日期分組）。給首頁、明細頁、帳戶頁共用。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Tile, categoryIcon, useUI } from './kit.jsx';
import { fmt } from '../lib/money.js';
import { dayLabel, localDate, timeLabel, tms } from '../lib/dates.js';
import { counts, spreadMonthLabel, twdOf } from '../lib/ledger.js';

/** 分類名稱：太長時只顯示最後兩層 */
function catName(tree, id) {
  const chain = tree.chain(id);
  return chain.slice(-2).map((n) => n.name).join('-') || '（未分類）';
}

/** 原本那筆：「計入 2 月」「計入 2–7 月」；報表裡拆出來的：「12 月付款」「1/6 個月」 */
function spreadBadge(t) {
  const n = Number(t.spread_months) || 0; const o = t.spread_of ?? t; const own = localDate(o.occurred_at);
  if (n < (o.spread_from ? 1 : 2)) return null;
  if (t.spread_part) return n === 1 ? `${Number(own.slice(5, 7))} 月付款` : `${t.spread_part}/${n} 個月`;
  const a = (o.spread_from ?? own).slice(0, 7); const x = Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)) + n - 2; const b = `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`;
  if (n === 1) return `計入 ${spreadMonthLabel(a, own)}`;
  return a.slice(0, 4) === b.slice(0, 4) ? `計入 ${spreadMonthLabel(a, own).replace(' 月', '')}–${Number(b.slice(5))} 月` : `計入 ${spreadMonthLabel(a, own)}–${spreadMonthLabel(b, a)}`;
}

export function TxnRow({ t, accountId }) {
  const { data } = useLedger();
  const { openEntry } = useUI();
  const { accById, tree } = data;
  const a = accById.get(t.account_id); const to = accById.get(t.to_account_id);
  const future = tms(t.occurred_at) > Date.now();
  let title; let amount; let cur = a?.currency ?? 'TWD'; let cls = '';
  if (t.type === 'transfer') {
    title = `${a?.name ?? '?'} → ${to?.name ?? '?'}`;
    if (accountId && accountId === t.to_account_id) { amount = Number(t.to_amount); cur = to?.currency ?? 'TWD'; cls = 'income'; }
    else if (accountId) { amount = -Number(t.amount); cls = 'expense'; }
    else amount = Number(t.amount);
  } else if (t.refund_of) {
    // 退款：統計用的那份是負支出，這裡一律顯示成退回來的正數
    title = catName(tree, t.category_id);
    amount = Math.abs(Number(t.amount)); cls = 'income';
  } else {
    title = catName(tree, t.category_id);
    amount = t.type === 'expense' ? -Number(t.amount) : Number(t.amount);
    cls = t.type === 'expense' ? 'expense' : 'income';
  }
  const subParts = [timeLabel(t.occurred_at), t.type !== 'transfer' && !accountId ? a?.name : null, t.note].filter(Boolean);
  return (
    <button type="button" className="item" onClick={() => openEntry({ original: t.spread_of ?? t })}>
      {t.type === 'transfer'
        ? <Tile name="swap" tone="plain" round />
        : <Tile name={categoryIcon(tree, t.category_id)} tone={t.type === 'income' && !t.refund_of ? 'income' : ''} round />}
      <div className="main">
        <div className="title">{title}</div>
        <div className="sub">{subParts.join(' · ')}</div>
      </div>
      <div className="value">
        <span className={`num ${cls}`}>{fmt(amount, cur, { sign: cls === 'income', exact: true })}</span>
        <span className="row-flex" style={{ gap: 4 }}>
          {t.refund_of && <span className="badge">退款</span>}
          {t.is_exception && data.useExc && <span className="badge">例外</span>}
          {t.group_id && <span className="badge">分帳</span>}
          {spreadBadge(t) && <span className="badge">{spreadBadge(t)}</span>}
          {t.parent_id && <span className="badge">手續費</span>}
          {future && <span className="badge warn">未來</span>}
          {cur !== 'TWD' && t.type !== 'transfer' && <span className="small muted num">≈{fmt(twdOf(t))}</span>}
          {t.orig_currency && <span className="small muted num">{fmt(Number(t.orig_amount), t.orig_currency)}</span>}
        </span>
      </div>
    </button>
  );
}

const FIRST = 60;
const STEP = 150;
/** 很長的清單：先畫前面一段，快滑到底時再補（幾千筆一次全畫手機會卡好幾秒） */
function useMore(list) {
  const [limit, setLimit] = useState(FIRST);
  const last = useRef(list);
  // 換了篩選條件就從頭開始；只是多一筆、少一筆（剛改完一筆帳）就停在原本滑到的地方
  if (last.current !== list) {
    if (Math.abs(last.current.length - list.length) > 2 && limit !== FIRST) setLimit(FIRST);
    last.current = list;
  }
  const [el, setEl] = useState(null);
  useEffect(() => {
    if (!el) return undefined;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setLimit((n) => n + STEP); }, { rootMargin: '1500px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [el, limit]);
  return [limit, setEl];
}

export function TxnList({ txns, accountId, empty = '尚無紀錄', dayTotals = true }) {
  const { data } = useLedger();
  const days = useMemo(() => {
    const out = [];
    for (const t of txns) {
      const d = localDate(t.occurred_at);
      if (!out.length || out[out.length - 1].day !== d) out.push({ day: d, items: [] });
      out[out.length - 1].items.push(t);
    }
    return out;
  }, [txns]);
  const [limit, more] = useMore(txns);
  if (!txns.length) return <div className="list"><div className="empty">{empty}</div></div>;
  let left = limit;
  const shown = days.filter((g) => { const on = left > 0; left -= g.items.length; return on; });
  return (
    <div className="list">
      {shown.map((g) => {
        let exp = 0;
        for (const t of g.items) {
          if (!counts(t, data.accById, true)) continue;
          if (t.refund_of) exp -= Math.abs(twdOf(t)); else if (t.type === 'expense') exp += twdOf(t);
        }
        return (
          <div key={g.day} style={{ borderTop: 0 }}>
            <div className="daybar"><span>{dayLabel(g.day)}</span>{dayTotals && exp > 0 && <span className="num">支出 {fmt(exp)}</span>}</div>
            <div className="list" style={{ borderRadius: 0, boxShadow: 'none' }}>
              {g.items.map((t) => <TxnRow key={t.id} t={t} accountId={accountId} />)}
            </div>
          </div>
        );
      })}
      {shown.length < days.length && <div ref={more} style={{ height: 60 }} aria-hidden="true" />}
    </div>
  );
}
