// 沒有帳本可以開的時候才會看到：登入、iPhone 加入主畫面的步驟、瀏覽器不能存資料
import { useState } from 'react';
import { env } from '../lib/env.js';
import { Steps } from '../ui/Local.jsx';
import Auth from './Auth.jsx';

export default function Landing({ supa, join, error, onStart }) {
  const e = env();
  const [install, setInstall] = useState(() => location.hash.startsWith('#install') && e.os === 'ios' && !e.standalone);
  if (error) {
    return (
      <div className="auth">
        <div className="notice warn" role="alert">{error}</div>
        <button type="button" className="btn primary block" onClick={() => location.reload()}>重新整理</button>
      </div>
    );
  }
  if (install) {
    return (
      <div className="auth">
        <h1 className="land-h">放到主畫面</h1>
        <Steps list={[
          { title: '點分享', text: '在畫面下方；沒看到的話，先點「⋯」。' },
          { title: '選「加入主畫面」', text: '往下滑一點就會看到。' },
          { title: '從主畫面打開 Mountney', text: '按「貼上資料」，剛剛記的就會搬過去。' },
        ]} />
        <button type="button" className="link" onClick={() => { setInstall(false); onStart(); }}>先在這裡用</button>
      </div>
    );
  }
  return <Auth supa={supa} join={join} onBack={onStart} />;
}
