// 雲端同步的畫面：開啟、登入、設定頁、背景同步。只有不註冊的人（資料在手機）會看到
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useLedger } from '../store.jsx';
import { Field, Icon, Item, Section, Sheet, Tile, go, useAction, useUI } from './kit.jsx';
import { env } from '../lib/env.js';
import { friendlyError } from '../data/errors.js';

const NONE = { ready: true, on: false }; const nop = () => () => {};
export const useCloud = (cloud) => useSyncExternalStore(cloud?.subscribe ?? nop, () => cloud?.state ?? NONE);
const ios = () => env().os === 'ios';
export const faceName = () => (ios() ? 'Face ID' : 'Passkey');

function useMail(cloud) {
  const [ok, setOk] = useState(false);
  useEffect(() => { let alive = true; cloud?.mailReady().then((x) => alive && setOk(x)); return () => { alive = false; }; }, [cloud]);
  return ok;
}
export function agoLabel(at, now = Date.now()) {
  if (!at) return '尚未同步';
  const m = Math.floor((now - at) / 60e3);
  if (m < 1) return '剛剛'; if (m < 60) return `${m} 分鐘前`; if (m < 1440) return `${Math.floor(m / 60)} 小時前`; return `${Math.floor(m / 1440)} 天前`;
}
export const statusText = (c) => (c.busy ? '同步中…' : c.offline ? '離線中，連線後自動同步' : c.error ? '同步未完成' : `上次同步：${agoLabel(c.at)}`);

/** Email → 6 位數驗證碼。done(email, code) 丟錯誤就留在原地 */
function MailForm({ cloud, action, done }) {
  const [email, setEmail] = useState(''); const [code, setCode] = useState(''); const [sent, setSent] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [left, setLeft] = useState(0);
  useEffect(() => { if (left <= 0) return undefined; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t); }, [left]);
  const go_ = async (fn) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { setErr(friendlyError(e)); } finally { setBusy(false); } };
  const send = () => go_(async () => { await cloud.mailCode(email.trim()); setSent(true); setCode(''); setLeft(60); });
  const ok = () => go_(() => done(email.trim(), code));
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); if (busy) return; if (!sent) send(); else if (code.length === 6) ok(); }}>
      {!sent
        ? <Field label="Email"><input className="input" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        : <Field label="驗證碼" hint={`已寄至 ${email.trim()}`}><input className="input num code-in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} autoFocus /></Field>}
      {err && <div className="error" role="alert">{err}</div>}
      <button className="btn primary block" disabled={busy || (sent ? code.length !== 6 : !/.@.+\../.test(email))}>{busy ? '請稍候…' : sent ? action : '寄送驗證碼'}</button>
      {sent && <button type="button" className="link small center" disabled={busy || left > 0} onClick={send}>{left > 0 ? `重新寄送（${left} 秒）` : '重新寄送'}</button>}
    </form>
  );
}

function CantHere() {
  const e = env();
  return <p style={{ margin: 0 }}>{e.inApp ? `${e.inApp}內建的瀏覽器不支援此功能，請以${ios() ? ' Safari ' : ' Chrome '}開啟 Mountney。` : `此瀏覽器不支援此功能，請更新系統，或改用${ios() ? ' Safari' : ' Chrome'}。`}</p>;
}

/** 開啟雲端同步 */
export function CloudSheet({ cloud, start = 'pick', onClose }) {
  const mail = useMail(cloud);
  const [step, setStep] = useState(start); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [local, setLocal] = useState(false);
  const [taken, setTaken] = useState(null);
  const face = async () => {
    setErr(''); setBusy(true);
    try { const r = await cloud.startFace(); setLocal(r.synced === false); setStep('done'); } catch (e) { if (!e.cancel) setErr(friendlyError(e)); } finally { setBusy(false); }
  };
  if (taken) return <CloudLogin cloud={cloud} with={taken} onClose={onClose} />;
  if (step === 'mail') return <Sheet title="Email" onClose={onClose}><MailForm cloud={cloud} action="確認" done={async (m, c) => { if (await cloud.linkMail(m, c) === 'taken') setTaken([m, c]); else setStep('done'); }} /></Sheet>;
  if (step === 'done') {
    return (
      <Sheet title="雲端同步" onClose={onClose} closeX={<Icon name="x" />}>
        <div className="cloud-ok"><Tile name="shield" size={48} /><b>雲端同步已開啟</b><p>更換手機或重新安裝後，開啟 Mountney 並點選「登入」，即可取回資料。</p></div>
        {local && <div className="notice">此 Passkey 僅能在這台裝置使用。{mail ? '建議再連結 Email，以便在其他裝置登入。' : '請先開啟 iCloud 鑰匙圈或 Google 密碼管理工具，再至「設定 › 雲端同步」重新新增。'}</div>}
        {local && mail && <button type="button" className="btn block" onClick={() => setStep('mail')}>連結 Email</button>}
        <button type="button" className="btn primary block" onClick={onClose}>完成</button>
      </Sheet>
    );
  }
  return (
    <Sheet title="雲端同步" onClose={onClose}>
      <p style={{ margin: 0 }}>資料加密後備份至雲端，更換手機或重新安裝時可完整還原，也能在多台裝置同步使用。</p>
      {!cloud.canFace && !mail && <CantHere />}
      {cloud.canFace && <button type="button" className="btn primary block" disabled={busy} onClick={face}>{busy ? '請稍候…' : `使用 ${faceName()} 開啟`}</button>}
      {cloud.canFace && !ios() && <p className="small muted center" style={{ margin: 0 }}>以指紋、臉部辨識或螢幕鎖定驗證，無需設定密碼</p>}
      {mail && <button type="button" className={`btn block ${cloud.canFace ? '' : 'primary'}`} disabled={busy} onClick={() => setStep('mail')}>使用 Email 開啟</button>}
      {err && <div className="error" role="alert">{err}</div>}
      <p className="small muted center" style={{ margin: 0 }}>開啟即表示同意<button type="button" className="link small" style={{ padding: '0 2px' }} onClick={() => { onClose(); go('privacy'); }}>隱私權政策與使用條款</button></p>
    </Sheet>
  );
}

/** 登入：把雲端的帳本拿到這台 */
export function CloudLogin({ cloud, with: given, onClose }) {
  const { backend } = useLedger();
  const mail = useMail(cloud);
  const [step, setStep] = useState('pick'); const [found, setFound] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const work = async (fn) => { setErr(''); setBusy(true); try { await fn(); } catch (e) { if (!e.cancel) setErr(friendlyError(e)); } finally { setBusy(false); } };
  const have = backend.count();
  const use = async (f) => { await f.use(); history.replaceState(null, '', location.pathname + location.search); location.reload(); };
  const got = async (f) => { if (have) setFound(f); else await use(f); };
  useEffect(() => { if (given) work(async () => setFound(await cloud.findMail(...given))); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (found || given) {
    return (
      <Sheet title="登入" onClose={onClose}>
        {found && <p style={{ margin: 0 }}>{given ? '此 Email 已有雲端資料，' : ''}雲端共有 {found.n} 筆紀錄。{have > 0 && <><br /><b>登入後，將取代此裝置目前的 {have} 筆紀錄。</b></>}</p>}
        {err && <div className="error" role="alert">{err}</div>}
        {found && <button type="button" className={`btn block ${have ? 'danger' : 'primary'}`} disabled={busy} onClick={() => work(() => use(found))}>{have ? '取代並登入' : '登入'}</button>}
        <button type="button" className="btn block" onClick={onClose}>取消</button>
      </Sheet>
    );
  }
  if (step === 'mail') return <Sheet title="以 Email 登入" onClose={onClose}><MailForm cloud={cloud} action="登入" done={async (m, c) => got(await cloud.findMail(m, c))} /></Sheet>;
  return (
    <Sheet title="登入" onClose={onClose}>
      {!cloud.canFace && !mail && <CantHere />}
      {cloud.canFace && <button type="button" className="btn primary block" disabled={busy} onClick={() => work(async () => got(await cloud.findFace()))}>{busy ? '請稍候…' : `使用 ${faceName()} 登入`}</button>}
      {mail && <button type="button" className={`btn block ${cloud.canFace ? '' : 'primary'}`} disabled={busy} onClick={() => setStep('mail')}>使用 Email 登入</button>}
      {err && <div className="error" role="alert">{err}</div>}
      <button type="button" className="link small center" onClick={() => backend.signOut()}>受邀帳號登入</button>
    </Sheet>
  );
}

const md = (d) => `${Number(d.slice(5, 7))} 月 ${Number(d.slice(8, 10))} 日`;
/** 設定 › 雲端同步 */
export function CloudPage() {
  const { backend, data } = useLedger();
  const { confirm, toast } = useUI();
  const [run, busy] = useAction();
  const cloud = backend.cloud; const c = useCloud(cloud); const mail = useMail(cloud);
  const [open, setOpen] = useState(null); const [info, setInfo] = useState(null);
  useEffect(() => { let alive = true; if (c.on) cloud.info().then((x) => alive && setInfo(x)).catch(() => {}); return () => { alive = false; }; }, [cloud, c.on, c.at]);
  const m = data.settings.cloud ?? {};
  // 放在最外層：開啟成功後頁面會換成「已開啟」的樣子，這張要留著給人看完
  const sheets = <>{(open === 'start' || open === 'mail') && <CloudSheet key="sheet" cloud={cloud} start={open === 'mail' ? 'mail' : 'pick'} onClose={() => setOpen(null)} />}{open === 'login' && <CloudLogin cloud={cloud} onClose={() => setOpen(null)} />}</>;
  return <>{c.on ? <CloudOn key="on" {...{ cloud, c, m, mail, info, setOpen, run, busy, confirm, toast }} /> : (
        <div key="off" className="card form">
          <p style={{ margin: 0 }}>資料加密後備份至雲端，更換手機或重新安裝時可完整還原，也能在多台裝置同步使用。</p>
          {c.error && <div className="notice warn">{c.error}</div>}
          <button type="button" className="btn primary block" onClick={() => setOpen('start')}>開啟雲端同步</button>
          <button type="button" className="btn block" onClick={() => setOpen('login')}>登入既有帳本</button>
        </div>
  )}{sheets}</>;
}
function CloudOn({ cloud, c, m, mail, info, setOpen, run, busy, confirm, toast }) {
  const addFace = () => run(async () => { try { await cloud.addFace(); toast(`已新增 ${faceName()}`); } catch (e) { if (!e.cancel) throw e; } });
  const unlink = async () => { if (await confirm('解除連結此 Email？之後將無法以此 Email 登入。', { ok: '解除連結', danger: true })) run(() => cloud.unlinkMail(), '已解除連結'); };
  const back = async (d) => { if (await confirm(`還原至 ${md(d)}的版本？此日期之後的變更將被取代。`, { ok: '還原', danger: true })) run(() => cloud.restoreDay(d), '還原完成'); };
  const out = async () => { if (await confirm('登出此裝置？此裝置上的資料會移除，雲端資料會保留。', { ok: '登出' })) run(async () => { await cloud.signOut(); history.replaceState(null, '', location.pathname + location.search); location.reload(); }); };
  return (
    <>
      <div className="list">
        <Item left={<Tile name="repeat" />} title="雲端同步" sub={statusText(c)}><button type="button" className="btn small" disabled={c.busy} onClick={() => cloud.sync()}>立即同步</button></Item>
      </div>
      {c.error && <div className="notice warn" role="alert">{c.error}</div>}
      <Section title="登入方式">
        <div className="list">
          {(cloud.canFace || m.face) && <Item left={<Tile name="shield" />} title={faceName()} sub={m.face ? '已設定' : '尚未設定'}>{cloud.canFace && <button type="button" className="btn small" disabled={busy} onClick={addFace}>{m.face ? '重新設定' : '新增'}</button>}</Item>}
          {(mail || info?.mail) && <Item left={<Tile name="doc" />} title="Email" sub={info?.mail ? m.mail ?? '已連結' : '尚未連結'}>{info?.mail ? <button type="button" className="btn small" disabled={busy} onClick={unlink}>解除連結</button> : <button type="button" className="btn small" onClick={() => setOpen('mail')}>連結</button>}</Item>}
        </div>
      </Section>
      {info?.days?.length > 0 && <Section title="還原先前版本"><div className="list">{info.days.map((d) => <Item key={d} left={<Tile name="calendar" />} title={`${md(d)}的版本`} onClick={() => back(d)} chevron />)}</div></Section>}
      <div className="list"><Item left={<Tile name="user" />} title="登出此裝置" onClick={out} /></div>
    </>
  );
}

/** 背景同步：打開、回到畫面、恢復連線時檢查；離開畫面時把還沒傳的傳掉；別台的改動進來就重新讀 */
export function CloudSync() {
  const { backend, actions } = useLedger();
  const cloud = backend.cloud; const now = useRef(null); now.current = actions; // 剛打開時還在讀，actions 是空的
  useEffect(() => {
    if (!cloud) return undefined;
    cloud.ready.then(() => cloud.sync());
    const vis = () => (document.visibilityState === 'visible' ? cloud.wake() : cloud.hide());
    const on = () => cloud.sync();
    document.addEventListener('visibilitychange', vis); addEventListener('online', on);
    const off = cloud.onNews(() => { now.current?.reload(); });
    return () => { document.removeEventListener('visibilitychange', vis); removeEventListener('online', on); off(); };
  }, [cloud]);
  return null;
}
