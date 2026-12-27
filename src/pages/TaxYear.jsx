// 報稅整理：一年的收入、可以扣的錢，看用標準還是列舉、大概要不要繳
import { useMemo, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Field, Group, Icon, Item, Page, Section, Seg, Sheet, Tile, back, useAction } from '../ui/kit.jsx';
import { CategoryButton } from '../ui/pickers.jsx';
import { INSURANCE_MAX, RENT_MAX, TAX_ITEMS, guessTaxCats, taxYear } from '../lib/taxes.js';
import { readBills } from '../lib/bills.js';
import { todayStr } from '../lib/dates.js';
import { fmt } from '../lib/money.js';

const ICON = { salary: 'briefcase', dividend: 'coins', interest: 'percent', insurance: 'shield', nhi: 'medical', medical: 'pill', donation: 'heart', rent: 'home', subsidy: 'cash' };

function ItemSheet({ k, year, r, onClose }) {
  const { data, actions } = useLedger();
  const [run, busy] = useAction();
  const it = TAX_ITEMS[k];
  const tax = data.settings.tax ?? {};
  const [ids, setIds] = useState(() => (r.cats[k] ?? []).filter((id) => data.tree.byId.has(id)));
  const [manual, setManual] = useState(tax.manual?.[year]?.[k] != null ? String(tax.manual[year][k]) : '');
  async function save() {
    const v = manual.trim() === '' ? null : Math.max(0, Number(manual.replace(/[,\s$]/g, '')) || 0);
    const m = { ...(tax.manual?.[year] ?? {}) };
    if (v == null) delete m[k]; else m[k] = v;
    const same = JSON.stringify([...ids].sort()) === JSON.stringify([...(tax.cats?.[k] ?? guessTaxCats(data.tree)[k])].sort());
    if (await run(() => actions.updateSettings({ tax: { ...tax, cats: same ? tax.cats ?? {} : { ...(tax.cats ?? {}), [k]: ids }, manual: { ...(tax.manual ?? {}), [year]: m } } }), '已儲存')) onClose();
  }
  return (
    <Sheet title={it.name} onClose={onClose} onSave={save} saving={busy}>
      <div className="form">
        <Group label="納入的分類">
          <div className="list">
            {ids.map((id) => <Item key={id} title={data.tree.path(id)}><button type="button" className="iconbtn" aria-label={`移除${data.tree.byId.get(id)?.name}`} onClick={() => setIds(ids.filter((x) => x !== id))}><Icon name="x" /></button></Item>)}
            <div className="frow"><span className="lbl">新增分類</span><div className="ctrl"><CategoryButton kind={it.in ? 'income' : 'expense'} value={null} placeholder="選擇" onChange={(id) => id && !ids.includes(id) && setIds([...ids, id])} /></div></div>
          </div>
        </Group>
        <Field label={`${year} 年金額`} hint="可依扣繳憑單或單據填寫"><input className="input num" inputMode="numeric" value={manual} placeholder={fmt(r.rows[k].manual ? 0 : r.rows[k].sum, 'TWD', { symbol: false })} onChange={(e) => setManual(e.target.value)} /></Field>
      </div>
    </Sheet>
  );
}

export default function TaxYear() {
  const { data } = useLedger();
  const now = Number(todayStr().slice(0, 4)); const month = Number(todayStr().slice(5, 7));
  const [year, setYear] = useState(month <= 6 ? now - 1 : now); // 上半年大家在意的是去年的
  const [edit, setEdit] = useState(null);
  const r = useMemo(() => taxYear({ year, txns: data.transactions, tree: data.tree, bills: readBills(data.settings), tax: data.settings.tax }), [year, data]);
  const S = (k) => r.rows[k].sum;
  const empty = r.gross === 0;
  const head = empty ? ['尚無所得資料', '記錄薪資或股利後即開始試算'] : r.over ? ['超出 5% 稅率級距', '此處不提供試算，請使用報稅軟體']
    : r.due < 0 ? [`預估退稅 ${fmt(-r.due)}`, '股利可抵減稅額 8.5%，需申報才能退還'] : r.due > 0 ? [`預估應繳 ${fmt(r.due)}`, '可再扣除扣繳憑單上的已扣繳稅額'] : ['預估免繳稅', '若有預扣稅款，申報後可退還'];
  const row = (k, note) => (
    <Item key={k} left={<Tile name={ICON[k]} tone={TAX_ITEMS[k].in && k !== 'subsidy' ? 'income' : ''} />} title={TAX_ITEMS[k].name} onClick={() => setEdit(k)}
      sub={note ?? (r.rows[k].manual ? '手動輸入' : r.rows[k].count ? `${r.rows[k].count} 筆` : '無紀錄')} value={<span className="num">{fmt(S(k))}</span>} />
  );
  return (
    <Page title="報稅整理" onBack={() => back('bills')}>
      <Seg label="年度" value={year} onChange={setYear} options={[now - 1, now].map((y) => ({ value: y, label: `${y} 年` }))} />
      <div className="card bill-hero"><span className="small muted">{year} 年度所得 · {year + 1} 年 5 月申報</span><b className="words">{head[0]}</b><span className="small muted">{head[1]}</span></div>

      <Section title="所得"><div className="list">{row('salary')}{row('dividend')}{row('interest')}</div>
        {r.foreign > 0 && <p className="small muted">海外所得 {fmt(r.foreign)} 未計入；全戶全年未達 100 萬元免申報。</p>}
      </Section>

      <Section title="列舉扣除額" action={<span className="small muted num">{fmt(r.itemized)}</span>}>
        <div className="list">
          {row('insurance', !r.rows.insurance.manual && r.insurance < S('insurance') ? `每人上限 ${fmt(INSURANCE_MAX)}` : undefined)}
          {row('nhi')}{row('medical')}{row('donation', r.donation < S('donation') ? `上限為所得的 20%` : undefined)}
        </div>
        <p className="small muted">{r.useItemized ? `合計高於標準扣除額 ${fmt(r.rules.standard)}，建議採列舉扣除並保留單據。` : `合計未超過標準扣除額 ${fmt(r.rules.standard)}，建議採標準扣除，無需單據。`}</p>
      </Section>

      <Section title="房租支出"><div className="list">{row('rent')}{row('subsidy')}</div>
        <p className="small muted">{r.rent > 0 ? `可扣除 ${fmt(r.rent)}，需備妥租約與付款證明。` : `扣除租金補貼後，每年上限 ${fmt(RENT_MAX)}。`}</p>
      </Section>

      <Section title="試算明細">
        <div className="formlist num">
          {[['所得總額', fmt(r.gross)], ['薪資扣除', `− ${fmt(Math.min(S('salary'), r.rules.salary))}`], ['免稅額', `− ${fmt(r.rules.exempt)}`], [r.useItemized ? '列舉扣除' : '標準扣除', `− ${fmt(Math.max(r.itemized, r.rules.standard))}`],
            ...(r.rent ? [['房租', `− ${fmt(r.rent)}`]] : []), ['課稅所得', fmt(r.taxable)], ...(r.over ? [] : [['稅額（5%）', fmt(Math.round(r.taxable * 0.05))]]), ...(r.credit && !r.over ? [['股利可抵減稅額', `− ${fmt(r.credit)}`]] : [])]
            .map(([a, b]) => <div key={a} className="frow"><span className="lbl">{a}</span><div className="ctrl">{b}</div></div>)}
        </div>
        <p className="small muted">{r.rules.guessed ? `${year} 年度金額尚未公布，暫用 ${r.rules.year} 年度。` : ''}以單身、無扶養親屬試算，實際以國稅局核定為準。若由父母申報扶養，請合併申報。</p>
      </Section>
      {edit && <ItemSheet k={edit} year={year} r={r} onClose={() => setEdit(null)} />}
    </Page>
  );
}
