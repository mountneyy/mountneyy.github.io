// 刷卡自動記帳：銀行 App 的刷卡推播 → 送到 Mountney → 首頁「待確認」
// iPhone 用捷徑的「收到通知」自動化；Android 用 MacroDroid（Android 的步驟照官方說明寫，還沒在實機上跑過）
// 教學寫得很細：每個捷徑裡的選項都標中文和英文（手機語言不同時看得懂）
import { useEffect, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Page, Section, Seg, back, useAction, useUI } from '../ui/kit.jsx';
import { AccountSheet } from './Accounts.jsx';
import { newToken } from './Inbox.jsx';

/** 捷徑畫面上的字：中文（英文） */
const L = ({ zh, en }) => <><b>「{zh}」</b><span className="muted">（{en}）</span></>;
/** 分享版捷徑（記帳碼用匯入問題填，裡面沒有任何人的記帳碼） */
export const SHORTCUT_URL = 'https://www.icloud.com/shortcuts/e95ae7f692684b199f19f78b05ed5545';

export const MACRODROID_URL = 'https://play.google.com/store/apps/details?id=com.arlosoft.macrodroid';
/** MacroDroid 要送的內容：第一行記帳碼，後面是通知標題、內文、展開後的內文 */
export const macroBody = (token) => `${token}\n{not_title}\n{notification}\n{not_text_big}`;
const isAndroid = () => /android/i.test(navigator.userAgent);
const when = (iso) => new Date(iso).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function AndroidSteps({ backend, fresh, Copy }) {
  const [run, busy] = useAction();
  const [text, setText] = useState('');
  const [res, setRes] = useState(undefined);
  const [last, setLast] = useState(undefined);
  const check = () => run(async () => {
    const used = (await backend.inboxTokens.list()).map((t) => t.last_used_at).filter(Boolean).sort();
    setLast(used.at(-1) ?? null);
  });
  const parse = () => run(async () => setRes((await backend.parseCardText(text)) ?? null));
  return (
    <>
      <Section title="3. 設定 MacroDroid">
        <a className="btn primary block" href={MACRODROID_URL} target="_blank" rel="noreferrer">安裝 MacroDroid（免費）</a>
        <div className="small" style={{ margin: '12px 4px 4px' }}><b>A. 選銀行 App</b></div>
        <ol className="card steps">
          <li>打開 MacroDroid，點 <L zh="新增巨集" en="Add Macro" />。</li>
          <li>點紅色 <L zh="觸發器" en="Triggers" /> 的 <b>＋</b>，搜尋 <b>notification</b>，選 <L zh="通知" en="Notification" />。</li>
          <li>選 <L zh="收到通知" en="Notification Received" /> → <L zh="選擇應用程式" en="Select Application(s)" /> → 勾你的銀行 App → <L zh="任何內容" en="Any Content" />。</li>
          <li>跳出「通知存取權」時，把 MacroDroid 打開，再按返回。</li>
        </ol>
        <div className="small" style={{ margin: '12px 4px 4px' }}><b>B. 送到 Mountney</b></div>
        <ol className="card steps" start={5}>
          <li>點藍色 <L zh="動作" en="Actions" /> 的 <b>＋</b>，搜尋 <b>http</b>，選 <L zh="HTTP 請求" en="HTTP Request" />。</li>
          <li>方法（Method）選 <b>POST</b>，網址（URL）貼上：
            <div className="kv"><span>網址</span><code>{backend.cardTextUrl}</code></div>
            <Copy text={backend.cardTextUrl} label="網址" /></li>
          <li>切到 <L zh="標頭參數" en="Header Params" />，按 <b>＋</b>：名稱填 <code>apikey</code>，值貼上：
            <div className="kv"><span>apikey</span><code style={{ fontSize: 11 }}>{backend.inboxKey}</code></div>
            <Copy text={backend.inboxKey} label=" apikey" /></li>
          <li>切到 <L zh="內容主體" en="Content Body" />，類型（Content Type）選 <b>text/plain</b>，內容貼上：
            {fresh ? <><pre className="code" style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{macroBody(fresh)}</pre><Copy text={macroBody(fresh)} label="內容" /></>
              : <div className="small muted">先按上面的「產生記帳碼」，這裡就會出現要貼的內容。</div>}</li>
          <li>按 <b>✓</b> 存好，巨集取名 Mountney，再存檔，確認開關是開的。</li>
        </ol>
        <div className="small" style={{ margin: '12px 4px 4px' }}><b>C. 不要讓手機把它關掉</b></div>
        <div className="card small">手機「設定 › 應用程式 › MacroDroid › 電池」選 <b>不受限制</b>（Unrestricted）。沒改的話，過一陣子可能就收不到。</div>
      </Section>

      <Section title="4. 試試看">
        <ol className="card steps">
          <li>在 MacroDroid 長按剛剛的 HTTP 動作，選 <L zh="測試動作" en="Test Action" />。</li>
          <li>回來按下面的按鈕，時間是剛剛就代表連上了。
            <div className="row-flex" style={{ gap: 8, marginTop: 6 }}>
              <button type="button" className="btn small" disabled={busy} onClick={check}>檢查連線</button>
              {last !== undefined && <span className="small">{last ? `上次收到：${when(last)}` : '還沒收到過'}</span>}
            </div></li>
          <li>刷一筆，看首頁「待確認」。</li>
        </ol>
        <details className="card small" style={{ marginTop: 8 }}>
          <summary>連上了，但刷卡沒進來？</summary>
          <p>把銀行的刷卡通知貼進來，看抓不抓得到。這裡不會存。</p>
          <textarea className="input" rows={3} value={text} aria-label="刷卡通知內容" onChange={(e) => { setText(e.target.value); setRes(undefined); }} style={{ width: '100%' }} />
          <button type="button" className="btn small" style={{ marginTop: 8 }} disabled={busy || !text.trim()} onClick={parse}>試試看</button>
          {res === null && <p>抓不到。把這則通知截圖（遮掉卡號）傳給 Mountney 的管理者。</p>}
          {res && <p>抓得到：{res.currency} {res.amount}・{res.merchant ?? '沒有店名'}・{res.last4 ? `末四碼 ${res.last4}` : '沒有末四碼'}</p>}
        </details>
      </Section>
    </>
  );
}

export default function CardCapture() {
  const [os, setOs] = useState(() => (isAndroid() ? 'android' : 'iphone'));
  const { backend, user, data } = useLedger();
  const { toast } = useUI();
  const [run, busy] = useAction();
  const [fresh, setFresh] = useState(null);
  const [count, setCount] = useState(null);
  const [edit, setEdit] = useState(null);
  const api = backend.inboxTokens;
  useEffect(() => { if (api) api.list().then((l) => setCount(l.length)).catch(() => setCount(0)); }, [api]);

  if (user.demo || !api) {
    return <Page title="刷卡自動記帳" onBack={() => back('auto')}><div className="card">這個功能要登入才能用。</div></Page>;
  }
  const copy = async (text, what = '已複製') => {
    try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('複製失敗，請長按選取'); }
  };
  async function create() {
    await run(async () => {
      const { token, hash } = await newToken();
      await api.add({ token_hash: hash, label: '刷卡自動記帳' });
      setFresh(token); setCount((n) => (n ?? 0) + 1);
    });
  }
  const cards = data.accounts.filter((a) => !a.hidden && ['credit_card', 'bank', 'e_payment'].includes(a.type));
  const Copy = ({ text, label }) => <button type="button" className="btn small" onClick={() => copy(text, `已複製${label}`)}>複製{label}</button>;

  return (
    <Page title="刷卡自動記帳" onBack={() => back('auto')}>
      <div className="card small">刷卡後，銀行的通知會自動變成首頁「待確認」的一筆，按「記好」就好。做一次，以後都不用再設定。</div>
      <Seg label="手機" value={os} onChange={setOs} options={[{ value: 'iphone', label: 'iPhone' }, { value: 'android', label: 'Android' }]} />

      <Section title="1. 填卡號末四碼">
        <div className="list">
          {cards.map((a) => (
            <button key={a.id} type="button" className="item" onClick={() => setEdit(a)}>
              <div className="main"><div className="title">{a.name}</div>
                <div className="sub">{(a.card_keys ?? []).length ? `末四碼 ${a.card_keys.join('、')}` : '還沒填'}</div></div>
              <b className="small" style={{ color: 'var(--accent)' }}>{(a.card_keys ?? []).length ? '改' : '填'}</b>
            </button>
          ))}
        </div>
      </Section>

      {edit && <AccountSheet original={edit} onClose={() => setEdit(null)} />}

      <Section title="2. 複製記帳碼">
        {fresh ? (
          <div className="card form token-card">
            <code className="token">{fresh}</code>
            <button className="btn primary" onClick={() => copy(fresh, '已複製記帳碼')}>複製記帳碼</button>
          </div>
        ) : (
          <button className="btn primary block" disabled={busy} onClick={create}>產生記帳碼</button>
        )}
      </Section>

      {os === 'android' ? <AndroidSteps backend={backend} fresh={fresh} Copy={Copy} /> : (<>
      <Section title="3. 加入捷徑">
        <a className="btn primary block" href={SHORTCUT_URL} target="_blank" rel="noreferrer">加入捷徑</a>
        <ol className="card steps" style={{ marginTop: 8 }}>
          <li>按上面的「加入捷徑」，捷徑 App 打開後再按 <b>加入捷徑</b>。</li>
          <li>在捷徑 App 點開 <b>Mountney 刷卡自動記帳捷徑</b>。</li>
          <li>點網址旁邊藍色圓圈裡的 <b>⌄</b> 展開，下面會出現 <b>token</b>。</li>
          <li>點 token 右邊灰色的「文字」（Text），貼上記帳碼。</li>
          <li>點上面藍色的 <b>App</b>，選你的銀行 App，按完成。</li>
          <li>回到捷徑 App，點最下面的 <b>自動化</b>（Automation），點剛剛那個自動化，把它<b>打開</b>，選 <b>立即執行</b>（Run Immediately）。</li>
        </ol>
        <details className="card small" style={{ marginTop: 8 }}>
          <summary>加不進去？改用手動設定</summary>
      <div className="small" style={{ margin: '10px 4px 4px' }}><b>A. 建立自動化</b></div>
        <ol className="card steps">
          <li>打開 iPhone 內建的 <L zh="捷徑" en="Shortcuts" /> App，點最下面的 <L zh="自動化" en="Automation" />。</li>
          <li>點右上角的 <b>＋</b>，往下找到 <L zh="通知" en="Notification" /> 點進去。</li>
          <li>點 <L zh="App" en="App" /> 旁邊的 <L zh="選擇" en="Choose" />，選你的銀行 App（例如國泰世華的 <b>CUBE</b>），按 <L zh="完成" en="Done" />。<br />
            <span className="small muted">下面的文字篩選不要填，留空就好（行銷、驗證碼這類推播 Mountney 會自己略過）。</span></li>
          <li>下方選 <L zh="立即執行" en="Run Immediately" />（不要選「執行前先確認」），<L zh="執行時通知" en="Notify When Run" /> 可以關掉。按右上角 <L zh="下一步" en="Next" />。</li>
          <li>選 <L zh="新增空白自動化" en="New Blank Automation" />。</li>
        </ol>

      <div className="small" style={{ margin: '10px 4px 4px' }}><b>B. 加上「送到 Mountney」的動作</b></div>
        <ol className="card steps" start={6}>
          <li>點 <L zh="新增動作" en="Add Action" />，上方搜尋框打 <b>URL</b>，選 <L zh="取得 URL 內容" en="Get Contents of URL" />。</li>
          <li>點動作裡藍色的 <b>URL</b> 字樣，貼上這個網址：
            <div className="kv"><span>網址</span><code>{backend.cardUrl}</code></div>
            <Copy text={backend.cardUrl} label="網址" /></li>
          <li>點動作右邊的 <b>⌄</b> 或 <L zh="顯示更多" en="Show More" /> 展開設定：
            <ul style={{ paddingLeft: 18, margin: '6px 0', display: 'grid', gap: 6 }}>
              <li><L zh="方法" en="Method" /> 從 GET 改成 <b>POST</b>。</li>
              <li><L zh="標頭" en="Headers" /> → <L zh="新增標頭" en="Add new header" />：<br />
                <L zh="鍵" en="Key" /> 填 <code>apikey</code>，<L zh="文字" en="Text" /> 貼上：
                <div className="kv"><span>apikey</span><code style={{ fontSize: 11 }}>{backend.inboxKey}</code></div>
                <Copy text={backend.inboxKey} label=" apikey" /></li>
              <li><L zh="要求本文" en="Request Body" /> 選 <b>JSON</b>。</li>
            </ul>
          </li>
          <li>在 JSON 下面點 <L zh="新增欄位" en="Add new field" /> → 選 <L zh="文字" en="Text" />：<br />
            <L zh="鍵" en="Key" /> 填 <code>token</code>，值貼上步驟 2 的記帳碼。</li>
          <li>再點一次 <L zh="新增欄位" en="Add new field" /> → 這次選 <L zh="字典" en="Dictionary" />，<L zh="鍵" en="Key" /> 填 <code>item</code>。</li>
          <li>點進剛剛的 item（字典）裡面，加兩個 <L zh="文字" en="Text" /> 欄位：
            <ul style={{ paddingLeft: 18, margin: '6px 0', display: 'grid', gap: 6 }}>
              <li>鍵 <code>via</code>，值填 <code>notify</code></li>
              <li>鍵 <code>text</code>，值：點值的欄位，鍵盤上方會出現變數列，點 <L zh="捷徑輸入" en="Shortcut Input" />；
                再點一下變成藍色的「捷徑輸入」，在選單裡選 <L zh="內文" en="Body" />。</li>
            </ul>
          </li>
          <li>按右上角 <L zh="完成" en="Done" />。</li>
        </ol>
        <p className="small muted" style={{ margin: '6px 4px 0' }}>
          弄完 item 裡面會是：via = notify、text = 捷徑輸入的內文。外面是：token = 你的記帳碼。
        </p>

        </details>
      </Section>

      <Section title="4. 刷一筆試試">
        <div className="card small">刷卡後回首頁看「待確認」。沒出現的話：確認銀行 App 通知有開、記帳碼有貼對（貼錯就重新產生一組）。</div>
      </Section>
      </>)}
    </Page>
  );
}
