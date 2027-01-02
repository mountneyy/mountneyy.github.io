// 新手引導：第一次打開先設好帳戶餘額、記第一筆（可以跳過），和每個功能第一次點進去時的小提示（按「知道了」就不再出現）。
// 記在設定：onboardingDone、tipsSeen（看過的提示）、tipsOff（全部不要提示）。
import { useState } from 'react';
import { useLedger } from '../store.jsx';
import { Tile, useAction, useUI } from './kit.jsx';

/** route 名稱 → 第一次進來的提示 */
const TIPS = {
  accounts: '點選帳戶可查看明細與校正餘額。信用卡的負數為未繳卡費，繳款請記為「轉帳」。',
  transactions: '可搜尋備註，或依帳戶、分類、金額篩選。點選任一筆即可編輯或刪除。',
  reports: '檢視各分類的收支占比，點選分類可查看細項。',
  budget: '設定每月預算後，首頁會顯示剩餘額度。',
  stocks: '先登錄既有持股，之後以「買進」「賣出」記錄交易，損益自動計算。',
  templates: '將常用交易存為範本，可一鍵記帳或帶入後編輯。',
  categories: '點選分類可重新命名、新增子分類或隱藏。',
  goals: '設定儲蓄目標並追蹤進度。',
  bills: '管理房租、薪資、訂閱、卡費、保險與稅金，到期時於首頁提醒。',
  people: '旅行、室友、聚會請建立群組，朋友點連結就能一起記；一頓飯、代買用單筆分帳。',
  trips: '旅行期間的支出會自動加總。點「邀請」傳連結，朋友免註冊就能一起記。',
  taxyear: '彙整全年所得、保險費、醫療費與房租，供 5 月報稅參考。',
  import: '可匯入 CWMoney 或 Money+ 的匯出檔，保留過往紀錄。',
  settings: '分類、刷卡自動記帳、外觀、備份都在這裡。',
};

const START = [ // 新帳號：錢現在放在哪裡。填了金額的才建帳戶
  { key: 'cash', name: '現金', type: 'cash', icon: 'cash' },
  { key: 'bank', name: '銀行', type: 'bank', icon: 'bank' },
  { key: 'epay', name: '電子支付', type: 'e_payment', icon: 'phone', hint: '悠遊卡、LINE Pay' },
  { key: 'card', name: '信用卡', type: 'credit_card', icon: 'card', hint: '目前未繳金額' },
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
            <p>{user.demo ? '內容皆為虛構資料，可自由操作。' : `輕鬆掌握每一筆收支。${fresh ? '先設定你的帳戶。' : '你的紀錄已載入，可直接使用。'}`}</p>
          </>
        )}
        {step === 'money' && (
          <>
            <h2>設定帳戶餘額</h2>
            <p>可填概略金額，之後隨時可修改。</p>
            <MoneyFields value={money} onChange={setMoney} />
          </>
        )}
        {step === 'first' && (
          <>
            <h2>新增第一筆紀錄</h2>
            <p>輸入金額並選擇分類即可。若曾使用其他記帳 App，可至「設定 › 匯入與匯出」匯入紀錄。</p>
          </>
        )}
        <div className="row-flex" style={{ gap: 8 }}>
          {step === 'first' && <button type="button" className="btn grow" onClick={done}>稍後再說</button>}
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
        <button type="button" className="link small" onClick={off}>不再顯示提示</button>
      </div>
      <button type="button" className="btn small primary" onClick={seen}>知道了</button>
    </div>
  );
}
