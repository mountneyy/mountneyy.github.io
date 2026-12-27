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
        <h1 className="land-h">加入主畫面</h1>
        <Steps list={[
          { title: '點選「分享」', text: '位於畫面下方；若未顯示，請先點選「⋯」。' },
          { title: '選擇「加入主畫面」', text: '向下滑動選單即可找到。' },
          { title: '從主畫面開啟 Mountney', text: '點選「貼上資料」，即可還原剛才的紀錄。' },
        ]} />
        <button type="button" className="link" onClick={() => { setInstall(false); onStart(); }}>稍後再說</button>
      </div>
    );
  }
  return <Auth supa={supa} join={join} onBack={onStart} />;
}
