// 刷卡自動記帳：銀行 App 的刷卡推播（iPhone 捷徑「收到通知」自動化）→ 送到 Mountney → 首頁「待確認」
// 教學寫得很細：每個捷徑裡的選項都標中文和英文（手機語言不同時看得懂）
import { useEffect, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Page, Section, back, go, useAction, useUI } from '../ui/kit.jsx';
import { newToken } from './Inbox.jsx';

/** 捷徑畫面上的字：中文（英文） */
const L = ({ zh, en }) => <><b>「{zh}」</b><span className="muted">（{en}）</span></>;
/** 分享版捷徑（記帳碼用匯入問題填，裡面沒有任何人的記帳碼） */
export const SHORTCUT_URL = 'https://www.icloud.com/shortcuts/e95ae7f692684b199f19f78b05ed5545';

export default function CardCapture() {
  const { backend, user, data } = useLedger();
  const { toast } = useUI();
  const [run, busy] = useAction();
  const [fresh, setFresh] = useState(null);
  const [count, setCount] = useState(null);
  const api = backend.inboxTokens;
  useEffect(() => { if (api) api.list().then((l) => setCount(l.length)).catch(() => setCount(0)); }, [api]);

  if (user.demo || !api) {
    return <Page title="刷卡自動記帳" onBack={() => back('more')}><div className="card">試用模式不能用，登入後再設定。</div></Page>;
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
    <Page title="刷卡自動記帳" onBack={() => back('more')}>
      <div className="card small">刷卡後銀行跳通知，Mountney 首頁「待確認」就會多一筆，按確認就記好。</div>

      <Section title="1. 填卡號末四碼">
        <div className="list">
          {cards.map((a) => (
            <button key={a.id} type="button" className="item" onClick={() => go('account', a.id)}>
              <div className="main"><div className="title">{a.name}</div>
                <div className="sub">{(a.card_keys ?? []).length ? `末四碼 ${a.card_keys.join('、')}` : '還沒填，點進去填'}</div></div>
            </button>
          ))}
        </div>
      </Section>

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

      <Section title="3. 加入捷徑">
        <a className="btn primary block" href={SHORTCUT_URL} target="_blank" rel="noreferrer">加入捷徑</a>
        <ol className="card steps" style={{ marginTop: 8 }}>
          <li>按上面的按鈕，捷徑 App 打開後按 <b>加入捷徑</b>。</li>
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
    </Page>
  );
}
