// App 外框：決定用哪個後端（登入的 Supabase、自己手機裡的帳本、範例）、登入狀態、頁面切換、底部分頁列
import Budget from './pages/Budget.jsx';
import { useEffect, useMemo, useState } from 'react';
import { LedgerProvider, useLedger } from './store.jsx';
import { clearSnapshot, hasSnapshot } from './data/snapshot.js';
import { Cute, Icon, PinkProvider, UIProvider, addOverride, go, useRoute } from './ui/kit.jsx';
import { PinkAccounts, PinkHome, PinkMore } from './pages/Pink.jsx';
import EntrySheet from './ui/EntrySheet.jsx';
import RefundSheet from './ui/RefundSheet.jsx';
import { NewPassword } from './pages/Auth.jsx';
import Landing from './pages/Landing.jsx';
import { DeviceGuide } from './ui/Local.jsx';
import { createDeviceStore } from './data/devicestore.js';
import { seedBlank } from './data/blank.js';
import { remote } from './data/remote.js';
import { friendlyError } from './data/errors.js';
import Home from './pages/Home.jsx';
import Accounts, { AccountDetail } from './pages/Accounts.jsx';
import Transactions from './pages/Transactions.jsx';
import Reports, { ReportCategory, ReportTxns } from './pages/Reports.jsx';
import Stocks, { StockDetail, TradeSheet } from './pages/Stocks.jsx';
import { AutoHub, Categories, FilesHub, More, Templates } from './pages/Manage.jsx';
import Hamster, { HamsterAuto } from './pages/Hamster.jsx';
import Goals from './pages/Goals.jsx';
import { createLocalBackend } from './data/local.js';
import { E2EEGate } from './ui/E2EEGate.jsx';
import { Onboarding, RouteTip } from './ui/Guide.jsx';
import { APP, CLOUD, hasSupabase, SUPABASE, TRIAL_SERVER } from './config.js';
import { createCloud } from './data/cloud.js';
import { createCloudApi } from './data/cloudApi.js';
import { passkeySupported, readPasskey, savePasskey } from './data/webauthn.js';
import { CloudSync } from './ui/Cloud.jsx';
import { appearanceOf, statusBarColor } from './lib/themes.js';
import { PageFrame, lazyPage, warmPages } from './ui/lazy.jsx';
import { NotifySync } from './ui/NotifySync.jsx';

const Inbox = lazyPage(() => import('./pages/Inbox.jsx'));
const Year = lazyPage(() => import('./pages/Year.jsx'));
const Bills = lazyPage(() => import('./pages/Bills.jsx'));
const TaxYear = lazyPage(() => import('./pages/TaxYear.jsx'));
const Trips = lazyPage(() => import('./pages/Trips.jsx'));
const Worth = lazyPage(() => import('./pages/Worth.jsx'));
const People = lazyPage(() => import('./pages/Groups.jsx'));
const GroupDetail = lazyPage(() => import('./pages/Groups.jsx'), 'GroupDetail');
const SplitRoute = lazyPage(() => import('./pages/Groups.jsx'), 'SplitRoute');
const GuestSplit = lazyPage(() => import('./pages/SplitBook.jsx'), 'GuestSplit');
const Settings = lazyPage(() => import('./pages/Settings.jsx'), 'Settings');
const Export = lazyPage(() => import('./pages/Settings.jsx'), 'Export');
const Privacy = lazyPage(() => import('./pages/Settings.jsx'), 'Privacy');
const CardCapture = lazyPage(() => import('./pages/CardCapture.jsx'));
const Import = lazyPage(() => import('./pages/Import.jsx'));

const MODE_KEY = 'ledger.mode';
const THEME_KEY = 'ledger.theme';
const ACCENT_KEY = 'ledger.accent';
// 粉紅主題用 justfont 的「粉圓」圓體（Google Fonts，OFL 授權）；只在選粉紅時才下載
function loadPinkFont() {
  if (document.getElementById('pink-font')) return;
  const l = document.createElement('link');
  l.id = 'pink-font'; l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=Huninn&display=swap';
  document.head.appendChild(l);
}
// 打開 app 時先套上次的主題，不用等資料載完（避免先閃一下別的顏色）
try {
  const t = localStorage.getItem(THEME_KEY);
  if (t && t !== 'system') document.documentElement.dataset.theme = t;
  if (t === 'pink') loadPinkFont();
  const ac = localStorage.getItem(ACCENT_KEY);
  if (ac) document.documentElement.dataset.accent = ac;
} catch { /* ignore */ }
const LAST_USER = 'ledger.lastUser';
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* ignore */ } },
};

/** 從信裡的連結進來（驗證 Email、重設密碼） */
const AUTH_LINK = /access_token=|type=recovery|error_description=|[?&]code=/.test(location.href);
/** 這個瀏覽器登入過（就算其他記號不見了，也不要給他一本空白的） */
const hasSession = () => { try { return Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)); } catch { return false; } };
const clearHash = () => { if (location.hash) history.replaceState(null, '', location.pathname + location.search); };

/** 秒開時還沒連上線的後端：只拿來先畫出存好的資料 */
const PENDING_BACKEND = { kind: 'supabase', pending: true, passkey: { supported: false } };

/** 沒網路、連 supabase-js 都載不到時：用最後一次的快取資料，只能看不能改 */
function offlineBackend(user) {
  const no = () => Promise.reject(new Error('offline'));
  return {
    kind: 'supabase', offline: true, getUser: async () => user, onAuth: () => () => {}, loadAll: no, loadShared: no,
    insert: no, update: no, remove: no, removeImported: no, deleteAccount: no, signOut: async () => { store.set(LAST_USER, null); location.reload(); },
    passkey: { supported: false },
  };
}

const TABS = [
  { name: 'home', label: '首頁', icon: 'home' },
  { name: 'accounts', label: '帳戶', icon: 'wallet' },
  { name: 'add', label: '記一筆', icon: 'plus' },
  { name: 'reports', label: '報表', icon: 'chart' },
  { name: 'more', label: '更多', icon: 'more' },
];
// 粉紅主題的底部分頁（記一筆改成首頁右下角的鉛筆）
const PINK_TABS = [
  { name: 'home', label: '記帳本', icon: 'book' },
  { name: 'accounts', label: '錢包', icon: 'wallet' },
  { name: 'reports', label: '圖表分析', icon: 'pie' },
  { name: 'more', label: '更多', icon: 'more' },
];
const TAB_OF = { budget: 'more', rcat: 'reports', rtx: 'reports', account: 'accounts', transactions: 'more', stocks: 'more', stock: 'more', templates: 'more', recurring: 'more', subscriptions: 'more', categories: 'more', import: 'more', inbox: 'more', cards: 'more', friends: 'more', groups: 'more', group: 'more', split: 'more', hamster: 'more', worth: 'accounts', goals: 'more', people: 'more', auto: 'more', files: 'more', bills: 'more', taxyear: 'more', trips: 'more', year: 'reports', export: 'more', settings: 'more', privacy: 'more' };

function Shell({ openEntry }) {
  const { status, data, actions, backend } = useLedger();
  const route = useRoute();
  const look = appearanceOf(data?.settings);
  const theme = look.girly ? 'pink' : look.mode;
  const pink = look.girly;
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    store.set(THEME_KEY, theme === 'system' ? null : theme);
    if (theme === 'pink') loadPinkFont();
    document.documentElement.dataset.accent = look.accent;
    store.set(ACCENT_KEY, look.accent);
    // 手機最上面狀態列的顏色
    document.querySelectorAll('meta[name=theme-color]').forEach((meta) => {
      if (!meta.dataset.orig) meta.dataset.orig = meta.content;
      meta.content = statusBarColor(look) ?? meta.dataset.orig;
    });
  }, [theme, look.accent]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => warmPages(), []);
  if (status.loading && !data) return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (status.error && !data) {
    return (
      <div className="auth">
        <div className="notice warn">{status.error}</div>
        <button className="btn primary" onClick={() => actions?.reload?.() ?? location.reload()}>重試</button>
        <button className="btn" onClick={() => backend.signOut()}>登出</button>
      </div>
    );
  }
  let page;
  switch (route.name) {
    case 'accounts': page = pink ? <PinkAccounts /> : <Accounts />; break;
    case 'account': page = <AccountDetail id={route.arg} key={route.arg} />; break;
    case 'transactions': page = <Transactions />; break;
    case 'reports': page = <Reports />; break;
    case 'rcat': page = <ReportCategory id={route.arg} key={route.arg} />; break;
    case 'rtx': page = <ReportTxns id={route.arg} key={route.arg} />; break;
    case 'more': page = pink ? <PinkMore /> : <More />; break;
    case 'budget': page = <Budget />; break;
    case 'stocks': page = <Stocks />; break;
    case 'stock': page = <StockDetail id={route.arg} key={route.arg} />; break;
    case 'templates': page = <Templates />; break;
    // 舊網址：固定收支、訂閱都併到同一頁
    case 'recurring': case 'subscriptions': page = <Bills arg="bill" />; break;
    case 'auto': page = <AutoHub />; break;
    case 'files': page = <FilesHub />; break;
    case 'categories': page = <Categories />; break;
    case 'import': page = <Import />; break;
    case 'inbox': page = <Inbox />; break;
    case 'cards': page = <CardCapture arg={route.arg} />; break;
    case 'people': case 'friends': case 'groups': page = <People />; break;
    case 'group': page = <GroupDetail id={route.arg} key={route.arg} />; break;
    case 'split': page = <SplitRoute token={route.arg} key={route.arg} />; break;
    case 'hamster': page = <Hamster />; break;
    case 'worth': page = <Worth />; break;
    case 'goals': page = <Goals />; break;
    case 'bills': page = <Bills arg={route.arg} />; break;
    case 'taxyear': page = <TaxYear />; break;
    case 'trips': page = route.arg ? <Trips id={route.arg} key={route.arg} /> : <People />; break;
    case 'year': page = <Year />; break;
    case 'export': page = <Export />; break;
    case 'settings': page = <Settings arg={route.arg} />; break;
    case 'privacy': page = <Privacy />; break;
    default: page = pink ? <PinkHome /> : <Home />;
  }
  page = <PageFrame key={route.name || 'home'}>{page}</PageFrame>;
  const current = TAB_OF[route.name] ?? (TABS.some((t) => t.name === route.name) ? route.name : 'home');
  const banners = (
    <>
      {status.warning && <div className="notice warn banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>{status.warning}</div>}
      {status.offline ? (
        <div className="notice warn banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>
          離線中：紀錄暫存於此裝置，連線後自動上傳{status.queued ? `（${status.queued} 筆待上傳）` : ''}
        </div>
      ) : status.queued > 0 && (
        <div className="notice banner" style={{ marginTop: 'calc(env(safe-area-inset-top) + 8px)' }}>{status.queued} 筆離線紀錄上傳中…</div>
      )}
    </>
  );
  if (pink) {
    const onHome = current === 'home';
    return (
      <div className="app pink-app">
        {banners}
        {page}
        <RouteTip route={route.name || 'home'} />
        <Onboarding />
        <HamsterAuto route={route.name} />
        {onHome && (
          <button type="button" className="pink-fab" aria-label="記一筆" onClick={() => openEntry({})}><Cute name="pencil" /></button>
        )}
        <nav className="pink-tabbar" aria-label="主選單">
          {PINK_TABS.map((t) => (
            <button key={t.name} className="ptab" aria-current={current === t.name ? 'page' : undefined} onClick={() => go(t.name)}>
              <Cute name={t.icon} />{t.label}
            </button>
          ))}
        </nav>
      </div>
    );
  }
  return (
    <div className="app">
      {banners}
      {page}
      <RouteTip route={route.name || 'home'} />
      <Onboarding />
      <HamsterAuto route={route.name} />
      <div className="tabbar">
        <nav aria-label="主選單">
          {TABS.map((t) => (t.name === 'add' ? (
            <button key={t.name} className="tab tab-add" aria-label="記一筆" onClick={() => (addOverride.fn ? addOverride.fn() : openEntry({}))}>
              <span><Icon name="plus" /></span>
            </button>
          ) : (
            <button key={t.name} className="tab" aria-current={current === t.name ? 'page' : undefined} onClick={() => go(t.name)}>
              <Icon name={t.icon} />{t.label}
            </button>
          )))}
        </nav>
      </div>
    </div>
  );
}

/** 把「是不是粉紅主題」傳給所有元件（Tile 會換成彩色圖示） */
function ThemeBridge({ children }) {
  const { data } = useLedger();
  return <PinkProvider value={appearanceOf(data?.settings).girly}>{children}</PinkProvider>;
}

function SignedIn({ backend, user }) {
  const [entry, setEntry] = useState(null);
  const [trade, setTrade] = useState(null);
  // key：連續開兩次記一筆（例如「再記一筆」）時重新建立表單，才會帶入新的資料
  const extra = useMemo(() => ({ openEntry: (o = {}) => setEntry({ ...o, key: Date.now() }), openTrade: (o = {}) => setTrade(o) }), []);
  return (
    <LedgerProvider backend={backend} user={user} key={user.id}>
      <ThemeBridge>
        <UIProvider extra={extra}>
          <Shell openEntry={extra.openEntry} />
          <DeviceGuide />
          <CloudSync />
          {entry && (entry.refundFor || entry.original?.refund_of
            ? <RefundSheet key={entry.key} originalId={entry.refundFor?.id} refundId={entry.original?.refund_of ? entry.original.id : null} onClose={() => setEntry(null)} />
            : <EntrySheet key={entry.key} original={entry.original} initial={entry.initial} onSaved={entry.onSaved} onClose={() => setEntry(null)} />)}
          <NotifySync />
          {trade && <TradeSheet original={trade.original} initial={trade.initial} onClose={() => setTrade(null)} />}
        </UIProvider>
      </ThemeBridge>
    </LedgerProvider>
  );
}

export default function App() {
  const local = useMemo(() => createLocalBackend(), []); // 範例
  const device = useMemo(() => { // 自己的帳本，存在這支手機；開了雲端同步的會另外加密存一份到雲端
    const store = createDeviceStore(); const b = createLocalBackend({ device: store, fx: () => remote.trial?.fx() });
    if (!APP.demoOnly) b.cloud = createCloud({ local: b, store, api: createCloudApi(CLOUD), passkey: { supported: passkeySupported(), save: savePasskey, read: readPasskey } });
    return b;
  }, []);
  const [linked] = useState(() => location.hash.match(/^#\/?split\/([A-Za-z0-9_-]+)/)?.[1] ?? null);
  const [join] = useState(() => location.hash.match(/^#\/?join\/([A-Za-z0-9_-]{6,64})/)?.[1] ?? null);
  const [supa, setSupa] = useState(null);
  // 秒開：上次登入過、這台也存了資料，就先用存的資料把畫面打開，連線、驗證都在背景做
  const [state, setState] = useState(() => {
    let last = null;
    try { last = store.get(MODE_KEY) === 'supabase' ? JSON.parse(store.get(LAST_USER) || 'null') : null; } catch { last = null; }
    return last?.id && hasSupabase && hasSnapshot(last.id)
      ? { ready: true, backend: PENDING_BACKEND, user: last, recovery: false }
      : { ready: false, backend: null, user: null, recovery: false };
  });

  const startDevice = async () => {
    try {
      await device.ready;
      const u = await device.startDemo(seedBlank);
      store.set(MODE_KEY, 'device');
      navigator.storage?.persist?.().catch(() => {});
      setState({ ready: true, backend: device, user: u });
    } catch (e) { setState({ ready: true, backend: null, user: null, error: friendlyError(e) }); }
  };
  const startSample = async () => {
    const { seedDemo } = await import('./data/sample.js');
    const u = await local.startDemo(seedDemo);
    store.set(MODE_KEY, 'demo');
    setState({ ready: true, backend: local, user: u });
  };

  useEffect(() => {
    let off = () => {};
    let offLocal = () => {};
    (async () => {
      // 1. 不用登入的：範例、自己手機裡的帳本。沒登入過的人直接開一本空白的，馬上可以記
      const offs = [
        local.onAuth((u) => { if (!u) startDevice(); }),
        device.onAuth((u) => { if (!u) setState((s) => (s.backend === device ? { ...s, backend: null, user: null } : s)); }),
      ];
      offLocal = () => offs.forEach((f) => f());
      if (/^#\/?demo/.test(location.hash)) { clearHash(); await startSample(); }
      else if (store.get(MODE_KEY) === 'demo') {
        const u = await local.getUser();
        if (u) setState({ ready: true, backend: local, user: u }); else store.set(MODE_KEY, null);
      }
      // 從信裡的連結、邀請、分帳本、登入頁進來的，先不要開
      const mine = () => store.get(MODE_KEY) === 'device' && !AUTH_LINK;
      if (!['supabase', 'demo'].includes(store.get(MODE_KEY)) && !AUTH_LINK && !hasSession() && !join && !linked && !/^#\/?(login|install)/.test(location.hash)) await startDevice();
      // 2. Supabase
      if (!hasSupabase) { setState((s) => ({ ...s, ready: true })); return; }
      let sb;
      try {
        const { createSupabaseBackend } = await import('./data/supabase.js'); // 晚一點才執行：先把存好的資料畫出來
        sb = await createSupabaseBackend(SUPABASE);
      } catch {
        const last = store.get(LAST_USER);
        if (last && store.get(MODE_KEY) !== 'demo' && !mine()) setState({ ready: true, backend: offlineBackend(JSON.parse(last)), user: JSON.parse(last) });
        else setState((s) => ({ ...s, ready: true }));
        return;
      }
      setSupa(sb);
      if (TRIAL_SERVER) remote.trial = sb.trial;
      off = sb.onAuth((u, event) => {
        if (event === 'PASSWORD_RECOVERY') { setState((s) => ({ ...s, recovery: true })); return; }
        if (u && !(mine() && event === 'INITIAL_SESSION')) {
          store.set(MODE_KEY, 'supabase'); store.set(LAST_USER, JSON.stringify(u));
          setState((s) => (s.user?.id === u.id && s.backend === sb ? s : { ...s, ready: true, backend: sb, user: u }));
        } else if (event === 'SIGNED_OUT') {
          try { const last = JSON.parse(store.get(LAST_USER) || 'null'); if (last?.id) clearSnapshot(last.id); } catch { /* ignore */ }
          store.set(LAST_USER, null);
          setState((s) => (s.backend === sb ? { ...s, backend: null, user: null } : s));
        }
      });
      if (store.get(MODE_KEY) !== 'demo' && !mine()) {
        const u = await sb.getUser();
        if (u) { store.set(LAST_USER, JSON.stringify(u)); setState({ ready: true, backend: sb, user: u }); return; }
      }
      // 沒登入（或登入過期）：秒開的畫面收掉，回到登入頁
      setState((s) => (s.backend === PENDING_BACKEND ? { ...s, ready: true, backend: null, user: null } : { ...s, ready: true }));
    })();
    return () => { off(); offLocal(); };
  }, [local, device]);

  if (!state.ready) return <div className="auth"><p className="center muted">載入中…</p></div>;
  if (state.recovery && supa) return <NewPassword backend={supa} onDone={() => setState((s) => ({ ...s, recovery: false }))} />;
  // 沒登入、拿分帳本連結進來：直接當訪客用
  const signedIn = state.backend && state.user;
  if (linked && supa?.split && (!signedIn || state.user.device)) return <PageFrame><GuestSplit api={supa.split} token={linked} /></PageFrame>;
  if (!signedIn) {
    return <Landing supa={supa} join={join} error={state.error} onStart={() => { clearHash(); startDevice(); }} />;
  }
  return <E2EEGate backend={state.backend} user={state.user}>{(b) => <SignedIn backend={b} user={state.user} />}</E2EEGate>;
}
