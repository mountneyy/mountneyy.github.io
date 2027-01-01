// 資料加密的關卡：登入後、載入資料前，使用者看不到它。
//   不加密名單（開發者本人）→ 直接進去
//   其他人 → 跟伺服器拿自己的鑰匙（這台也記一份，沒網路時用）→ 伺服器說還有沒加密的列就先轉換 → 進去
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasSnapshot } from '../data/snapshot.js';
import { createEncryptedBackend } from '../data/encrypted.js';
import { clearDeviceKey, loadDeviceKey, saveDeviceKey } from '../data/deviceKey.js';
import { importDataKey, unb64 } from '../lib/e2ee.js';
import { friendlyError } from '../data/errors.js';

// 秒開時先交給畫面的後端：讀資料先擱著（換成真的後端後會重新讀），寫入等真的後端好了再送
const WAIT_METHODS = ['insert', 'update', 'updateMany', 'remove', 'removeImported', 'signOut', 'deleteAccount', 'updatePassword', 'backupStatus', 'restoreBackup'];
const WAIT_GROUPS = { inboxTokens: ['list', 'add', 'remove'] }; // backend.inboxTokens.list() 這種分組的
export function waitingBackend(ready) {
  const b = { kind: 'supabase', pending: true, passkey: { supported: false }, loadAll: () => new Promise(() => {}), loadShared: () => new Promise(() => {}) };
  for (const m of WAIT_METHODS) b[m] = (...a) => ready.then((real) => real[m](...a));
  for (const [g, ms] of Object.entries(WAIT_GROUPS)) b[g] = Object.fromEntries(ms.map((m) => [m, (...a) => ready.then((real) => real[g][m](...a))]));
  return b;
}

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
      set(r?.legacy > 0 ? { phase: 'migrate', key, done: 0, total: r.legacy } : { phase: 'ready', key });
    })();
    return () => { alive = false; };
  }, [backend, user.id]);

  const live = st.phase === 'ready' || st.phase === 'migrate' ? st.key : null;
  const wrapped = useMemo(() => (live ? createEncryptedBackend(backend, { key: live, userId: user.id, onSymbols: e2ee?.trackSymbols }) : backend), [live, backend]);

  useEffect(() => {
    if (st.phase !== 'migrate') return;
    let alive = true;
    (async () => {
      try {
        const raw = await backend.loadAll();
        await wrapped.encryptLegacy(raw, (done, total) => alive && setSt((s) => ({ ...s, done, total })));
        if (alive) setSt({ phase: 'ready', key: st.key });
      } catch (e) {
        if (alive) setSt((s) => ({ ...s, error: friendlyError(e) }));
      }
    })();
    return () => { alive = false; };
  }, [st.phase === 'migrate' ? st.key : null, st.retry]);

  useEffect(() => { if (st.phase === 'ready' && !backend.pending) ready.current.r(wrapped); }, [st.phase, wrapped, backend]);
  if (st.phase === 'ready' && !backend.pending) return children(wrapped);
  if (st.phase === 'migrate') {
    return (
      <div className="auth">
        <div className="brand"><h1>正在加密你的資料</h1></div>
        <div className="form" style={{ gap: 14 }}>
          <p>首次開啟新版本需加密既有資料，請勿關閉 App。</p>
          <p className="center" style={{ fontSize: 22, fontWeight: 700 }}>{st.total ? `${st.done} / ${st.total}` : '準備中…'}</p>
          {st.error && <><div className="error">{st.error}</div><button className="btn primary block" onClick={() => setSt((s) => ({ ...s, error: null, retry: (s.retry ?? 0) + 1 }))}>重試</button></>}
        </div>
      </div>
    );
  }
  if (backend.pending || hasSnapshot(user.id)) return children(waiting);
  return <div className="auth"><p className="center muted">載入中…</p></div>;
}
