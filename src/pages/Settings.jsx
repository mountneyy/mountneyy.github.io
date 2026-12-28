// 匯出 CSV、設定（Passkey、預設值、刪除帳號）、隱私權政策
import { CLASSIC_COLORS, GIRLY_COLORS, appearanceOf } from '../lib/themes.js';
import { useEffect, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { currentSub, forgetDevice, pushSupport, turnOn } from '../data/push.js';
import { Field, Group, Icon, Item, Page, Section, Seg, Toggle, back, downloadText, useAction, useUI, Tile } from '../ui/kit.jsx';
import { AccountSelect, CategoryButton } from '../ui/pickers.jsx';
import { Sheet } from '../ui/kit.jsx';
import { StockSettings } from './StockSettings.jsx';
import { CloudPage, statusText, useCloud } from '../ui/Cloud.jsx';
import { toCSV, transactionsToRows } from '../lib/csv.js';
import { monthRange, thisMonth, todayStr, ymd, tms } from '../lib/dates.js';
import { friendlyError } from '../data/errors.js';
import { APP, CONTACT_EMAIL, POLICY_DATE, TRIAL_SERVER, TRIAL_STATS } from '../config.js';
import { useBackupHealth } from '../ui/useBackup.js';
import { DeviceDataList, FeedbackSheet } from '../ui/Local.jsx';
import { makeMyBackup, openBackupFile } from '../lib/backupFile.js';
import { updatedLabel } from '../lib/dates.js';

// ---------------------------------------------------------------------
/** 備份：每天自動備份的時間、下載自己的備份檔、從備份檔還原；管理者另外看得到異地備份和備份密碼 */
function BackupSection() {
  const h = useBackupHealth();
  const { backend, user, actions } = useLedger();
  const { confirm, prompt, toast } = useUI();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [secret, setSecret] = useState(false);
  const fileRef = useRef(null);
  if (!h) return null;

  const download = async () => {
    setErr('');
    setBusy('準備中…');
    try {
      const { bytes, name } = await makeMyBackup(await backend.loadAll(), user.id, '');
      downloadText(name, bytes, 'application/octet-stream');
      toast('已下載');
    } catch (ex) { setErr(friendlyError(ex)); } finally { setBusy(''); }
  };

  // 從 GitHub 下載的備份檔還原：讀檔 → 顯示內容讓人確認 → 覆蓋
  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(''); setBusy('讀取備份檔…');
    try {
      const opened = await openBackupFile(new Uint8Array(await file.arrayBuffer()),
        () => prompt('備份密碼', { ok: '解開' }));
      if (!opened) return;
      const s = opened.summary;
      const when = s.takenAt ? `${ymd(new Date(s.takenAt))}（${updatedLabel(s.takenAt)}）` : '日期不明';
      const ok = await confirm(
        `${when} 的備份：交易 ${s.transactions} 筆、帳戶 ${s.accounts} 個。將取代目前所有資料（還原前會自動建立快照）。`,
        { ok: '還原', danger: true });
      if (!ok) return;
      setBusy('還原中…');
      await backend.restoreBackup(opened.payload.data, s.user === user.id ? user.id : s.user);
      await actions.reload();
      toast(`已還原 ${s.transactions} 筆交易`);
    } catch (ex) {
      setErr(`還原失敗：${ex.message || friendlyError(ex)}（資料未變更）`);
    } finally { setBusy(''); }
  };

  return (
    <Section title="備份">
      <div className="list">
        <Item left={<Tile name="repeat" />} title="自動備份" sub="每天" value={<span className="small">{h.snapshot}</span>} />
        <Item left={<Tile name="download" />} title="下載我的資料" onClick={busy ? undefined : download} chevron />
        <Item left={<Tile name="upload" />} title="從備份檔還原" onClick={busy ? undefined : () => fileRef.current?.click()} chevron />
      </div>
      <input ref={fileRef} type="file" accept=".gz,.json,.glbk,application/gzip,application/json" onChange={onFile} style={{ display: 'none' }} />
      {h.admin && (
        <div className="list" style={{ marginTop: 10 }}>
          <Item left={<Tile name="download" />} title="異地備份" sub="管理者" value={<span className="small">{h.offsite}</span>} />
          <Item left={<Tile name="shield" />} title="備份密碼" sub="管理者" onClick={() => setSecret(true)} chevron />
        </div>
      )}
      {h.warning && <div className="notice warn" role="alert">{h.warning}</div>}
      {busy && <p className="small muted center">{busy}</p>}
      {err && <div className="notice warn" role="alert">{err}</div>}
      {secret && <SecretSheet onClose={() => setSecret(false)} />}
    </Section>
  );
}

/** 管理者：把註冊用的邀請連結傳給朋友（公開貼文請放網站首頁，不要放這個） */
function InviteSection() {
  const { backend } = useLedger();
  const { confirm, toast } = useUI();
  const [code, setCode] = useState(null);
  useEffect(() => { backend.invite?.code().then(setCode).catch(() => {}); }, [backend]);
  if (!code) return null;
  const share = async () => {
    const url = `${location.origin}${location.pathname}#join/${code}`;
    try { if (navigator.share) await navigator.share({ url }); else { await navigator.clipboard.writeText(url); toast('已複製'); } } catch { /* 取消 */ }
  };
  const renew = async () => {
    if (!(await confirm('產生新的邀請連結？舊連結將失效，已註冊的使用者不受影響。', { ok: '重新產生' }))) return;
    try { setCode(await backend.invite.renew()); toast('已更新邀請連結'); } catch (e) { toast(friendlyError(e)); }
  };
  return (
    <Section title="邀請朋友">
      <div className="list">
        <Item left={<Tile name="people" />} title="分享邀請連結" sub="持有連結者才能註冊帳號" onClick={share} chevron />
        <Item left={<Tile name="repeat" />} title="重新產生連結" onClick={renew} chevron />
      </div>
    </Section>
  );
}

/** 管理者：看備份密碼、確認抄好了 */
function SecretSheet({ onClose }) {
  const { backend } = useLedger();
  const { toast } = useUI();
  const [s, setS] = useState(null);
  const [tail, setTail] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => { backend.backupSecret.get().then(setS).catch((e) => setErr(friendlyError(e))); }, [backend]);
  const save = async () => {
    setErr('');
    try { await backend.backupSecret.saved(tail); toast('已確認，下次備份時會整理舊檔'); onClose(); } catch (e) { setErr(e.message || friendlyError(e)); }
  };
  return (
    <Sheet title="備份密碼" onClose={onClose}>
      <p style={{ margin: 0 }}>異地備份以這組密碼加密，需要從異地備份還原時使用。</p>
      {s && <Code text={s.pass} />}
      <p className="small muted" style={{ margin: 0 }}>建議存進「密碼」app，名稱可以寫「Mountney 備份」。</p>
      {s && !s.saved && (
        <>
          <Field label="輸入最後 4 個字確認已保存"><input className="input" autoCapitalize="characters" autoComplete="off" value={tail} onChange={(e) => setTail(e.target.value)} /></Field>
          <p className="small" style={{ margin: 0 }}>確認後，會永久刪除 GitHub 上未加密的舊備份，之後保留最近 35 天的加密備份。</p>
          <button type="button" className="btn primary block" disabled={tail.trim().length !== 4} onClick={save}>確認並刪除舊備份</button>
        </>
      )}
      {s?.saved && <p className="small income" style={{ margin: 0 }}>✓ 已保存</p>}
      {err && <div className="error" role="alert">{err}</div>}
    </Sheet>
  );
}

const Code = ({ text }) => {
  const { toast } = useUI();
  return (
    <button type="button" className="code-box" aria-label="複製" onClick={() => navigator.clipboard?.writeText(text).then(() => toast('已複製')).catch(() => {})}>
      {text.split('-').map((x, i) => <span key={i}>{x}</span>)}
    </button>
  );
};

// ---------------------------------------------------------------------
export function Export() {
  const { data } = useLedger();
  const { toast } = useUI();
  const { from } = monthRange(thisMonth());
  const [f, setF] = useState({ from: ymd(from), to: todayStr(), accountId: null, kind: 'expense', categoryId: null });
  const [text, setText] = useState(null);
  const set = (k) => (v) => setF((x) => ({ ...x, [k]: v?.target ? v.target.value : v }));

  function pick() {
    const lo = new Date(`${f.from}T00:00:00`).getTime(); const hi = new Date(`${f.to}T23:59:59.999`).getTime();
    const cats = f.categoryId ? data.tree.descendants(f.categoryId) : null;
    return data.transactions.filter((t) => {
      const ms = tms(t.occurred_at);
      if (ms < lo || ms > hi) return false;
      if (f.accountId && t.account_id !== f.accountId && t.to_account_id !== f.accountId) return false;
      if (cats && !cats.has(t.category_id)) return false;
      return true;
    });
  }
  function out(list, name) {
    const csv = toCSV(transactionsToRows(list, { accById: data.accById, tree: data.tree }));
    setText(csv);
    if (APP.demoOnly) { toast('試用模式無法下載檔案，請使用下方「複製」'); return; }
    try { downloadText(name, csv); toast(`已匯出 ${list.length} 筆`); } catch { toast('此瀏覽器無法下載，請使用下方「複製」'); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(text.replace(/^﻿/, '')); toast('已複製'); } catch { toast('複製失敗，請手動選取'); }
  }
  return (
    <Page title="匯出 CSV" onBack={() => back('files')}>
      <Section title="匯出範圍">
        <div className="card form">
          <div className="grid2">
            <Field label="開始日期"><input className="input" type="date" value={f.from} onChange={set('from')} /></Field>
            <Field label="結束日期"><input className="input" type="date" value={f.to} onChange={set('to')} /></Field>
          </div>
          <Field label="帳戶"><AccountSelect value={f.accountId} onChange={set('accountId')} includeHidden allowEmpty placeholder="所有帳戶" /></Field>
          <Group label="分類（含子分類）">
            <div className="row-flex">
              <select className="input" style={{ width: 90 }} value={f.kind} onChange={(e) => setF((x) => ({ ...x, kind: e.target.value, categoryId: null }))}><option value="expense">支出</option><option value="income">收入</option></select>
              <div className="input grow frow" style={{ padding: '0 10px', minHeight: 44 }}><div className="ctrl"><CategoryButton kind={f.kind} value={f.categoryId} onChange={set('categoryId')} placeholder="所有分類" /></div></div>
              {f.categoryId && <button className="link" onClick={() => set('categoryId')(null)}>清除</button>}
            </div>
          </Group>
          <button className="btn primary" onClick={() => { const l = pick(); out(l, `記帳_${f.from}_${f.to}.csv`); }}>匯出 {pick().length} 筆</button>
        </div>
      </Section>
      <Section title="備份">
        <div className="card form">
          <p className="small muted" style={{ margin: 0 }}>包含隱藏帳戶，可用 Excel 開啟。</p>
          <button className="btn" onClick={() => out(data.transactions, `記帳_全部_${todayStr()}.csv`)}><Icon name="download" className="chev" />匯出全部（{data.transactions.length} 筆）</button>
        </div>
      </Section>
      {text && (
        <Section title="內容">
          <div className="card form">
            <button className="btn" onClick={copy}>複製 CSV 內容</button>
            <textarea className="input num" readOnly value={text.slice(0, 20000)} rows={6} />
          </div>
        </Section>
      )}
    </Page>
  );
}

// ---------------------------------------------------------------------
function Switch({ label, hint, checked, onChange }) {
  return (
    <label className="row-flex">
      <span className="grow">{label}{hint && <div className="small muted">{hint}</div>}</span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </label>
  );
}

function Passkeys() {
  const { backend } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [list, setList] = useState(null);
  const load = () => backend.passkey.list().then(setList).catch(() => setList([]));
  useEffect(() => { if (backend.passkey.supported) load(); }, []);
  if (!backend.passkey.supported) {
    return <p className="small muted" style={{ margin: 0 }}>此裝置不支援 Passkey。</p>;
  }
  return (
    <>
      <div className="list">
        {(list ?? []).map((p) => (
          <Item key={p.id} title={p.friendly_name || 'Passkey'} sub={`建立於 ${String(p.created_at).slice(0, 10)}${p.last_used_at ? ` · 上次使用 ${String(p.last_used_at).slice(0, 10)}` : ''}`}>
            <button className="link" style={{ color: 'var(--expense)' }} onClick={async () => {
              if (await confirm('移除此 Passkey？之後此裝置需以 Email 登入。', { ok: '移除', danger: true })) run(async () => { await backend.passkey.remove(p.id); await load(); }, '已移除');
            }}>移除</button>
          </Item>
        ))}
        {list?.length === 0 && <div className="empty">尚未綁定 Passkey</div>}
      </div>
      <button className="btn" disabled={busy} onClick={() => run(async () => { await backend.passkey.register(); await load(); }, '已綁定 Passkey，之後可使用 Face ID 登入')}>
        <Icon name="key" className="chev" />綁定 Passkey（Face ID）
      </button>
    </>
  );
}

const PUSH_HELP = {
  install: '請先將 Mountney 加入主畫面，並從主畫面開啟後再設定通知。',
  denied: '通知權限已關閉。請前往手機「設定 › 通知 › Mountney」開啟後，再返回此頁。',
  no: '此瀏覽器不支援通知。',
};
/** 手機通知：總開關是這台裝置的，下面三個跟著帳號走 */
function NotifySection() {
  const { backend } = useLedger();
  const [run, busy] = useAction();
  const support = pushSupport();
  const [on, setOn] = useState(false);
  const [p, setP] = useState(null);
  const push = backend.push;
  useEffect(() => {
    if (!push || support !== 'ok') return undefined;
    let alive = true;
    Promise.all([currentSub(), push.get()]).then(([sub, prefs]) => { if (alive) { setOn(!!sub); setP(prefs); } }).catch(() => {});
    return () => { alive = false; };
  }, [push, support]);
  const toggle = (v) => run(async () => {
    if (v) { await turnOn(push); setP(await push.get()); dispatchEvent(new Event('mountney-push')); } else await forgetDevice(push);
    setOn(v);
  }, v ? '已開啟，稍後會收到一則測試通知' : '已關閉通知');
  const set = (k) => (v) => { setP({ ...p, [k]: v }); run(async () => { try { await push.sync({ [k]: v }); } catch (e) { setP(p); throw e; } }); };
  if (support !== 'ok') return <div className="notice">{PUSH_HELP[support]}</div>;
  return (
    <>
      <div className="card form"><Switch label="手機通知" hint="每晚 8:35，有提醒事項時才傳送" checked={on} onChange={(v) => { if (!busy) toggle(v); }} /></div>
      {on && p && (
        <Section title="通知項目"><div className="card form">
          <Switch label="帳單到期" hint="依各帳單的提醒天數，以及到期前一天" checked={p.bills} onChange={set('bills')} />
          <Switch label="分帳更新" hint="其他成員新增花費時" checked={p.trips} onChange={set('trips')} />
          <Switch label="記帳提醒" hint="當日尚未記帳時；連續 3 天未記帳則暫停" checked={p.daily} onChange={set('daily')} />
        </div></Section>
      )}
    </>
  );
}

export function Settings({ arg }) {
  const { data, actions, user, backend } = useLedger();
  const { confirm, toast } = useUI();
  const [run, busy] = useAction();
  const [del, setDel] = useState('');
  const [feedback, setFeedback] = useState(false);
  const s = data.settings;
  const upd = (patch) => run(() => actions.updateSettings(patch));
  const look = appearanceOf(s);
  const hasStocks = data.accounts.some((a) => a.type === 'brokerage'); // 沒有證券戶就不出現股票的設定

  async function deleteAccount() {
    if (del !== '刪除') { toast('請輸入「刪除」兩個字確認'); return; }
    if (!(await confirm(user.device ? (sc.on ? '刪除此裝置與雲端的所有資料？此操作無法復原。' : '清除此裝置上的所有資料？未備份的資料將無法復原。') : user.demo ? '清除範例資料？' : '永久刪除帳號與所有資料？此操作無法復原。', { ok: '永久刪除', danger: true }))) return;
    try { if (sync) await sync.destroy(); await backend.deleteAccount(); if (user.device || user.demo) { history.replaceState(null, '', location.pathname + location.search); location.reload(); } } catch (e) { toast(friendlyError(e)); }
  }
  const cloud = !user.demo && !user.device; const sync = user.device ? backend.cloud : null; const sc = useCloud(sync); // cloud：受邀帳號；sync：不註冊的人的雲端同步
  const delTitle = user.device ? (sc.on ? '刪除所有資料' : '清除資料') : user.demo ? '清除範例' : '刪除帳號';
  // 每一類一頁，設定首頁只列選單
  const pages = {
    look: ['外觀', <>
        <div className="card form">
          <Group label="風格">
            <Seg label="風格" value={look.girly ? 'girly' : 'classic'} options={[{ value: 'classic', label: '經典風' }, { value: 'girly', label: '少女風' }]}
              onChange={(v) => {
                if (v === 'girly' && !look.girly) upd({ theme: 'pink', lastMode: s.theme });
                if (v === 'classic' && look.girly) upd({ theme: ['light', 'dark'].includes(s.lastMode) ? s.lastMode : 'system' });
              }} />
          </Group>
          <Group label="顏色">
            <div className="swatches">
              {(look.girly ? GIRLY_COLORS : CLASSIC_COLORS).map((c) => (
                <button key={c.key} type="button" className="swatch" aria-pressed={look.accent === c.key} style={{ '--sw': c.swatch }}
                  onClick={() => upd({ [look.girly ? 'accentGirly' : 'accentClassic']: c.key })}>
                  <i aria-hidden="true" />{c.label}
                </button>
              ))}
            </div>
          </Group>
          {!look.girly && (
            <Group label="外觀模式">
              <Seg label="外觀模式" value={look.mode} onChange={(v) => upd({ theme: v })} options={[{ value: 'system', label: '跟隨系統' }, { value: 'light', label: '淺色' }, { value: 'dark', label: '深色' }]} />
            </Group>
          )}
        </div>
    </>],
    entry: ['記帳', <>
        <div className="card form">
          <Field label="預設帳戶">
            <AccountSelect value={s.defaultAccountId} onChange={(v) => upd({ defaultAccountId: v })} allowEmpty placeholder="上次使用的帳戶" />
          </Field>
          <Group label="預設分類">
            <Seg label="預設分類" value={s.categoryDefault} onChange={(v) => upd({ categoryDefault: v })} options={[{ value: 'smart', label: '智慧建議' }, { value: 'first', label: '第一項' }, { value: 'last', label: '上次使用' }, { value: 'none', label: '不預選' }]} />
            {s.categoryDefault === 'smart' && <span className="small muted" style={{ fontWeight: 400 }}>依記帳時間與金額的習慣建議分類，無法判斷時使用上次的分類。</span>}
          </Group>
          <Switch label="自動開啟數字鍵盤" checked={s.keypadOnOpen} onChange={(v) => upd({ keypadOnOpen: v })} />
        </div>
    </>],
    home: ['首頁', <>
        <div className="card form">
          <Switch label="本月收支" checked={s.homeShowMonth !== false} onChange={(v) => upd({ homeShowMonth: v })} />
          <Switch label="淨資產" checked={s.homeShowWorth} onChange={(v) => upd({ homeShowWorth: v })} />
          <Switch label="範本" checked={s.homeShowTemplates} onChange={(v) => upd({ homeShowTemplates: v })} />
          <Switch label="預算" checked={s.homeShowBudget} onChange={(v) => upd({ homeShowBudget: v })} />
          {hasStocks && <Switch label="今日股票" hint="持有股票時顯示" checked={s.homeShowStocks !== false} onChange={(v) => upd({ homeShowStocks: v })} />}
          {s.hamster && <Switch label="倉鼠" checked={s.homeShowHamster !== false} onChange={(v) => upd({ homeShowHamster: v })} />}
          {hasStocks && <Switch label="淨資產含股票市值" checked={s.worthIncludeStocks} onChange={(v) => upd({ worthIncludeStocks: v })} />}
        </div>
    </>],
    reports: ['報表', <>
        <div className="card form">
          <Group label="預設期間">
            <Seg label="報表預設" value={s.reportPeriod} onChange={(v) => upd({ reportPeriod: v })} options={[{ value: 'month', label: '月' }, { value: 'year', label: '年' }]} />
          </Group>
          <Switch label="例外支出分開統計" hint="不定期的大額支出，例如機票、家電" checked={s.useExceptions !== false} onChange={(v) => upd({ useExceptions: v })} />
          {s.useExceptions !== false && <Switch label="預設包含例外支出" hint="套用於首頁與報表" checked={s.includeExceptions} onChange={(v) => upd({ includeExceptions: v })} />}
        </div>
    </>],
    stocks: hasStocks && ['股票', <StockSettings />],
    notify: cloud && ['通知', <NotifySection />],
    backup: cloud && ['備份', <BackupSection />],
    cloud: sync && ['雲端同步', <CloudPage />],
    faceid: cloud && ['Face ID 登入', <div style={{ display: 'grid', gap: 10 }}><Passkeys /></div>],
    delete: [delTitle, <>
        <div className="card form">
          <p className="small" style={{ margin: 0 }}>{user.device ? (sc.on ? '永久刪除此裝置與雲端的所有資料，無法復原。其他裝置上的資料會保留，但不再同步。' : '清除此裝置上的所有資料，未備份的資料將無法復原。') : user.demo ? '清除範例資料，下次開啟時會重新產生。' : '永久刪除帳號與所有資料，無法復原。備份中的資料會在 35 天內清除。'}</p>
          <input className="input" placeholder="輸入「刪除」確認" value={del} onChange={(e) => setDel(e.target.value)} />
          <button className="btn danger" disabled={busy} onClick={deleteAccount}>{user.device ? delTitle : user.demo ? '清除範例' : '永久刪除帳號'}</button>
        </div>
    </>],
  };
  const sub = pages[arg];
  if (sub) return <Page title={sub[0]} onBack={() => back('settings')}>{sub[1]}</Page>;
  const colors = look.girly ? GIRLY_COLORS : CLASSIC_COLORS;
  const row = (key, icon, hint) => pages[key] && <Item key={key} href={`#settings/${key}`} left={<Tile name={icon} />} title={pages[key][0]} sub={hint} chevron />;
  return (
    <Page title="設定" onBack={() => back('more')}>
      {user.device ? (
        <Section title="我的資料"><DeviceDataList>{sync ? row('cloud', 'shield', sc.on ? statusText(sc) : '尚未開啟，資料僅儲存於此裝置') : <Item left={<Tile name="shield" />} title="僅儲存於此裝置" sub="資料不會上傳" />}</DeviceDataList></Section>
      ) : (
        <div className="list">
          <Item left={<Tile name="user" />} title={user.demo ? '範例' : user.email} sub={user.demo ? '內容皆為虛構資料' : 'Email 登入'} />
          {row('faceid', 'shield', '免輸入密碼登入')}
          {row('notify', 'bell', '帳單到期、分帳更新、記帳提醒')}
          {row('backup', 'repeat', '每日自動備份、下載與還原')}
        </div>
      )}
      <div className="list">
        {row('look', 'star', [look.girly ? '少女風' : '經典風', colors.find((c) => c.key === look.accent)?.label].filter(Boolean).join(' · '))}
        {row('home', 'home', '選擇首頁顯示的項目')}
        {row('entry', 'doc', '預設帳戶、預設分類、數字鍵盤')}
        {row('reports', 'chart', '預設期間、例外支出')}
        {row('stocks', 'stock', '券商手續費、交割帳戶、漲跌顏色')}
      </div>
      {TRIAL_SERVER && cloud && <InviteSection />}
      <Section>
        <div className="list">
          {TRIAL_SERVER && !user.demo && <Item onClick={() => setFeedback(true)} left={<Tile name="doc" />} title="意見回饋" />}
          <Item href="#privacy" left={<Tile name="shield" />} title="隱私權政策與使用條款" chevron />
          {user.device && <Item onClick={() => { location.hash = 'demo'; location.reload(); }} left={<Tile name="book" />} title="查看範例" sub="以虛構資料預覽完整功能" />}
          <Item onClick={() => backend.signOut()} left={<Tile name="user" />} title={user.demo ? '離開範例' : user.device ? '受邀帳號登入' : '登出'} sub={user.device ? '此裝置的資料會保留' : undefined} />
          <Item href="#settings/delete" left={<Tile name="trash" tone="expense" />} title={delTitle} chevron />
        </div>
        {TRIAL_STATS && user.device && (
          <div className="card form" style={{ marginTop: 10 }}>
            <Switch label="傳送匿名使用統計" hint="僅包含是否開啟、是否記帳與總筆數" checked={!s.statsOff} onChange={(v) => upd({ statsOff: !v })} />
          </div>
        )}
        {feedback && <FeedbackSheet onClose={() => setFeedback(false)} />}
      </Section>
      <p className="small muted center">{APP.name} · 版本 {APP.version}</p>
    </Page>
  );
}

// ---------------------------------------------------------------------
export function Privacy({ standalone, onClose }) {
  const body = (
    <div className="card prose">
      <p style={{ marginTop: 0 }}>最後更新：{POLICY_DATE.replace(/^(\d+)-(\d+)-(\d+)$/, '$1 年 $2 月 $3 日')}</p>
      <p>Mountney 由個人開發並免費提供。我們不出售資料、不投放廣告，也不把你的帳本交給別人做分析或行銷。</p>
      <h3>三種使用方式</h3>
      <ul>
        <li>不註冊：帳本只存在你的手機。我們沒有副本，也無法協助復原。</li>
        <li>不註冊，並開啟雲端同步：帳本在手機加密後，另存一份至雲端，可在其他裝置登入還原。</li>
        <li>受邀註冊：帳本存在我們的資料庫，更換手機後登入即可使用。</li>
      </ul>
      <h3>我們蒐集的資料</h3>
      <p>不註冊時，除了下列項目，我們不會收到你的任何資料：</p>
      <ul>
        {TRIAL_STATS && <li>匿名使用次數，每天最多傳送兩次匿名使用次數：一組隨機編號、當天有沒有打開和記帳、總筆數、手機系統、是否放到主畫面、是否想要正式 App。不含任何帳目，可以在「設定」關閉。</li>}
        {TRIAL_SERVER && <li>送出意見回饋時：你填寫的內容、app 版本與手機系統。</li>}
        <li>app 出錯時：出錯的頁面、程式位置與手機系統版本，不含帳號與記帳內容，30 天後刪除。</li>
      </ul>
      <p>開啟雲端同步時另外包含：</p>
      <ul>
        <li>加密後的帳本，以及最多三天的先前版本。我們只看得到檔案大小與更新時間，看不到內容。</li>
        <li>解密用的鑰匙存放在你的 Passkey，由 Apple 或 Google 保管，我們沒有副本。請妥善保管登入方式；全部遺失時，我們無法協助解密。</li>
        <li>選擇連結 Email 時：為了讓你能以 Email 登入，我們會保存一份加密過的鑰匙，以及無法還原成地址的 Email 雜湊值。此時我們在技術上能夠解密，但僅在你要求協助或依法律要求時才會這麼做。解除連結後立即刪除。</li>
        <li>連線的 IP 位址會轉成雜湊值，用於限制濫用，三天後刪除。</li>
      </ul>
      <p>註冊時另外包含：</p>
      <ul>
        <li>帳號資料：Email、經雜湊處理的密碼、Passkey 公鑰。</li>
        <li>你輸入的記帳資料：帳戶、分類、交易、固定收支、股票與設定。</li>
        <li>開啟手機通知時：這台裝置的推播位址、要提醒的日期，以及上次開啟 app 的時間。帳單名稱和金額只留在你的手機。</li>
        <li>啟用自動記帳時，銀行通知或捷徑送入的內容。處理後即刪除，未處理的於 30 天後刪除。</li>
      </ul>
      <p>我們不會要求你的銀行帳號密碼，也不會讀取 Face ID 資料。</p>
      <h3>資料的使用</h3>
      <p>僅用於提供與維護記帳服務，包括登入、同步、備份、更新股價匯率{TRIAL_STATS ? '，以及了解有多少人持續使用。' : '。'}帳號資料使用到你刪除帳號為止。{TRIAL_STATS ? '匿名使用次數在測試結束後刪除。' : ''}我們不使用廣告或第三方分析工具。</p>
      <h3>資料存放與第三方服務</h3>
      <ul>
        <li>資料庫、雲端同步與登入由 Supabase 提供，主機位於日本東京。</li>
        <li>Email 驗證碼由 Google（Gmail）寄送。</li>
        <li>網頁與加密備份由 GitHub 提供，主機可能位於美國等其他國家。</li>
        <li>部分字型由 Google Fonts 提供。</li>
        <li>手機通知由你的手機或瀏覽器廠商（例如 Apple、Google）傳送。</li>
      </ul>
      <p>這些服務可能會收到連線所需的資訊，例如 IP 位址。除此之外，只有法律要求時才會提供資料給第三人。</p>
      <h3>資料的保護</h3>
      <ul>
        <li>資料以加密方式傳輸。金額、備註、名稱等記帳內容另外加密儲存；日期、收支類型等欄位為運作所需，不另加密。</li>
        <li>每個帳號只能存取自己的資料。以上是註冊後的做法；不註冊時，帳本由你手機的螢幕鎖保護。</li>
        <li>管理者僅在維護服務、協助你處理問題，或依法律要求時，才會存取必要的資料。</li>
        <li>共用分帳本以連結分享，拿到連結的人都能查看和修改，請只傳給一起分帳的人。</li>
      </ul>
      <h3>你的權利</h3>
      <p>你可以隨時對自己的資料：</p>
      <ul>
        <li>查看、補充或更正：直接在 app 裡修改。</li>
        <li>取得副本：在「設定」下載資料，或在「匯入與匯出」匯出 CSV。</li>
        <li>停止使用並刪除：在「設定」刪除帳號，未註冊者請使用「清除資料」。</li>
      </ul>
      <p>在 app 裡無法處理的，可以聯絡我們，不收費用。</p>
      <h3>不提供資料的影響</h3>
      <p>註冊需要 Email 和密碼，不提供仍可不註冊直接使用；雲端同步可只用 Passkey，不需提供 Email。自動記帳等功能可以不開，不影響其他功能。</p>
      <h3>保存與刪除</h3>
      <ul>
        <li>不註冊且未開啟雲端同步的帳本不會自動備份。移除 App、清除瀏覽器資料或更換手機前，請先開啟雲端同步或在「設定」備份。</li>
        <li>雲端同步的資料保留至你刪除為止；在「設定」刪除資料時，雲端的帳本、先前版本與 Email 連結會立即刪除。</li>
        <li>註冊的資料會定期備份，備份保留 30 天。</li>
        <li>刪除帳號後，資料會立即移除，備份中的資料於 35 天內清除。你建立的共用分帳本會保留給其他成員。</li>
      </ul>
      <h3>未成年人</h3>
      <p>未滿 18 歲，請先讓家長或監護人看過本頁並同意，再開始使用。</p>
      <h3>使用條款</h3>
      <ul>
        <li>股價、匯率、股利與報稅試算僅供參考，可能延遲或有誤，請以券商、銀行與國稅局的資料為準。本服務不提供投資或稅務建議。</li>
        <li>目前是測試版。我們會盡力維持服務正常，但不保證不中斷或完全沒有錯誤。重要的資料請自行下載備份。</li>
        <li>請保管好自己的密碼與裝置，不要嘗試存取他人的資料或干擾服務。</li>
      </ul>
      <h3>內容更新</h3>
      <p>本頁有變更時，會更新上方日期，並在首頁提醒你。</p>
      <h3>聯絡我們</h3>
      {CONTACT_EMAIL
        ? <p>請來信 <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>。</p>
        : <p>請聯絡分享 Mountney 給你的人，或到 <a href="https://github.com/mountneyy/mountneyy.github.io/issues" target="_blank" rel="noopener noreferrer">GitHub 留言</a>。留言是公開的，請不要貼上個人資料或帳務內容。</p>}
    </div>
  );
  const title = '隱私權政策與使用條款';
  if (standalone) return <Page title={title} onBack={onClose}>{body}</Page>;
  return <Page title={title} onBack={() => back('settings')}>{body}</Page>;
}
