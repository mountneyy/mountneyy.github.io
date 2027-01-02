// iPhone 捷徑：跟 Siri 說「記一筆」，不用打開 App 就記好（對不到分類的進「待確認」）
import { useEffect, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Page, Section, back, useAction, useUI } from '../ui/kit.jsx';

/** 產生一組新的記帳碼：亂數 32 bytes（base64url），資料庫只存 sha256 */
export async function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const token = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { token, hash };
}

const when = (iso) => (iso ? new Date(iso).toLocaleString('zh-TW', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '尚未使用');

export default function Inbox() {
  const { backend, user } = useLedger();
  const { toast, confirm } = useUI();
  const [run, busy] = useAction();
  const [tokens, setTokens] = useState(null);
  const [fresh, setFresh] = useState(null); // { token, label }：剛產生的，只顯示這一次
  const api = backend.inboxTokens;

  useEffect(() => { if (api) api.list().then(setTokens).catch(() => setTokens([])); }, [api]);

  if (user.demo || !api) {
    return <Page title="iPhone 捷徑" onBack={() => back('settings')}><div className="card">登入後即可使用此功能。</div></Page>;
  }

  async function create(label) {
    await run(async () => {
      const { token, hash } = await newToken();
      const row = await api.add({ token_hash: hash, label });
      setTokens((l) => [...(l ?? []), row]);
      setFresh({ token, label });
    });
  }
  async function remove(t) {
    if (!(await confirm(`停用「${t.label || '記帳碼'}」？使用此記帳碼的捷徑將無法運作。`, { ok: '停用', danger: true }))) return;
    await run(async () => { await api.remove(t.id); setTokens((l) => l.filter((x) => x.id !== t.id)); }, '已停用');
  }
  const copy = async (text, what = '已複製') => {
    try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('無法複製，請手動選取'); }
  };
  const body = JSON.stringify({ token: fresh?.token ?? '記帳碼', item: { amount: '金額', category: '分類', note: '備註' } });

  return (
    <Page title="iPhone 捷徑" onBack={() => back('settings')}>
      <Section title="功能說明">
        <div className="card small">
          對 Siri 說「<b>記一筆</b>」，輸入金額並選擇分類即可記帳，無需開啟 App。無法對應分類時，會列入首頁「待確認」。
        </div>
      </Section>
      <Section title="1. 取得記帳碼">
        {fresh && (
          <div className="card form token-card">
            <code className="token">{fresh.token}</code>
            <div className="small muted">記帳碼僅顯示一次，請勿提供給他人。若外洩，可於下方停用。</div>
            <button className="btn primary" onClick={() => copy(fresh.token, '已複製記帳碼')}>複製記帳碼</button>
          </div>
        )}
        {!fresh && <button className="btn primary block" disabled={busy} onClick={() => create('iPhone 捷徑')}>產生記帳碼</button>}
      </Section>
      <Section title="2. 建立捷徑">
        <ol className="card steps">
          <li>開啟「捷徑」App，點選右上角 <b>＋</b>，命名為「記一筆」。</li>
          <li>加入「<b>要求輸入</b>」，類型選擇「數字」，提示輸入「金額」。</li>
          <li>加入「<b>從清單中選擇</b>」，清單填入常用分類，例如「早餐」「交通」，或以「飲食-午餐」指定子分類。</li>
          <li>加入「<b>取得 URL 內容</b>」並設定：
            <div className="kv"><span>URL</span><code onClick={() => copy(backend.inboxUrl)}>{backend.inboxUrl}</code></div>
            <div className="kv"><span>方法</span><code>POST</code></div>
            <div className="kv"><span>標頭</span><code onClick={() => copy(backend.inboxKey)}>apikey：{backend.inboxKey}</code></div>
            <div className="kv"><span>要求本文</span><code>JSON</code></div>
            <div className="small muted">JSON 欄位：token（文字，貼上記帳碼）、item（字典，amount 為「要求輸入」、category 為「從清單中選擇」，可另加 note、account）。</div>
            <button className="btn small" onClick={() => copy(body, '已複製範例')}>複製 JSON 範例</button>
          </li>
          <li>加入「<b>顯示通知</b>」，內容選擇「URL 的內容」。recorded 表示已記帳，pending 表示列入待確認。</li>
        </ol>
      </Section>
      <Section title="使用中的記帳碼">
        <div className="list">
          {tokens == null ? <div className="item muted">載入中…</div>
            : tokens.length === 0 ? <div className="item muted">尚無記帳碼</div>
              : tokens.map((t) => (
                <div key={t.id} className="item">
                  <div className="main"><div className="title">{t.label || '記帳碼'}</div><div className="sub">最後使用：{when(t.last_used_at)}</div></div>
                  <button className="btn small danger" disabled={busy} onClick={() => remove(t)}>停用</button>
                </div>
              ))}
        </div>
      </Section>
    </Page>
  );
}
