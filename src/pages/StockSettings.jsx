// 設定 › 股票：選券商帶入手續費 → 交割帳戶 → 美股交割日與稅率 → 漲跌顏色
import { useEffect, useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Field, Group, Item, Section, Seg, Tile, useAction } from '../ui/kit.jsx';
import { AccountSelect } from '../ui/pickers.jsx';
import { BROKERS, brokerOf, brokerPatch, guessDiscount, toZhe } from '../lib/brokers.js';
import { estimateTwFee, marketOfAccount } from '../lib/stocks.js';
import { fmt } from '../lib/money.js';

/** 帶單位的數字框：離開時檢查範圍再存；不對就變紅、不存 */
function Num({ label, unit, value, min, max, onSave }) {
  const [v, setV] = useState(String(value));
  const [bad, setBad] = useState(false);
  useEffect(() => { setV(String(value)); setBad(false); }, [value]);
  const commit = () => {
    const n = Number(v); const ok = v.trim() !== '' && Number.isFinite(n) && n >= min && n <= max;
    setBad(!ok); if (ok && n !== Number(value)) onSave(n);
  };
  return (
    <Field label={label}>
      <span className={`unit-in ${bad ? 'bad' : ''}`}>
        <input className="input num" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.target.select()} onBlur={commit} aria-invalid={bad} />
        <i>{unit}</i>
      </span>
      {bad && <span className="small" style={{ color: 'var(--expense)' }}>請輸入 {min}–{max}</span>}
    </Field>
  );
}
const DAYS = [1, 2, 3].map((n) => ({ value: n, label: `T+${n}` }));

export function StockSettings() {
  const { data, actions } = useLedger();
  const [run] = useAction();
  const s = data.settings;
  const upd = (patch) => run(() => actions.updateSettings(patch));
  const brks = data.accounts.filter((a) => a.type === 'brokerage');
  const us = brks.some((a) => marketOfAccount(a) === 'US') || data.stock_trades.some((t) => t.market === 'US');
  const broker = brokerOf(s);
  const mine = useMemo(() => guessDiscount(data.stock_trades), [data.stock_trades]);
  const fee = (amount, oddLot) => fmt(estimateTwFee(amount, { discount: s.feeDiscount, oddLot, minLot: s.minFeeLot, minOdd: s.minFeeOdd }));
  const pick = (b) => upd(b ? brokerPatch(b) : { broker: 'other' });
  return (
    <>
      <Section title="台股手續費">
        <div className="card form">
          <Group label="券商">
            <div className="chips wrap">
              {BROKERS.map((b) => <button type="button" key={b.key} className="chip" aria-pressed={broker === b.key} onClick={() => pick(b)}>{b.name}</button>)}
              <button type="button" className="chip" aria-pressed={broker === 'other'} onClick={() => pick(null)}>其他</button>
            </div>
          </Group>
          <div className="grid3">
            <Num label="折扣" unit="折" value={toZhe(s.feeDiscount)} min={0.1} max={10} onSave={(v) => upd({ feeDiscount: Math.round(v * 1000) / 10000 })} />
            <Num label="整股最低" unit="元" value={s.minFeeLot} min={0} max={1000} onSave={(v) => upd({ minFeeLot: v })} />
            <Num label="零股最低" unit="元" value={s.minFeeOdd} min={0} max={1000} onSave={(v) => upd({ minFeeOdd: v })} />
          </div>
          <Group label="手續費試算"><div className="fee-eg">
            <span>整股 10 萬元<b className="num">{fee(100000, false)}</b></span>
            <span>零股 5,000 元<b className="num">{fee(5000, true)}</b></span>
          </div></Group>
          <p className="small muted" style={{ margin: 0 }}>帶入的是常見電子下單條件，請以券商提供的費率為準。無折扣請填 10。</p>
        </div>
        {mine !== null && Math.abs(mine - s.feeDiscount) >= 0.02 && (
          <div className="list" style={{ marginTop: 10 }}>
            <Item left={<Tile name="stock" />} title={`依近期成交，折扣約 ${toZhe(mine)} 折`} sub="點選套用" onClick={() => upd({ feeDiscount: mine })} chevron />
          </div>
        )}
      </Section>
      <Section title="交割帳戶">
        <div className="card form">
          <Field label="台股"><AccountSelect value={s.settlementTW} onChange={(v) => upd({ settlementTW: v })} filter={(a) => a.type === 'bank'} allowEmpty placeholder="沿用上次" /></Field>
          {us && <Field label="美股"><AccountSelect value={s.settlementUS} onChange={(v) => upd({ settlementUS: v })} filter={(a) => a.type === 'bank'} allowEmpty placeholder="沿用上次" /></Field>}
        </div>
      </Section>
      {us && (
        <Section title="美股（複委託）">
          <div className="card form">
            <Group label="買進扣款日"><Seg label="買進扣款日" value={s.usSettleDays} options={DAYS} onChange={(v) => upd({ usSettleDays: v })} /></Group>
            <Group label="賣出入帳日"><Seg label="賣出入帳日" value={s.usSellDays} options={DAYS} onChange={(v) => upd({ usSellDays: v })} /></Group>
            <Num label="股利預扣稅" unit="%" value={Math.round(s.usWithholding * 1000) / 10} min={0} max={100} onSave={(v) => upd({ usWithholding: Math.round(v * 10) / 1000 })} />
            <p className="small muted" style={{ margin: 0 }}>T 為成交日，數字為營業日。台灣投資人的美股股利預扣稅為 30%。</p>
          </div>
        </Section>
      )}
      <Section title="漲跌顏色">
        <div className="card form">
          <Seg label="漲跌顏色" value={s.twColors ? 'tw' : 'us'} options={[{ value: 'tw', label: '紅漲綠跌' }, { value: 'us', label: '綠漲紅跌' }]} onChange={(v) => upd({ twColors: v === 'tw' })} />
        </div>
      </Section>
    </>
  );
}
