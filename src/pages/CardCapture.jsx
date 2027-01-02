// 刷卡自動記帳：銀行 App 的刷卡推播 → 送到 Mountney → 首頁「待確認」
// iPhone 用捷徑的「收到通知」自動化（iOS 27 起才有）；Android 用 MacroDroid（步驟照官方說明寫，還沒在實機上跑過）
// 沒設定過：介紹 → 一步一頁的設定；設定好：看狀態、管理卡片、排解問題
import { useEffect, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Empty, Field, Icon, Item, Page, Section, Seg, Sheet, Tile, accountIcon, back, go, useAction, useUI } from '../ui/kit.jsx';
import { AccountSheet } from './Accounts.jsx';
import { newToken } from './Inbox.jsx';

/** 捷徑、MacroDroid 畫面上的字：中文（英文），手機語言不同時看得懂 */
const L = ({ zh, en }) => <><b>「{zh}」</b><span className="muted">（{en}）</span></>;
/** 分享版捷徑（裡面沒有任何人的記帳碼） */
export const SHORTCUT_URL = 'https://www.icloud.com/shortcuts/e95ae7f692684b199f19f78b05ed5545';
export const MACRODROID_URL = 'https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid';
/** MacroDroid 要送的內容：第一行記帳碼，後面是通知標題、內文、展開後的內文 */
export const macroBody = (token) => `${token}\n{not_title}\n{notification}\n{not_text_big}`;
export const CARD_LABEL = '刷卡自動記帳';

/** 各家銀行開刷卡推播的位置（2026-12 照各銀行官網的說明）。查不到官方說明的不列，用「其他銀行」 */
export const BANKS = [
  { key: 'cathay', name: '國泰世華', app: 'CUBE', path: ['更多', '一般設定', '推播管理'], turn: '信用卡消費推播' },
  { key: 'esun', name: '玉山', app: '玉山 Wallet', path: ['我的', 'App 設定', '通知設定'], turn: '帳務通知' },
  { key: 'taishin', name: '台新', app: 'Richart Life', path: ['全功能', 'APP 設定', '訊息通知設定'], turn: '推播通知' },
  { key: 'other', name: '其他銀行', app: '銀行 App', path: null, turn: '信用卡消費通知' },
];
const isAndroid = () => /android/i.test(navigator.userAgent);
const when = (iso) => new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const isCard = (a) => !a.hidden && ['credit_card', 'bank', 'e_payment'].includes(a.type);
const keysText = (a) => (a.card_keys ?? []).join('、');

// 設定要在兩個 App 之間切換，網頁可能被系統關掉重開：進度記在這台裝置，設定完就清掉
const KEY = 'ledger.cardSetup';
const loadSetup = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { return {}; } };
const saveSetup = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* 無痕模式 */ } };

/** 設定路徑：更多 › 一般設定 › 推播管理 */
const Path = ({ items }) => <span className="cap-path">{items.map((x, i) => <span key={x}>{i > 0 && <Icon name="chev" />}{x}</span>)}</span>;
const Steps = ({ children, start }) => <ol className="card steps" start={start}>{children}</ol>;

/** 示意圖：銀行通知進來，變成待確認的一筆 */
const Flow = () => (
  <div className="cap-flow" role="img" aria-label="銀行的刷卡通知會變成一筆待確認的紀錄">
    <div className="cap-note"><Tile name="bank" size={36} /><div className="grow"><b>銀行 App</b><span>刷卡通知　NT$120　咖啡店</span></div><small>現在</small></div>
    <Icon name="down" />
    <div className="cap-note"><Tile name="coffee" size={36} /><div className="grow"><b>咖啡店</b><span>信用卡 · 待確認</span></div><b className="num">$120</b><span className="cap-ok">確認</span></div>
  </div>
);

function Copy({ text, label, onCopy }) {
  const { toast } = useUI();
  const [done, setDone] = useState(false);
  // 先複製再存記帳碼：iPhone 只允許在點下去的當下寫剪貼簿
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch { toast('無法複製，請長按選取'); return; }
    if (onCopy && !(await onCopy())) return;
    setDone(true); toast(`已複製${label}`);
  };
  return <button type="button" className="btn small" onClick={copy}>{done ? '✓ 已複製' : `複製${label}`}</button>;
}
const Value = ({ label, text }) => <><div className="kv"><span>{label}</span><code>{text}</code></div><Copy text={text} label={label} /></>;

/** 貼一則通知進來，看能不能解析（不會存） */
function ParseTest() {
  const { backend } = useLedger();
  const [run, busy] = useAction();
  const [text, setText] = useState('');
  const [res, setRes] = useState(undefined);
  return (
    <>
      <Field label="檢測通知格式" hint="內容不會儲存">
        <textarea className="input" rows={3} value={text} placeholder="貼上銀行的刷卡通知內容" onChange={(e) => { setText(e.target.value); setRes(undefined); }} />
      </Field>
      <button type="button" className="btn block" disabled={busy || !text.trim()} onClick={() => run(async () => setRes((await backend.parseCardText(text)) ?? null))}>檢測</button>
      {res === null && <div className="notice warn">無法辨識此通知格式。請將通知截圖（遮蔽卡號）傳給 Mountney 管理者，以便新增支援。</div>}
      {res && <div className="notice">可辨識：{res.currency} {res.amount} · {res.merchant ?? '無店名'} · {res.last4 ? `末四碼 ${res.last4}` : '無末四碼'}</div>}
    </>
  );
}

function TroubleSheet({ os, onClose }) {
  return (
    <Sheet title="疑難排解" onClose={onClose}>
      <div className="form">
        <div className="card cap-qa">
          <b>手機未顯示刷卡通知</b>
          <p>請確認銀行 App 的消費推播，以及手機系統的通知權限皆已開啟。</p>
          <b>有刷卡通知，但未出現在「待確認」</b>
          <p>{os === 'android' ? '請確認 MacroDroid 的巨集已啟用，且電池用量設為「不受限制」。' : '請確認捷徑 App 的自動化已啟用，並設為「立即執行」。此功能需 iOS 27 以上版本。'}</p>
          <b>帳戶顯示「末四碼」而非卡片名稱</b>
          <p>請確認信用卡帳戶已填寫正確的卡號末四碼。</p>
          <b>仍無法使用</b>
          <p>請重新設定，並使用新的記帳碼。</p>
        </div>
        <ParseTest />
      </div>
    </Sheet>
  );
}

// ---------- 設定精靈 ----------
function Setup({ reload }) {
  const { backend, data, actions } = useLedger();
  const { toast } = useUI();
  const [run, busy] = useAction();
  const [st, setSt] = useState(() => ({ step: 0, os: isAndroid() ? 'android' : 'iphone', bank: 'cathay', started: new Date().toISOString(), ...loadSetup() }));
  const put = (v) => setSt((s) => { const n = { ...s, ...v }; saveSetup(n); return n; });
  const [keys, setKeys] = useState({});
  const [adding, setAdding] = useState(false);
  const [others, setOthers] = useState(false);
  const [trouble, setTrouble] = useState(false);
  const bank = BANKS.find((b) => b.key === st.bank) ?? BANKS[0];
  const android = st.os === 'android';

  // 記帳碼先在手機上產生，按複製時才登記（資料庫只存雜湊）
  useEffect(() => { if (!st.token) newToken().then(({ token, hash }) => put({ token, hash })); }, []); // eslint-disable-line
  const register = async () => {
    if (st.saved) return true;
    let row = null;
    const ok = await run(async () => { row = await backend.inboxTokens.add({ token_hash: st.hash, label: CARD_LABEL }); });
    if (ok) put({ saved: row.id });
    return ok;
  };

  // 最後一步：等第一則通知進來
  const [linked, setLinked] = useState(null);
  const last = st.step === 4;
  useEffect(() => {
    if (!last || linked) return undefined;
    let on = true;
    const look = async () => {
      if (document.hidden) return;
      const l = await backend.inboxTokens.list().catch(() => []);
      const hit = l.find((t) => t.last_used_at && (st.saved ? t.id === st.saved : t.label === CARD_LABEL && t.last_used_at > st.started));
      if (on && hit) { setLinked(hit.last_used_at); saveSetup(null); reload(); }
    };
    look(); const h = setInterval(look, 4000); document.addEventListener('visibilitychange', look);
    return () => { on = false; clearInterval(h); document.removeEventListener('visibilitychange', look); };
  }, [last, linked]); // eslint-disable-line

  const cards = data.accounts.filter((a) => isCard(a) && (a.type === 'credit_card' || (a.card_keys ?? []).length || others));
  const moreCards = data.accounts.some((a) => isCard(a) && a.type !== 'credit_card' && !(a.card_keys ?? []).length);
  const saveKeys = async () => {
    for (const a of cards) {
      const v = keys[a.id]; if (v === undefined || v.trim() === keysText(a)) continue;
      const list = [...new Set(v.split(/[、,，\s]+/).map((x) => x.trim()).filter(Boolean))];
      if (/^\d+$/.test(v.trim()) && v.trim().length !== 4) throw new Error(`「${a.name}」請輸入 4 位數字`);
      await actions.updateRow('accounts', a.id, { card_keys: list });
    }
    setKeys({});
  };
  const next = async () => {
    if (st.step === 1 && !(await run(saveKeys))) return;
    put({ step: st.step + 1 }); scrollTo(0, 0);
  };
  const prev = () => { if (st.step === 0) back('cards'); else { put({ step: st.step - 1 }); scrollTo(0, 0); } };
  const noKeys = st.step === 1 && !cards.some((a) => (keys[a.id] ?? keysText(a)).trim());

  const pages = [
    ['開啟銀行 App 通知', 'Mountney 依據銀行 App 的刷卡推播建立紀錄，請先確認通知已開啟。', () => (
      <>
        <div className="chips wrap" role="group" aria-label="銀行">{BANKS.map((b) => <button key={b.key} type="button" className="chip" aria-pressed={bank.key === b.key} onClick={() => put({ bank: b.key })}>{b.name}</button>)}</div>
        <div className="card cap-do">
          <Tile name="bank" size={38} />
          <div><b>於{/^[A-Z]/.test(bank.app) ? ' ' : ''}{bank.app}{/[a-z]$|[A-Z]$/.test(bank.app) ? ' ' : ''}開啟刷卡推播</b>
            {bank.path ? <Path items={bank.path} /> : <p>前往銀行 App 的「通知設定」或「推播設定」。</p>}
            <p>開啟「{bank.turn}」。若可設定通知金額，請設為最低。</p></div>
        </div>
        <div className="card cap-do">
          <Tile name="gear" size={38} />
          <div><b>於手機系統允許通知</b><Path items={['設定', '通知', bank.app]} />
            <p>開啟「允許通知」。</p></div>
        </div>
        <p className="small muted">僅支援銀行 App 推播。簡訊、LINE 與 Email 通知不適用。{bank.key === 'cathay' ? '' : '目前以國泰世華的通知格式驗證，其他銀行若無法辨識，可於設定後使用「檢測通知格式」回報。'}</p>
      </>
    )],
    ['設定卡號末四碼', '用於辨識消費所屬的帳戶。', () => (
      <>
        <div className="list">
          {cards.map((a) => { const v = keys[a.id] ?? keysText(a); return (
            <div key={a.id} className="item"><Tile name={accountIcon(a)} size={38} /><div className="main"><div className="title">{a.name}</div></div>
              <input className="input num cap-last4" aria-label={`${a.name}末四碼`} placeholder="末四碼" inputMode={/[^\d]/.test(v) ? 'text' : 'numeric'} maxLength={/[^\d]/.test(v) ? 60 : 4} value={v} onChange={(e) => setKeys((k) => ({ ...k, [a.id]: e.target.value }))} /></div>); })}
          {!cards.length && <Empty title="尚無信用卡帳戶" />}
        </div>
        <div className="chips wrap">
          <button type="button" className="chip add" onClick={() => setAdding(true)}>＋ 新增信用卡</button>
          {moreCards && !others && <button type="button" className="chip" onClick={() => setOthers(true)}>使用簽帳金融卡</button>}
        </div>
        {adding && <AccountSheet initial={{ type: 'credit_card' }} onClose={() => setAdding(false)} />}
      </>
    )],
    ...(android ? [
      ['設定觸發條件', '使用免費的 MacroDroid 讀取銀行 App 的通知。', () => (
        <>
          <a className="btn primary block" href={MACRODROID_URL} target="_blank" rel="noreferrer">安裝 MacroDroid</a>
          <Steps>
            <li>開啟 MacroDroid，點選 <L zh="新增巨集" en="Add Macro" />。</li>
            <li>點選紅色 <L zh="觸發器" en="Triggers" /> 的 <b>＋</b>，搜尋 <b>notification</b>，選擇 <L zh="通知" en="Notification" />。</li>
            <li>選擇 <L zh="收到通知" en="Notification Received" /> → <L zh="選擇應用程式" en="Select Application(s)" /> → 勾選「{bank.app}」→ <L zh="任何內容" en="Any Content" />。</li>
            <li>出現「通知存取權」時，允許 MacroDroid 存取後返回。</li>
          </Steps>
        </>
      )],
      ['設定傳送動作', '將通知傳送至 Mountney。', () => (
        <Steps>
          <li>點選藍色 <L zh="動作" en="Actions" /> 的 <b>＋</b>，搜尋 <b>http</b>，選擇 <L zh="HTTP 請求" en="HTTP Request" />。</li>
          <li>方法（Method）選擇 <b>POST</b>，網址（URL）貼上：<Value label="網址" text={backend.cardTextUrl} /></li>
          <li>切換至 <L zh="標頭參數" en="Header Params" />，點選 <b>＋</b>，名稱填入 <code>apikey</code>，值貼上：<Value label="金鑰" text={backend.inboxKey} /></li>
          <li>切換至 <L zh="內容主體" en="Content Body" />，類型（Content Type）選擇 <b>text/plain</b>，內容貼上：
            {st.token && <><pre className="code" style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{macroBody(st.token)}</pre><Copy text={macroBody(st.token)} label="內容" onCopy={register} /></>}</li>
          <li>點選 <b>✓</b> 儲存，將巨集命名為 Mountney 並啟用。</li>
          <li>前往手機的 <Path items={['設定', '應用程式', 'MacroDroid', '電池']} />，選擇 <L zh="不受限制" en="Unrestricted" />，避免背景執行被系統中止。</li>
        </Steps>
      )],
    ] : [
      ['加入捷徑', '透過 iPhone 內建的「捷徑」App 接收通知。', () => (
        <>
          <div className="card cap-do"><i className="cap-n">1</i><div><b>複製記帳碼</b><p>用於識別你的帳號，請勿提供給他人。</p>{st.token && <Copy text={st.token} label="記帳碼" onCopy={register} />}</div></div>
          <div className="card cap-do"><i className="cap-n">2</i><div><b>加入捷徑</b><p>開啟後點選「加入捷徑」。</p><a className="btn small" href={SHORTCUT_URL} target="_blank" rel="noreferrer">開啟捷徑</a></div></div>
          <div className="card cap-do"><i className="cap-n">3</i><div><b>貼上記帳碼</b>
            <p>在捷徑 App 開啟「Mountney 刷卡自動記帳捷徑」，點選網址旁藍色圓圈的 <b>⌄</b> 展開選項。</p>
            <p>點選 <b>token</b> 右側的「文字」（Text），貼上記帳碼。</p></div></div>
          <details className="card small"><summary>無法加入捷徑？改為手動建立</summary><Manual bank={bank} token={st.token} register={register} /></details>
        </>
      )],
      ['啟用自動化', `設定收到${bank.app === '銀行 App' ? '銀行' : ` ${bank.app} `}通知時自動執行。`, () => (
        <>
          <div className="card cap-do"><i className="cap-n">1</i><div><b>選擇銀行 App</b><p>在捷徑上方點選藍色的 <b>App</b>，選擇「{bank.app}」，再點選「完成」。</p></div></div>
          <div className="card cap-do"><i className="cap-n">2</i><div><b>開啟自動化</b><Path items={['捷徑 App', '自動化']} /><p>點選剛才加入的項目，將其開啟。</p></div></div>
          <div className="card cap-do"><i className="cap-n">3</i><div><b>設為立即執行</b><p>選擇 <L zh="立即執行" en="Run Immediately" />，刷卡後即不需手動確認。</p></div></div>
        </>
      )],
    ]),
    ['確認連線', '下次刷卡後，通知會自動出現在首頁「待確認」。', () => (
      <>
        <div className={`card cap-wait ${linked ? 'ok' : ''}`} role="status">
          <span className="cap-dot">{linked ? <Icon name="check" /> : <i />}</span>
          <b>{linked ? '設定完成' : '等待第一則通知'}</b>
          <p>{linked ? `已於 ${when(linked)} 收到通知` : '收到後會在此顯示。你可以先離開此頁，不影響運作。'}</p>
        </div>
        {!linked && android && <p className="small muted">可在 MacroDroid 長按 HTTP 動作並選擇 <L zh="測試動作" en="Test Action" />，立即測試連線。</p>}
        {!linked && <button type="button" className="btn block" onClick={() => setTrouble(true)}>疑難排解</button>}
      </>
    )],
  ];
  const [title, desc, body] = pages[Math.min(st.step, 4)];
  return (
    <Page title="刷卡自動記帳" onBack={prev} right={<button type="button" className="link" onClick={() => back('cards')}>關閉</button>}>
      <div className="wiz">
        <div className="wiz-bar" role="progressbar" aria-label={`步驟 ${st.step + 1}，共 5 步`} aria-valuenow={st.step + 1} aria-valuemin={1} aria-valuemax={5}>{pages.map((p, i) => <i key={p[0]} className={i <= st.step ? 'on' : ''} />)}</div>
        {!linked && <div><small className="muted">步驟 {st.step + 1}／5</small><h2 className="wiz-h">{title}</h2>{desc && <p className="wiz-p">{desc}</p>}</div>}
        {st.step === 0 && <Seg label="手機系統" value={st.os} onChange={(v) => put({ os: v })} options={[{ value: 'iphone', label: 'iPhone' }, { value: 'android', label: 'Android' }]} />}
        {body()}
      </div>
      <div className="wiz-foot">
        {st.step > 0 && !linked && <button type="button" className="btn" onClick={prev}>上一步</button>}
        {last
          ? <button type="button" className="btn primary grow" onClick={() => { if (linked) go('home'); else { toast('設定已儲存'); back('cards'); } }}>{linked ? '前往首頁' : '完成'}</button>
          : <button type="button" className="btn primary grow" disabled={busy || noKeys} onClick={next}>下一步</button>}
      </div>
      {trouble && <TroubleSheet os={st.os} onClose={() => setTrouble(false)} />}
    </Page>
  );
}

/** iPhone：分享的捷徑加不進去時，自己一步一步建 */
function Manual({ bank, token, register }) {
  const { backend } = useLedger();
  return (
    <>
      <b className="cap-sub">建立自動化</b>
      <ol className="steps">
        <li>開啟 <L zh="捷徑" en="Shortcuts" /> App，點選下方 <L zh="自動化" en="Automation" />。</li>
        <li>點選右上角 <b>＋</b>，選擇 <L zh="通知" en="Notification" />。</li>
        <li>點選 <L zh="App" en="App" /> 旁的 <L zh="選擇" en="Choose" />，選擇「{bank.app}」，點選 <L zh="完成" en="Done" />。文字篩選請留空，行銷與驗證碼通知會自動略過。</li>
        <li>選擇 <L zh="立即執行" en="Run Immediately" />，點選 <L zh="下一步" en="Next" />。</li>
        <li>選擇 <L zh="新增空白自動化" en="New Blank Automation" />。</li>
      </ol>
      <b className="cap-sub">新增傳送動作</b>
      <ol className="steps" start={6}>
        <li>點選 <L zh="新增動作" en="Add Action" />，搜尋 <b>URL</b>，選擇 <L zh="取得 URL 內容" en="Get Contents of URL" />。</li>
        <li>點選藍色的 <b>URL</b>，貼上：<Value label="網址" text={backend.cardUrl} /></li>
        <li>點選 <b>⌄</b> 展開選項，<L zh="方法" en="Method" /> 改為 <b>POST</b>。</li>
        <li><L zh="標頭" en="Headers" /> → <L zh="新增標頭" en="Add new header" />，<L zh="鍵" en="Key" /> 填入 <code>apikey</code>，<L zh="文字" en="Text" /> 貼上：<Value label="金鑰" text={backend.inboxKey} /></li>
        <li><L zh="要求本文" en="Request Body" /> 選擇 <b>JSON</b>。</li>
        <li><L zh="新增欄位" en="Add new field" /> → <L zh="文字" en="Text" />，鍵填入 <code>token</code>，值貼上記帳碼：<br />{token && <Copy text={token} label="記帳碼" onCopy={register} />}</li>
        <li><L zh="新增欄位" en="Add new field" /> → <L zh="字典" en="Dictionary" />，鍵填入 <code>item</code>。</li>
        <li>開啟 item，新增兩個 <L zh="文字" en="Text" /> 欄位：
          <ul>
            <li>鍵 <code>via</code>，值 <code>notify</code></li>
            <li>鍵 <code>text</code>，值選擇變數 <L zh="捷徑輸入" en="Shortcut Input" />，再點選該變數並選擇 <L zh="內文" en="Body" /></li>
          </ul></li>
        <li>點選 <L zh="完成" en="Done" />。</li>
      </ol>
    </>
  );
}

// ---------- 介紹／狀態 ----------
export default function CardCapture({ arg }) {
  const { backend, user, data } = useLedger();
  const { confirm } = useUI();
  const [run, busy] = useAction();
  const [tokens, setTokens] = useState(null);
  const [edit, setEdit] = useState(null);
  const [trouble, setTrouble] = useState(false);
  const api = !user.demo && backend.inboxTokens;
  const load = useRef(null);
  load.current = () => (api ? api.list().then((l) => setTokens(l.filter((t) => t.label === CARD_LABEL))).catch(() => setTokens([])) : setTokens([]));
  useEffect(() => { load.current(); }, [api, arg]); // eslint-disable-line

  if (arg === 'setup' && api) return <Setup reload={() => load.current()} />;
  const mine = tokens ?? [];
  const lastUsed = mine.map((t) => t.last_used_at).filter(Boolean).sort().at(-1);
  const quiet = lastUsed && Date.now() - Date.parse(lastUsed) > 14 * 864e5;
  const start = (fresh) => { if (fresh) saveSetup(null); go('cards', 'setup'); };
  const off = async () => {
    if (!(await confirm('停用刷卡自動記帳？停用後將不再接收銀行通知，既有紀錄會保留。', { ok: '停用', danger: true }))) return;
    await run(async () => { for (const t of mine) await api.remove(t.id); saveSetup(null); setTokens([]); }, '已停用');
  };
  const cards = data.accounts.filter((a) => isCard(a) && (a.type === 'credit_card' || (a.card_keys ?? []).length));

  return (
    <Page title="刷卡自動記帳" onBack={() => back('settings')}>
      {api && tokens == null ? <p className="center muted">載入中…</p> : lastUsed ? (
        <>
          <div className={`card cap-state ${quiet ? 'warn' : ''}`}><span className="cap-dot"><Icon name={quiet ? 'bell' : 'check'} /></span>
            <div><b>{quiet ? '近期未收到通知' : '運作中'}</b><p>最近一次收到通知：{when(lastUsed)}</p></div></div>
          <Section title="卡號末四碼"><div className="list">{cards.map((a) => <Item key={a.id} left={<Tile name={accountIcon(a)} />} title={a.name} value={<span className="small muted">{keysText(a) || '未設定'}</span>} onClick={() => setEdit(a)} />)}</div></Section>
          <Section title="管理"><div className="list">
            <Item left={<Tile name="phone" />} title="重新設定" sub="更換手機、新增銀行" onClick={() => start(true)} />
            <Item left={<Tile name="search" />} title="疑難排解" onClick={() => setTrouble(true)} />
          </div></Section>
          <button type="button" className="btn danger block" disabled={busy} onClick={off}>停用</button>
        </>
      ) : (
        <>
          <Flow />
          <div className="cap-lead"><h2 className="wiz-h">刷卡後自動建立紀錄</h2><p className="wiz-p">銀行 App 的刷卡通知會自動加入首頁「待確認」，確認後即完成記帳。</p></div>
          <div className="card cap-req">
            <b>使用條件</b>
            <ul><li>已開啟銀行 App 的刷卡消費通知</li><li>iPhone 需 iOS 27 以上；Android 需安裝免費的 MacroDroid</li></ul>
          </div>
          {api ? <button type="button" className="btn primary block" onClick={() => start(false)}>{mine.length ? '繼續設定' : '開始設定'}</button>
            : <div className="notice">登入後即可使用此功能。</div>}
          {mine.length > 0 && <button type="button" className="btn block" onClick={() => setTrouble(true)}>疑難排解</button>}
        </>
      )}
      {edit && <AccountSheet original={edit} onClose={() => setEdit(null)} />}
      {trouble && <TroubleSheet os={isAndroid() ? 'android' : 'iphone'} onClose={() => setTrouble(false)} />}
    </Page>
  );
}
