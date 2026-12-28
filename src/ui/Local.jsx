// 不註冊、資料只在手機的人：首頁提醒（放到主畫面、填餘額、備份）、備份檔、搬家、意見回饋、匿名統計
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLedger } from '../store.jsx';
import { Field, Icon, Sheet, Tile, downloadText, go, useAction, useUI } from './kit.jsx';
import { MoneyFields, saveMoney } from './Guide.jsx';
import { env, outsideUrl } from '../lib/env.js';
import { hamImg } from './hamImg.js';
import { nextCard, pingOf, snoozePatch } from '../lib/trial.js';
import { makeMyBackup, openBackupFile } from '../lib/backupFile.js';
import { packText, unpackText } from '../data/transfer.js';
import { seedBlank } from '../data/blank.js';
import { friendlyError } from '../data/errors.js';
import { remote } from '../data/remote.js';
import { APP, TRIAL_STATS } from '../config.js';
import { todayStr } from '../lib/dates.js';
import { CloudLogin, CloudSheet, faceName, useCloud } from './Cloud.jsx';

export function Steps({ list }) {
  return <ol className="howto">{list.map((s, i) => <li key={s.title}><i aria-hidden="true">{i + 1}</i><div className="grow"><b>{s.title}</b>{s.text && <p>{s.text}</p>}{s.body}</div></li>)}</ol>;
}

/** 複製整本帳：打開畫面時就先準備好，按下去馬上複製（iPhone 規定要在按的當下） */
function CopyButton({ primary = true, onCopied }) {
  const { backend, user, actions } = useLedger();
  const { toast } = useUI();
  const [text, setText] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { let alive = true; backend.loadAll().then((t) => packText(t, user.id)).then((t) => alive && setText(t)).catch((e) => alive && setErr(friendlyError(e))); return () => { alive = false; }; }, [backend, user.id]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true); toast('已複製');
      actions.updateSettings({ copiedAt: todayStr() }).catch(() => {});
      onCopied?.();
    } catch { setErr('此瀏覽器無法複製，請改用「備份至檔案」。'); }
  };
  return <><button type="button" className={`btn small ${primary && !done ? 'primary' : ''}`} disabled={!text} onClick={copy}>{done ? '✓ 已複製' : '複製資料'}</button>{err && <p className="error">{err}</p>}</>;
}

let installEvent = null; // Android Chrome：可以直接跳出安裝視窗
if (typeof addEventListener === 'function') addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });

function InstallSheet({ cloud, onCloud, onClose }) {
  const e = env(); const c = useCloud(cloud);
  const out = e.inApp ? outsideUrl(e, location.href) : null;
  const list = [];
  if (e.inApp) {
    list.push({ title: '複製資料', body: <CopyButton /> });
    list.push({ title: `以${e.os === 'ios' ? ' Safari ' : '瀏覽器'}開啟`, text: `若無法開啟，請點選${e.inApp}右上角「⋯」，選擇「在瀏覽器開啟」。`, body: out && <a className="btn small" style={{ textDecoration: 'none', color: 'inherit' }} href={out}>開啟</a> });
    list.push(e.os === 'ios'
      ? { title: '加入主畫面並貼上資料', text: '開啟後依畫面指示操作。' }
      : { title: '點選「貼上資料」', text: '再從選單選擇「加到主畫面」。' });
  } else if (e.os === 'ios' && cloud?.canFace) {
    list.push({ title: '開啟雲端同步', text: c.on ? '✓ 已開啟' : '主畫面與 Safari 的資料分開儲存，需透過雲端同步轉移。', body: !c.on && <button type="button" className="btn small primary" onClick={onCloud}>開啟</button> });
    list.push({ title: '點選「分享」，再選「加入主畫面」', text: '「分享」位於畫面下方；若未顯示，請先點選「⋯」。' });
    list.push({ title: `從主畫面開啟，以 ${faceName()} 登入`, text: '之後請由主畫面開啟。' });
  } else if (e.os === 'ios') {
    list.push({ title: '複製資料', body: <CopyButton /> });
    list.push({ title: '點選「分享」，再選「加入主畫面」', text: '「分享」位於畫面下方；若未顯示，請先點選「⋯」。' });
    list.push({ title: '從主畫面開啟，點選「貼上資料」', text: '之後請由主畫面開啟。' });
  } else {
    list.push(installEvent
      ? { title: '安裝到主畫面', body: <button type="button" className="btn small primary" onClick={async () => { const ev = installEvent; installEvent = null; ev.prompt(); await ev.userChoice.catch(() => {}); onClose(); }}>安裝</button> }
      : { title: '點選瀏覽器「⋮」，再選「加到主畫面」', text: '資料會自動保留，無需另外轉移。' });
  }
  return (
    <Sheet title="加入主畫面" onClose={onClose}>
      <p style={{ margin: 0 }}>{e.os === 'ios' || e.inApp ? '瀏覽器可能會清除長時間未使用的網站資料，加入主畫面可避免資料遺失。' : '加入主畫面後，開啟更快，也能降低資料被清除的風險。'}</p>
      <Steps list={list} />
    </Sheet>
  );
}

/** 備份檔：存到「檔案」（iPhone 可以選 iCloud 雲碟）或下載 */
export function BackupSheet({ onClose }) {
  const { backend, user, data, actions } = useLedger();
  const { toast } = useUI();
  const [file, setFile] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { let alive = true; backend.loadAll().then((t) => makeMyBackup(t, user.id, '')).then(({ bytes, name }) => alive && setFile(new File([bytes], name, { type: 'application/gzip' }))).catch((e) => alive && setErr(friendlyError(e))); return () => { alive = false; }; }, [backend, user.id]);
  const ios = env().os === 'ios';
  const share = file && ios && navigator.canShare?.({ files: [file] });
  const done = () => { actions.updateSettings({ lastBackup: { at: todayStr(), n: data.transactions.length } }).catch(() => {}); toast('備份完成'); onClose(); };
  const save = async () => {
    setErr('');
    try {
      if (share) await navigator.share({ files: [file] }); else downloadText(file.name, file, file.type);
      done();
    } catch (e) { if (e.name !== 'AbortError') setErr('儲存失敗，請再試一次。'); }
  };
  return (
    <Sheet title="備份" onClose={onClose}>
      <p style={{ margin: 0 }}>建立備份檔後，更換手機或裝置故障時皆可還原。</p>
      {ios && <p className="small muted" style={{ margin: 0 }}>建議選擇「儲存到檔案」，存放於 iCloud 雲碟。</p>}
      <button type="button" className="btn primary block" disabled={!file} onClick={save}>{share ? '儲存備份檔' : '下載備份檔'}</button>
      {err && <div className="error" role="alert">{err}</div>}
    </Sheet>
  );
}

/** 從備份檔或貼上的資料還原；device 還沒有帳本時會先開一本 */
export function RestoreSheet({ device, onDone, onClose }) {
  const [text, setText] = useState('');
  const [manual, setManual] = useState(false);
  const [found, setFound] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const read = async (fn) => { setErr(''); setBusy(true); try { setFound(await fn()); } catch (e) { setErr(e.message || friendlyError(e)); } finally { setBusy(false); } };
  const paste = async () => {
    let t = '';
    try { t = await navigator.clipboard.readText(); } catch { setManual(true); return; }
    read(() => unpackText(t));
  };
  const apply = async () => {
    setBusy(true); setErr('');
    try {
      if (!device.hasData()) await device.startDemo(seedBlank, { quiet: true }); // 還原完再打開，不然會先看到空的
      await device.restoreBackup(found.payload.data, found.summary.user);
      await onDone();
    } catch (e) { setErr(e.message || friendlyError(e)); setBusy(false); }
  };
  const s = found?.summary; const have = device.count();
  return (
    <Sheet title={found ? '確認' : '還原資料'} onClose={onClose}>
      {found ? (
        <>
          <p style={{ margin: 0 }}>找到 {s.transactions} 筆紀錄、{s.accounts} 個帳戶。{have > 0 && `將取代目前的 ${have} 筆紀錄。`}</p>
          <button type="button" className={`btn block ${have ? 'danger' : 'primary'}`} disabled={busy} onClick={apply}>{have ? '取代並還原' : '還原'}</button>
        </>
      ) : (
        <>
          <button type="button" className="btn primary block" disabled={busy} onClick={paste}>貼上資料</button>
          {manual && (
            <Field label="長按下方欄位，選擇「貼上」">
              <textarea className="input" rows={3} value={text} onChange={(e) => { setText(e.target.value); if (e.target.value.includes('MOUNTNEY1.')) read(() => unpackText(e.target.value)); }} />
            </Field>
          )}
          <button type="button" className="btn block" disabled={busy} onClick={() => fileRef.current?.click()}>選擇備份檔</button>
          <input ref={fileRef} type="file" accept=".gz,.json,application/gzip,application/json" style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) read(async () => { const r = await openBackupFile(new Uint8Array(await f.arrayBuffer()), async () => null); if (!r) throw new Error('此備份檔設有密碼，無法在此開啟。'); return r; }); }} />
        </>
      )}
      {err && <div className="error" role="alert">{err}</div>}
    </Sheet>
  );
}

function MoneySheet({ onClose }) {
  const { data, actions } = useLedger();
  const [money, setMoney] = useState({});
  const [run, busy] = useAction();
  const save = () => run(async () => { await saveMoney(money, data, actions); await actions.updateSettings({ moneyAsked: true, homeShowWorth: true }); onClose(); });
  return (
    <Sheet title="設定帳戶餘額" onClose={onClose} onSave={save} saving={busy}>
      <p style={{ margin: 0 }}>輸入目前餘額，可填概略金額。</p>
      <MoneyFields value={money} onChange={setMoney} />
    </Sheet>
  );
}

const CARD = {
  cloud: { icon: 'shield', title: '開啟雲端同步', sub: '更換手機或重新安裝時可還原資料' },
  install: { icon: 'phone', title: '加入主畫面', sub: '避免瀏覽器清除資料' },
  moved: { icon: 'phone', title: '請由主畫面開啟', sub: '此處的資料已轉移' },
  money: { icon: 'wallet', title: '設定帳戶餘額', sub: '掌握目前可用金額' },
  backup: { icon: 'download', title: '建立備份', sub: '資料僅儲存於此裝置' },
  want: { icon: 'phone', title: '是否需要 App Store 版本？', sub: '一次買斷，約 150 元' },
};

const EAT = ['a_eat_1', 'a_eat_2', 'a_eat_3', 'a_eat_2'];
/** 房間裡的倉鼠：吃瓜子，摸牠會鼓臉頰 */
function RoomCard() {
  const [i, setI] = useState(0);
  const [pet, setPet] = useState(0);
  useEffect(() => { for (const n of [...EAT, 'a_cheeks_2']) { const im = new Image(); im.src = hamImg(n); } const t = setInterval(() => setI((x) => x + 1), 420); return () => clearInterval(t); }, []);
  useEffect(() => { if (!pet) return undefined; const t = setTimeout(() => setPet(0), 900); return () => clearTimeout(t); }, [pet]);
  return (
    <button type="button" className="land-room" aria-label="摸摸倉鼠" onClick={() => setPet((p) => p + 1)} style={{ backgroundImage: `url("${hamImg('bg_room_day')}")` }}>
      <img className="house" src={hamImg('house_1')} alt="" />
      <img className={`me ${pet ? 'pet' : ''}`} src={hamImg(pet ? 'a_cheeks_2' : EAT[i % EAT.length])} alt="" />
      {pet > 0 && <span className="heart" key={pet} aria-hidden="true">♥</span>}
    </button>
  );
}

// 剛從別的地方搬過來的人（主畫面的 App、從脆跳到瀏覽器）才需要在第一眼看到「貼上資料」
const MOVED_IN = typeof location !== 'undefined' && (/[?&]from=app/.test(location.search) || /^#install/.test(location.hash));

/** 第一次打開：倉鼠跳出來打招呼，不想養按叉叉就能直接記帳 */
function HamsterPromo() {
  const { backend, actions } = useLedger();
  const { toast } = useUI();
  const [paste, setPaste] = useState(false); const [login, setLogin] = useState(false);
  const seen = () => actions.updateSettings({ promoSeen: true }).catch(() => {});
  if (paste) return <RestoreSheet device={backend} onClose={() => setPaste(false)} onDone={async () => { await actions.reload(); toast('資料已還原'); }} />;
  if (login) return <CloudLogin cloud={backend.cloud} onClose={() => setLogin(false)} />;
  const enter = () => (backend.cloud ? setLogin(true) : backend.signOut()); const moved = env().standalone || MOVED_IN;
  return (
    <div className="guide-mask" role="dialog" aria-modal="true" aria-label="養倉鼠" onClick={(e) => { if (e.target === e.currentTarget) seen(); }}>
      <div className="guide-card promo">
        <button type="button" className="promo-x" aria-label="關閉" onClick={seen}><Icon name="x" /></button>
        <RoomCard />
        <h2>養一隻倉鼠</h2>
        <p>每次記帳都能獲得瓜子餵養牠。</p>
        <button type="button" className="btn primary block" onClick={() => { seen(); go('hamster'); }}>領養</button>
        {moved && <button type="button" className="btn block" onClick={enter}>登入既有帳本</button>}
        <p className="small muted">免註冊即可使用</p>
        <nav className="land-links" aria-label="其他">
          {moved ? <button type="button" className="link small" onClick={() => setPaste(true)}>貼上資料</button> : <button type="button" className="link small" onClick={enter}>登入既有帳本</button>}
          <button type="button" className="link small" onClick={() => { seen(); go('privacy'); }}>隱私權</button>
        </nav>
      </div>
    </div>
  );
}

/** 首頁提醒，一次只出現一張 */
export function DeviceCards() {
  const { data, user, actions, backend } = useLedger(); const cloud = backend.cloud; const c0 = useCloud(cloud);
  const [open, setOpen] = useState(null);
  const today = todayStr();
  const s = data.settings;
  const card = user.device ? nextCard({ settings: s, transactions: data.transactions, since: data.profiles[0]?.created_at }, env(), today, !cloud || !c0.ready || env().inApp || (!cloud.canFace && !c0.on) ? null : c0.on ? 'on' : 'off') : null;
  const upd = (p) => actions.updateSettings(p).catch(() => {});
  const close = () => setOpen(null);
  const c = card && CARD[card];
  const later = () => upd(card === 'money' ? { moneyAsked: true } : snoozePatch(s, card, today));
  return (
    <>
      {user.device && !s.hamster && !s.promoSeen && <HamsterPromo />}
      {c && (
        <div className="list devcard">
          <div className="item">
            <button type="button" className="devcard-main" onClick={() => (card === 'want' ? null : setOpen(card === 'moved' ? 'install' : card))}>
              <Tile name={c.icon} size={34} />
              <span className="grow" style={{ textAlign: 'left' }}><span className="title">{c.title}</span><span className="sub">{c.sub}</span></span>
              {card !== 'want' && <Icon name="chev" className="chev" />}
            </button>
            {card === 'want'
              ? <><button type="button" className="btn small" onClick={() => upd({ want: 'no' })}>不需要</button><button type="button" className="btn small primary" onClick={() => upd({ want: 'yes' })}>需要</button></>
              : card !== 'moved' && <button type="button" className="iconbtn" aria-label="稍後提醒" onClick={later}><Icon name="x" /></button>}
          </div>
        </div>
      )}
      {open === 'install' && <InstallSheet cloud={cloud} onCloud={() => setOpen('cloud')} onClose={close} />}
      {open === 'cloud' && <CloudSheet cloud={cloud} onClose={close} />}
      {open === 'money' && <MoneySheet onClose={close} />}
      {open === 'backup' && <BackupSheet onClose={close} />}
    </>
  );
}

/** 設定裡的「我的資料」 */
export function DeviceDataList({ children }) {
  const { data, backend, actions } = useLedger();
  const { toast } = useUI();
  const [open, setOpen] = useState(null);
  const last = data.settings.lastBackup; const c = useCloud(backend.cloud);
  return (
    <>
      <div className="list">
        {children}
        <button type="button" className="item" onClick={() => setOpen('backup')}><Tile name="download" /><div className="main"><div className="title">備份至檔案</div><div className="sub">{last ? `上次 ${last.at.slice(5).replace('-', '/')}` : '尚未備份'}</div></div><Icon name="chev" className="chev" /></button>
        <button type="button" className="item" onClick={() => setOpen('restore')}><Tile name="upload" /><div className="main"><div className="title">還原或貼上資料</div></div><Icon name="chev" className="chev" /></button>
        {!c.on && <div className="item"><Tile name="phone" /><div className="main"><div className="title">轉移至其他裝置</div><div className="sub">複製後，於另一裝置貼上</div></div><CopyButton primary={false} /></div>}
      </div>
      {open === 'backup' && <BackupSheet onClose={() => setOpen(null)} />}
      {open === 'restore' && <RestoreSheet device={backend} onClose={() => setOpen(null)} onDone={async () => { await actions.reload(); setOpen(null); toast('還原完成'); }} />}
    </>
  );
}

export function FeedbackSheet({ onClose }) {
  const { toast } = useUI();
  const [text, setText] = useState('');
  const [run, busy] = useAction();
  const send = () => run(async () => {
    if (text.trim().length < 2) throw new Error('請輸入內容');
    if (!remote.trial) throw new Error('目前離線，請稍後再試');
    await remote.trial.feedback(text.trim().slice(0, 2000), `${APP.version} ${env().os}${env().standalone ? ' app' : ''}${env().inApp ? ` ${env().inApp}` : ''}`);
    toast('已送出，感謝你的回饋'); onClose();
  });
  return (
    <Sheet title="意見回饋" onClose={onClose} onSave={send} saveLabel="送出" saving={busy}>
      <Field label="問題或建議" hint="不會附上帳目資料。如需回覆，請留下聯絡方式。">
        <textarea className="input" rows={5} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** 背景做的事：每天一次匿名統計、別的視窗改過就重新整理 */
export function DeviceGuide() {
  const { data, user, backend } = useLedger();
  useEffect(() => {
    if (!user.device) return undefined;
    const on = async () => { if (document.visibilityState === 'visible' && await backend.changedElsewhere()) location.reload(); };
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, [backend, user.device]);
  const ping = useMemo(() => (TRIAL_STATS && user.device && data ? pingOf(data, env(), todayStr()) : null), [data, user.device]);
  useEffect(() => {
    if (!ping) return undefined;
    const t = setTimeout(async () => {
      try {
        if (localStorage.getItem('ledger.ping') === ping.key || !remote.trial) return;
        await remote.trial.ping(ping.body);
        localStorage.setItem('ledger.ping', ping.key);
      } catch { /* 沒網路就算了，明天再說 */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [ping?.key, ping?.body.p_want]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
