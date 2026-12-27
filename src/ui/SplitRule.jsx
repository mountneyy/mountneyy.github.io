// 固定收支、訂閱共用的分帳設定：幾人平分，或我出固定金額
import { Field, Seg, Toggle } from './kit.jsx';
import { splitMine } from '../lib/recurring.js';
import { fmt, round2 } from '../lib/money.js';

/** 表單裡的分帳設定 → 存進資料庫的格式 */
export const normSplit = (s) => (s ? (s.mode === 'equal'
  ? { mode: 'equal', people: Math.max(2, Math.round(Number(s.people) || 2)), who: (s.who ?? '').trim() }
  : { mode: 'fixed', mine: Number(s.mine) || 0, who: (s.who ?? '').trim() }) : null);

/** 填錯的話回傳要顯示的字 */
export function splitError(s, amount) {
  if (!s) return '';
  if (s.mode === 'equal') return Number(s.people) >= 2 ? '' : '平均分攤至少需 2 人';
  if (String(s.mine ?? '').trim() === '' || !(Number(s.mine) >= 0)) return '請輸入我的分攤金額';
  return Number(s.mine) > Number(amount) ? '我的分攤金額不可超過總額' : '';
}

export function SplitRow({ value, onChange }) {
  return (
    <div className="frow"><span className="lbl">分帳</span><span className="grow small muted">其他人的分攤列為應收款</span>
      <Toggle label="分帳" checked={!!value} onChange={(v) => onChange(v ? { mode: 'equal', people: 2, mine: '', who: '' } : null)} /></div>
  );
}

export function SplitFields({ value, amount, onChange }) {
  if (!value) return null;
  const set = (k) => (v) => onChange({ ...value, [k]: v?.target ? v.target.value : v });
  const mine = splitMine(amount, normSplit(value));
  return (
    <div className="form" style={{ gap: 10 }}>
      <Seg value={value.mode} onChange={set('mode')} options={[{ value: 'equal', label: '平均分攤' }, { value: 'fixed', label: '固定金額' }]} />
      <div className="grid2">
        {value.mode === 'equal'
          ? <Field label="人數（含自己）"><input className="input num" inputMode="numeric" value={value.people ?? ''} onChange={set('people')} /></Field>
          : <Field label="我的分攤"><input className="input num" inputMode="decimal" value={value.mine ?? ''} onChange={set('mine')} /></Field>}
        <Field label="分帳對象" hint="選填"><input className="input" value={value.who ?? ''} onChange={set('who')} placeholder="例如：小明" /></Field>
      </div>
      {Number(amount) > 0 && <p className="small muted" style={{ margin: 0 }}>每期支出 {fmt(mine)} · 應收款 {fmt(round2(Number(amount) - mine))}</p>}
    </div>
  );
}
