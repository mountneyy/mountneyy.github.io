// 不常用的頁面分開打包，用到才執行；開 app 幾秒後在背景先載好，點進去不用等
import { Component, Suspense, lazy as reactLazy } from 'react';
import { reportError } from '../data/report.js';

const loaders = [];
const RELOADED = 'ledger.chunkReload';

/** 載不到（通常是剛更新版本，舊的檔案已經沒了）：重新整理一次就會換成新版 */
async function load(fn) {
  try {
    const m = await fn();
    try { sessionStorage.removeItem(RELOADED); } catch { /* ignore */ }
    return m;
  } catch (e) {
    let again = false;
    try { again = !sessionStorage.getItem(RELOADED) && navigator.onLine !== false; if (again) sessionStorage.setItem(RELOADED, '1'); } catch { /* ignore */ }
    if (again) { location.reload(); return new Promise(() => {}); }
    e.chunk = true;
    throw e;
  }
}

/** lazyPage(() => import('./X.jsx'), '匯出名稱') */
export function lazyPage(fn, name = 'default') {
  loaders.push(fn);
  return reactLazy(() => load(fn).then((m) => ({ default: m[name] })));
}

export function warmPages() {
  const t = setTimeout(async () => { for (const fn of loaders) await fn().catch(() => {}); }, 3500);
  return () => clearTimeout(t);
}

/** 包住每一頁：這頁壞掉或載不到時，只有這頁顯示提示，底部選單還能用；換頁就恢復 */
export class PageFrame extends Component {
  constructor(p) { super(p); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err) { reportError(err); }
  render() {
    const { err } = this.state;
    if (err && !err.chunk) return <div className="auth"><p className="center">此頁面發生錯誤<br />你的資料不受影響，可先使用其他頁面</p><button type="button" className="btn primary" onClick={() => location.reload()}>重新整理</button></div>;
    if (err) return <div className="auth"><p className="center">頁面載入失敗，請確認網路連線</p><button type="button" className="btn primary" onClick={() => location.reload()}>再試一次</button></div>;
    return <Suspense fallback={null}>{this.props.children}</Suspense>;
  }
}
