// 入口：掛上 React，註冊 Service Worker（讓 app 可以加入主畫面、離線也能打開看快取）
import { Component } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { reportError, watchErrors } from './data/report.js';
import './styles.css';

watchErrors();

// 最外層的保險：畫面出錯時不要整個白掉（單一頁面的錯誤由 PageFrame 接住，底部選單還能用）
class Crash extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { reportError(err); }
  render() {
    const { err } = this.state;
    if (!err) return this.props.children;
    return (
      <div style={{ padding: 24, fontFamily: 'system-ui', lineHeight: 1.5 }}>
        <h2>出了點問題</h2>
        <p>你記的帳沒有不見，重新整理就好。</p>
        <button type="button" onClick={() => location.reload()} style={{ padding: '10px 16px', fontSize: 16 }}>重新整理</button>
      </div>
    );
  }
}

// 不讓別的網站把 app 嵌在框框裡騙人點（試用版的單一 HTML 除外）
const framed = window.top !== window.self && !window.APP_CONFIG?.demoOnly;
if (!framed) createRoot(document.getElementById('root')).render(<Crash><App /></Crash>);

// 點通知進來：app 已經開著就直接換頁
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (/^#[a-z]+$/.test(e.data?.go ?? '')) location.hash = e.data.go; });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const hadController = !!navigator.serviceWorker.controller;
  addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      // 從背景切回來時檢查有沒有新版本
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => { /* 預覽環境不支援就算了 */ });
  });
  // 新版本接手後自動重新整理；記帳畫面開著就等關掉再重新整理，免得打到一半的資料不見
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    const tryReload = () => (document.querySelector('.sheet, .dialog') ? setTimeout(tryReload, 1500) : location.reload());
    tryReload();
  });
}
