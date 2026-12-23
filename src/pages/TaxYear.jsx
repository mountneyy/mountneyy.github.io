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
        <Group label="算哪些分類">
          <div className="list">
            {ids.map((id) => <Item key={id} title={data.tree.path(id)}><button type="button" className="iconbtn" aria-label={`不要算${data.tree.byId.get(id)?.name}`} onClick={() => setIds(ids.filter((x) => x !== id))}><Icon name="x" /></button></Item>)}
            <div className="frow"><span className="lbl">加分類</span><div className="ctrl"><CategoryButton kind={it.in ? 'income' : 'expense'} value={null} placeholder="選擇" onChange={(id) => id && !ids.includes(id) && setIds([...ids, id])} /></div></div>
          </div>
        </Group>
        <Field label={`${year} 年的金額自己填`} hint="有扣繳憑單或單據就照上面的"><input className="input num" inputMode="numeric" value={manual} placeholder={fmt(r.rows[k].manual ? 0 : r.rows[k].sum, 'TWD', { symbol: false })} onChange={(e) => setManual(e.target.value)} /></Field>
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
  const head = empty ? ['還沒有收入', '薪水、股利記進來就會開始算'] : r.over ? ['會用到比較高的稅率', '收入超過 5% 級距，這裡不估，請用報稅軟體算']
    : r.due < 0 ? [`大概可以退 ${fmt(-r.due)}`, '股利有 8.5% 可以抵稅，報了才拿得到'] : r.due > 0 ? [`大概要繳 ${fmt(r.due)}`, '扣繳憑單上先扣過的稅可以再減掉'] : ['大概不用繳', '公司有先扣稅的話，報了可以退回來'];
  const row = (k, note) => (
    <Item key={k} left={<Tile name={ICON[k]} tone={TAX_ITEMS[k].in && k !== 'subsidy' ? 'income' : ''} />} title={TAX_ITEMS[k].name} onClick={() => setEdit(k)}
      sub={note ?? (r.rows[k].manual ? '自己填的' : r.rows[k].count ? `${r.rows[k].count} 筆` : '沒有紀錄')} value={<span className="num">{fmt(S(k))}</span>} />
  );
  return (
    <Page title="報稅整理" onBack={() => back('bills')}>
      <Seg label="年度" value={year} onChange={setYear} options={[now - 1, now].map((y) => ({ value: y, label: `${y} 年` }))} />
      <div className="card bill-hero"><span className="small muted">{year} 年的收入，{year + 1} 年 5 月報</span><b className="words">{head[0]}</b><span className="small muted">{head[1]}</span></div>

      <Section title="收入"><div className="list">{row('salary')}{row('dividend')}{row('interest')}</div>
        {r.foreign > 0 && <p className="small muted">海外的收入 {fmt(r.foreign)} 沒算進來，全家一年 100 萬以下不用報。</p>}
      </Section>

      <Section title="可以扣的錢" action={<span className="small muted num">{fmt(r.itemized)}</span>}>
        <div className="list">
          {row('insurance', !r.rows.insurance.manual && r.insurance < S('insurance') ? `每人最多算 ${fmt(INSURANCE_MAX)}` : undefined)}
          {row('nhi')}{row('medical')}{row('donation', r.donation < S('donation') ? `最多算收入的 20%` : undefined)}
        </div>
        <p className="small muted">{r.useItemized ? `加起來比標準扣除額 ${fmt(r.rules.standard)} 多，用列舉的比較划算，單據要留著。` : `不管有沒有單據，每人都能扣 ${fmt(r.rules.standard)}。加起來沒超過，用標準的就好，不用留單據。`}</p>
      </Section>

      <Section title="租房子"><div className="list">{row('rent')}{row('subsidy')}</div>
        <p className="small muted">{r.rent > 0 ? `可以再扣 ${fmt(r.rent)}，要有租約和付款證明。` : `房租扣掉補助後，一年最多可以再扣 ${fmt(RENT_MAX)}。`}</p>
      </Section>

      <Section title="怎麼算的">
        <div className="formlist num">
          {[['收入', fmt(r.gross)], ['薪資扣除', `− ${fmt(Math.min(S('salary'), r.rules.salary))}`], ['免稅額', `− ${fmt(r.rules.exempt)}`], [r.useItemized ? '列舉扣除' : '標準扣除', `− ${fmt(Math.max(r.itemized, r.rules.standard))}`],
            ...(r.rent ? [['房租', `− ${fmt(r.rent)}`]] : []), ['要課稅的', fmt(r.taxable)], ...(r.over ? [] : [['稅 5%', fmt(Math.round(r.taxable * 0.05))]]), ...(r.credit && !r.over ? [['股利抵稅', `− ${fmt(r.credit)}`]] : [])]
            .map(([a, b]) => <div key={a} className="frow"><span className="lbl">{a}</span><div className="ctrl">{b}</div></div>)}
        </div>
        <p className="small muted">{r.rules.guessed ? `${year} 年的金額還沒公布，先用 ${r.rules.year} 年的。` : ''}這是單身、沒有扶養別人的估算，正式的以國稅局為準。爸媽報稅有把你算進去的話，就由他們一起報。</p>
      </Section>
      {edit && <ItemSheet k={edit} year={year} r={r} onClose={() => setEdit(null)} />}
    </Page>
  );
}
