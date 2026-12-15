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
      <div className="card small">
        設定好之後，刷卡時銀行 App 跳出的推播會自動送進 Mountney，出現在首頁「待確認」，看一下按「確認」就記好了。
        只要設定一次，大約 3 分鐘。需要 iPhone 和銀行的 App，並且開啟銀行 App 的刷卡推播通知。
      </div>

      <Section title="步驟 1：告訴 Mountney 哪張卡是哪個帳戶">
        <div className="list">
          {cards.map((a) => (
            <button key={a.id} type="button" className="item" onClick={() => go('account', a.id)}>
              <div className="main"><div className="title">{a.name}</div>
                <div className="sub">{(a.card_keys ?? []).length ? `卡號末四碼：${a.card_keys.join('、')}` : '還沒填卡號末四碼'}</div></div>
            </button>
          ))}
        </div>
        <p className="small muted" style={{ margin: '6px 4px 0' }}>
          點信用卡帳戶 → 右上角「修改」→「刷卡自動記帳」填卡號末四碼。推播裡的末四碼對得上，就會自動選這個帳戶。沒有信用卡帳戶的話先到「帳戶」新增。
        </p>
      </Section>

      <Section title="步驟 2：產生你的記帳碼">
        {fresh ? (
          <div className="card form token-card">
            <code className="token">{fresh}</code>
            <div className="small muted">只會顯示這一次。先按下面複製，下一步加入捷徑時要貼上。</div>
            <button className="btn primary" onClick={() => copy(fresh, '已複製記帳碼')}>複製記帳碼</button>
          </div>
        ) : (
          <>
            <p className="small muted" style={{ margin: '0 4px 8px' }}>
              記帳碼就像這個捷徑的密碼，捷徑靠它知道要記到你的帳上。{count > 0 ? `你已經有 ${count} 組，忘記的話再產生一組新的就好。` : ''}
            </p>
            <button className="btn primary block" disabled={busy} onClick={create}>產生記帳碼</button>
          </>
        )}
      </Section>

      <Section title="步驟 3：加入捷徑">
        <a className="btn primary block" href={SHORTCUT_URL} target="_blank" rel="noreferrer">加入「Mountney 刷卡自動記帳」捷徑</a>
        <ol className="card steps" style={{ marginTop: 8 }}>
          <li>點上面的按鈕，會打開 <L zh="捷徑" en="Shortcuts" /> App，按 <L zh="加入捷徑" en="Add Shortcut" />。</li>
          <li>它會問「請貼上 Mountney 給你的記帳碼」，長按輸入框 → <L zh="貼上" en="Paste" />（步驟 2 已經複製好了），按 <L zh="加入" en="Add" />。</li>
          <li>打開剛加入的捷徑，最上面有一塊「收到通知時」<span className="muted">（When I receive a notification from App）</span>，點藍色的 <b>App</b>，選你的銀行 App（例如國泰世華的 <b>CUBE</b>），按 <L zh="完成" en="Done" />。</li>
          <li>如果有出現 <L zh="立即執行" en="Run Immediately" /> 的選項就選它（不要選「執行前先確認」）。按右上角 <L zh="完成" en="Done" />。</li>
        </ol>
        <p className="small muted" style={{ margin: '6px 4px 0' }}>
          加入時沒有問記帳碼的話：打開捷徑，點 <b>token</b> 右邊的欄位，貼上記帳碼。
        </p>
        <details className="card small" style={{ marginTop: 8 }}>
          <summary>按鈕打不開、或捷徑裡沒有「收到通知時」：改用手動建立</summary>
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

      <Section title="步驟 4：試一次">
        <div className="card small" style={{ display: 'grid', gap: 6 }}>
          <div>用這張卡刷一筆小額（或用 LINE Pay 綁這張卡付款），銀行推播跳出後回到 Mountney 首頁，「待確認」會多一筆。</div>
          <div><b>沒出現的話檢查：</b></div>
          <ul style={{ paddingLeft: 18, margin: 0, display: 'grid', gap: 4 }}>
            <li>捷徑裡「收到通知時」選的是你的銀行 App，而且是「立即執行」。</li>
            <li>銀行 App 的刷卡推播有開（iPhone 設定 → 通知 → 銀行 App → 允許通知）。</li>
            <li>記帳碼有沒有貼完整（前後不能有空白）。忘記或貼錯就回步驟 2 產生新的一組，再貼到捷徑的 token 欄位。</li>
            <li>text 的值要選「內文」（Body），不是「標題」或整個捷徑輸入。</li>
          </ul>
          <div className="muted">目前確定可以用的是國泰世華 CUBE。其他銀行推播裡有「刷卡」或「消費」和金額的大多也可以，不行的話把推播截圖（卡號、金額可以塗掉）給開發者。</div>
        </div>
      </Section>
    </Page>
  );
}
