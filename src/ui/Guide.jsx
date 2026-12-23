// 新手引導：第一次打開先設好帳戶餘額、記第一筆（可以跳過），和每個功能第一次點進去時的小提示（按「知道了」就不再出現）。
// 記在設定：onboardingDone、tipsSeen（看過的提示）、tipsOff（全部不要提示）。
import { useState } from 'react';
import { useLedger } from '../store.jsx';
import { Tile, useAction, useUI } from './kit.jsx';

/** route 名稱 → 第一次進來的提示 */
const TIPS = {
  accounts: '點帳戶看明細，餘額跟實際不一樣時，裡面可以按「餘額不對？」校正。信用卡的負數是還沒繳的卡費，繳卡費記成「轉帳」。',
  transactions: '可以搜尋備註，「篩選」裡可以選帳戶、分類、金額。點一筆就能修改或刪除。',
  reports: '看錢花到哪裡去，點分類可以往下看細項。',
  budget: '設定每個月可以花多少，首頁會顯示這個月還剩多少。',
  stocks: '手上已經有的用「期初持股」輸入，之後買賣用「買進／賣出」，市值和損益會自動算。',
  templates: '把常記的東西存成範本，首頁按一下就記好，或帶入表單再改。',
  categories: '點分類可以改名、加子分類、或封存不用的。',
  goals: '設一個存錢目標，看看離目標還差多少。',
  bills: '房租、薪水、訂閱、卡費、水電、保險、稅金都放這裡。時間到首頁會提醒，按一下就記好。',
  people: '旅行、分帳、幫人先付的都在這裡，會算好誰要給誰。',
  trips: '設好日期，那幾天花的錢會自動加起來。跟別人去就把連結傳給他們一起記，最後會算好誰要給誰。',
  taxyear: '把這一年的薪水、保險費、看醫生、房租加起來，5 月報稅時不用到處翻。',
  import: '從 CWMoney 或 Money+ 匯出的檔案可以在這裡匯入，之前的紀錄就不用重打。',
  cards: '照下面的步驟設定一次，之後刷卡就會自動進「待確認」。',
  settings: '外觀、首頁要顯示什麼、記帳預設都在這裡。',
};

const START = [ // 新帳號：錢現在放在哪裡。填了金額的才建帳戶
  { key: 'cash', name: '現金', type: 'cash', icon: 'cash' },
  { key: 'bank', name: '銀行', type: 'bank', icon: 'bank' },
  { key: 'epay', name: '電子支付', type: 'e_payment', icon: 'phone', hint: '悠遊卡、LINE Pay' },
  { key: 'card', name: '信用卡', type: 'credit_card', icon: 'card', hint: '還沒繳的卡費' },
];
const amountOf = (v) => { const n = Number(String(v ?? '').replace(/[,\s$]/g, '')); return v && Number.isFinite(n) ? Math.abs(n) : null; };

export function MoneyFields({ value, onChange }) {
  return (
    <div className="guide-money">
      {START.map((s) => (
        <label key={s.key}>
          <Tile name={s.icon} size={34} />
          <span className="grow">{s.name}{s.hint && <small className="muted">{s.hint}</small>}</span>
          <input className="input num" inputMode="numeric" placeholder="0" aria-label={`${s.name}金額`} value={value[s.key] ?? ''} onChange={(e) => onChange({ ...value, [s.key]: e.target.value })} />
        </label>
      ))}
    </div>
  );
}
/** 填的是「現在」有多少：已經記過的帳要扣回去，餘額才會剛好等於填的數字 */
export async function saveMoney(money, data, actions) {
  for (const s of START) {
    const n = amountOf(money[s.key]); if (n == null) continue;
    const now = s.type === 'credit_card' ? -n : n;
    const have = data.accounts.find((a) => a.type === s.type && a.name === s.name);
    if (have) await actions.updateRow('accounts', have.id, { opening_balance: Math.round((now - ((data.balances.get(have.id) ?? 0) - Number(have.opening_balance || 0))) * 100) / 100 });
    else await actions.saveAccount({ name: s.name, type: s.type, currency: 'TWD', opening_balance: now, hidden: false });
  }
}

export function Onboarding() {
  const { data, user, actions } = useLedger();
  const { openEntry } = useUI();
  const [i, setI] = useState(0);
  const [closing, setClosing] = useState(false);
  const [money, setMoney] = useState({});
  const [run, busy] = useAction();
  if (!data || data.settings.onboardingDone || closing) return null;
  const fresh = !data.transactions.length; // 已經有資料的人（匯入過、換手機）不用再問一次
  const steps = fresh ? ['hello', 'money', 'first'] : ['hello'];
  const step = steps[i];
  const done = () => { setClosing(true); actions.updateSettings({ onboardingDone: true }).catch(() => {}); };
  const next = () => (i === steps.length - 1 ? done() : setI(i + 1));
  const saveStep = () => run(async () => { await saveMoney(money, data, actions); next(); });
  return (
    <div className="guide-mask" role="dialog" aria-modal="true" aria-label="新手引導">
      <div className="guide-card">
        <button type="button" className="link guide-skip" onClick={done}>跳過</button>
        {steps.length > 1 && <div className="guide-dots" aria-hidden="true">{steps.map((k) => <i key={k} className={k === step ? 'on' : ''} />)}</div>}
        {step === 'hello' && (
          <>
            <h2>{user.demo ? '這是範例' : '歡迎使用 Mountney'}</h2>
            <p>{user.demo ? '裡面的錢和記錄都是編的，隨便點、隨便改都沒關係。' : `花了多少、還剩多少，打開就看得到。${fresh ? '先花半分鐘把帳戶設好。' : '你的紀錄都在，可以直接用。'}`}</p>
          </>
        )}
        {step === 'money' && (
          <>
            <h2>你現在有多少錢？</h2>
            <p>填大概就好，之後都能改。沒有的留空。</p>
            <MoneyFields value={money} onChange={setMoney} />
          </>
        )}
        {step === 'first' && (
          <>
            <h2>記第一筆看看</h2>
            <p>今天花的第一筆錢是什麼？打金額、選分類就好。以前用別的記帳 App，可以到「更多 › 匯入和匯出」把紀錄搬過來。</p>
          </>
        )}
        <div className="row-flex" style={{ gap: 8 }}>
          {step === 'first' && <button type="button" className="btn grow" onClick={done}>先逛逛</button>}
          <button type="button" className="btn primary grow" disabled={busy} onClick={() => { if (step === 'money') saveStep(); else if (step === 'first') { done(); openEntry({}); } else next(); }}>
            {step === 'first' ? '記一筆' : i === steps.length - 1 ? '開始使用' : '下一步'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function RouteTip({ route }) {
  const { data, actions } = useLedger();
  const [hidden, setHidden] = useState({});
  const st = data?.settings;
  const text = TIPS[route];
  if (!st || !text || !st.onboardingDone || st.tipsOff || (st.tipsSeen ?? []).includes(route) || hidden[route]) return null;
  const seen = () => {
    setHidden((h) => ({ ...h, [route]: true }));
    actions.updateSettings({ tipsSeen: [...new Set([...(st.tipsSeen ?? []), route])] }).catch(() => {});
  };
  const off = () => { setHidden((h) => ({ ...h, [route]: true })); actions.updateSettings({ tipsOff: true }).catch(() => {}); };
  return (
    <div className="guide-tip" role="status">
      <div className="grow">
        <b>提示</b>
        <div>{text}</div>
        <button type="button" className="link small" onClick={off}>不要再顯示提示</button>
      </div>
      <button type="button" className="btn small primary" onClick={seen}>知道了</button>
    </div>
  );
}
