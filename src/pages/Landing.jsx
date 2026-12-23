// 還沒開始用的人看到的第一頁：一隻倉鼠、兩句話、一個按鈕
import { useEffect, useState } from 'react';
import { APP } from '../config.js';
import { env } from '../lib/env.js';
import { friendlyError } from '../data/errors.js';
import { hamImg } from '../ui/hamImg.js';
import { RestoreSheet, Steps } from '../ui/Local.jsx';
import Auth from './Auth.jsx';
import { Privacy } from './Settings.jsx';

const EAT = ['a_eat_1', 'a_eat_2', 'a_eat_3', 'a_eat_2'];
/** 房間裡的倉鼠：吃瓜子，摸牠會鼓臉頰 */
export function HamsterRoomCard() {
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

export default function Landing({ supa, device, onStart, onDemo, join, start = 'hi' }) {
  const e = env();
  const [view, setView] = useState(join ? 'auth' : location.hash.startsWith('#install') && e.os === 'ios' && !e.standalone ? 'install' : start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [paste, setPaste] = useState(false);
  const go = async (fn) => { setBusy(true); setErr(''); try { await fn(); } catch (ex) { setErr(friendlyError(ex)); setBusy(false); } };
  const has = device.hasData();

  if (view === 'privacy') return <Privacy standalone onClose={() => setView('hi')} />;
  if (view === 'auth') return <Auth supa={supa} join={join} onBack={() => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); setView('hi'); }} />;
  if (view === 'install') {
    return (
      <div className="auth land">
        <h1 className="land-h">放到主畫面</h1>
        <Steps list={[
          { title: '點分享', text: '在畫面下方；沒看到的話，先點「⋯」。' },
          { title: '選「加入主畫面」', text: '往下滑一點就會看到。' },
          { title: '從主畫面打開 Mountney', text: '按「貼上資料」，剛剛記的就會搬過去。' },
        ]} />
        <button type="button" className="link" onClick={() => { history.replaceState(null, '', location.pathname); setView('hi'); }}>先在這裡用</button>
      </div>
    );
  }
  return (
    <div className="auth land">
      <HamsterRoomCard />
      <div className="land-text">
        <h1 className="land-h">記帳，順便養一隻倉鼠</h1>
        <p>花了多少、還剩多少，打開就看得到。每記一筆，牠就多幾顆瓜子。</p>
      </div>
      <div className="land-go">
        <button type="button" className="btn primary block" disabled={busy} onClick={() => go(onStart)}>{has ? '繼續記帳' : '記第一筆'}</button>
        {!has && e.standalone && <button type="button" className="btn block" onClick={() => setPaste(true)}>貼上資料</button>}
        <p className="small muted center">不用註冊、不用綁銀行，帳只存在你的手機</p>
        {err && <div className="error" role="alert">{err}</div>}
      </div>
      <nav className="land-links" aria-label="其他">
        {supa && <button type="button" className="link" onClick={() => setView('auth')}>登入</button>}
        <button type="button" className="link" disabled={busy} onClick={() => go(onDemo)}>看範例</button>
        {!has && !e.standalone && <button type="button" className="link" onClick={() => setPaste(true)}>我有備份</button>}
        <button type="button" className="link" onClick={() => setView('privacy')}>隱私權</button>
      </nav>
      <p className="small muted center" style={{ margin: 0 }}>{APP.name} · 免費測試版</p>
      {paste && <RestoreSheet device={device} onDone={onStart} onClose={() => setPaste(false)} />}
    </div>
  );
}
