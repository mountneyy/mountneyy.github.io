// 資料加密的關卡：登入後、載入資料前，使用者看不到它。
//   不加密名單（開發者本人）→ 直接進去
//   開了「只有我能解開」→ 這台有鑰匙就進去，沒有就輸入復原碼；還有舊鑰匙加密的列就先換掉
//   其他人 → 跟伺服器拿自己的鑰匙（這台也記一份，沒網路時用）→ 伺服器說還有沒加密的列就先轉換 → 進去
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasSnapshot } from '../store.jsx';
import { createEncryptedBackend } from '../data/encrypted.js';
import { clearDeviceKey, loadDeviceKey, ownSlot, saveDeviceKey } from '../data/deviceKey.js';
import { importDataKey, unb64, unwrapOwnKey } from '../lib/e2ee.js';
import { friendlyError } from '../data/errors.js';

// 秒開時先交給畫面的後端：讀資料先擱著（換成真的後端後會重新讀），寫入等真的後端好了再送
const WAIT_METHODS = ['insert', 'update', 'updateMany', 'remove', 'removeImported', 'signOut', 'deleteAccount', 'updatePassword', 'inboxKey', 'inboxTokens', 'backupStatus', 'restoreBackup'];
function waitingBackend(ready) {
  const b = { kind: 'supabase', pending: true, passkey: { supported: false }, loadAll: () => new Promise(() => {}), loadShared: () => new Promise(() => {}) };
  for (const m of WAIT_METHODS) b[m] = (...a) => ready.then((real) => real[m](...a));
  return b;
}

/** 拿到鑰匙之後：還有要轉換的就先轉換 */
const enter = (key, own, r) => (r?.legacy > 0 || r?.old > 0
  ? { phase: 'migrate', key, own, old: r.old ?? 0, done: 0, total: (r.legacy ?? 0) + (r.old ?? 0) } : { phase: 'ready', key, own });

export function E2EEGate({ backend, user, children }) {
  const e2ee = backend.e2ee;
  const [st, setSt] = useState({ phase: 'check' });
  const ready = useRef(null);
  if (!ready.current) { let r; const p = new Promise((res) => { r = res; }); ready.current = { p, r }; }
  const waiting = useMemo(() => waitingBackend(ready.current.p), []);

  useEffect(() => {
    if (backend.pending) return undefined; // 還在連線：先用存的資料
    let alive = true;
    const set = (v) => alive && setSt(v);
    (async () => {
      let r = null;
      try { r = e2ee ? await e2ee.key() : null; } catch { r = null; }
      if (r?.exempt) { await clearDeviceKey(user.id); set({ phase: 'ready', key: null }); return; }
      let key = null;
      if (r?.key) {
        key = await importDataKey(unb64(r.key), false);
        await saveDeviceKey(user.id, key);
      } else {
        key = await loadDeviceKey(user.id);   // 沒網路：用這台記住的
      }
      if (!key) { set({ phase: 'ready', key: null }); return; }
      const own = r && !r.own ? null : await loadDeviceKey(ownSlot(user.id));
      if (r?.own && !own) { set({ phase: 'unlock', key, r }); return; }
      set(enter(key, own, r));
    })();
    return () => { alive = false; };
  }, [backend, user.id]);

  const live = st.phase === 'ready' || st.phase === 'migrate' ? st.key : null;
  const own = live ? st.own ?? null : null;
  const wrapped = useMemo(() => (live ? createEncryptedBackend(backend, { key: live, ownKey: own, userId: user.id, onSymbols: e2ee?.trackSymbols }) : backend), [live, own, backend]);

  useEffect(() => {
    if (st.phase !== 'migrate') return;
    let alive = true;
    (async () => {
      try {
        const raw = await backend.loadAll();
        const show = (done, total) => alive && setSt((s) => ({ ...s, done, total }));
        await wrapped.encryptLegacy(raw, show);
        if (st.own && st.old > 0) { await wrapped.rekey(raw, show); await e2ee.ownDone(); }
        if (alive) setSt({ phase: 'ready', key: st.key, own: st.own });
      } catch (e) {
        if (alive) setSt((s) => ({ ...s, error: friendlyError(e) }));
      }
    })();
    return () => { alive = false; };
  }, [st.phase === 'migrate' ? st.key : null, st.retry]);

  useEffect(() => { if (st.phase === 'ready' && !backend.pending) ready.current.r(wrapped); }, [st.phase, wrapped, backend]);
  if (st.phase === 'ready' && !backend.pending) return children(wrapped);
  if (st.phase === 'unlock') return <Unlock wrap={st.r.wrap} onSignOut={() => backend.signOut()} onKey={async (k) => { await saveDeviceKey(ownSlot(user.id), k); setSt(enter(st.key, k, st.r)); }} />;
  if (st.phase === 'migrate') {
    return (
      <div className="auth">
        <div className="brand"><h1>正在加密你的資料</h1></div>
        <div className="form" style={{ gap: 14 }}>
          <p>{st.own ? '正在換成只有你有的鑰匙。先不要關掉 app，中途斷了下次會接著做。' : '更新後第一次打開，要把之前記的資料加密，請不要關掉 app。'}</p>
          <p className="center" style={{ fontSize: 22, fontWeight: 700 }}>{st.total ? `${st.done} / ${st.total}` : '準備中…'}</p>
          {st.error && <><div className="error">{st.error}</div><button className="btn primary block" onClick={() => setSt((s) => ({ ...s, error: null, retry: (s.retry ?? 0) + 1 }))}>再試一次</button></>}
        </div>
      </div>
    );
  }
  if (backend.pending || hasSnapshot(user.id)) return children(waiting);
  return <div className="auth"><p className="center muted">載入中…</p></div>;
}

/** 這台沒有鑰匙：輸入復原碼 */
function Unlock({ wrap, onKey, onSignOut }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await onKey(await unwrapOwnKey(wrap, code)); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="auth">
      <div className="brand"><h1>輸入復原碼</h1></div>
      <form className="form" style={{ gap: 14 }} onSubmit={go}>
        <p>你的資料只有你能解開，新的裝置要輸入一次當初抄下的 24 個字。</p>
        <input className="input" autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} style={{ fontFamily: 'ui-monospace, monospace' }} />
        {err && <div className="error" role="alert">{err}</div>}
        <button className="btn primary block" disabled={busy}>{busy ? '解開中…' : '解開'}</button>
        <button type="button" className="link" onClick={onSignOut}>登出</button>
      </form>
    </div>
  );
}
