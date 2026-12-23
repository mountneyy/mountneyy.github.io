// 新手引導：第一次打開的幾頁介紹（可以跳過），和每個功能第一次點進去時的小提示（按「知道了」就不再出現）。
// 記在設定：onboardingDone、tipsSeen（看過的提示）、tipsOff（全部不要提示）。
import { useState } from 'react';
import { useLedger } from '../store.jsx';

const SLIDES = [
  { title: '歡迎使用 Mountney', body: '記帳、看帳戶餘額、看股票，都在這裡。花一分鐘看一下怎麼用，也可以直接跳過，之後每個功能第一次點進去都會有小提示。' },
  { title: '記一筆', body: '按「＋」（少女風是右下角的筆），打金額、選分類就好。常記的東西可以存成「範本」，在首頁一鍵記好。幫朋友代墊時打開「分帳」，會自動記到「應收款」。' },
  { title: '待確認', body: '刷卡推播、固定收支（房租、訂閱）會先出現在首頁的「待確認」，看一下沒問題按「確認」就記好了。' },
  { title: '刷卡自動記帳', body: '銀行 App 的刷卡通知可以自動送進來，不用自己記。到「更多 › 刷卡自動記帳」照著步驟設定一次就好。' },
  { title: '你的資料', body: '金額、備註、帳戶和分類名稱會先加密才存到伺服器。忘記密碼就在登入畫面按「忘記密碼」用 Email 重設，資料不會不見。' },
];

/** route 名稱 → 第一次進來的提示 */
const TIPS = {
  home: '用下方的「＋」（少女風是右下角的筆）記一筆。待確認、預算、淨資產都在首頁；不想看本月收支可以到「設定 › 首頁」關掉。',
  accounts: '這裡是每個帳戶的餘額，點進去看明細。信用卡餘額是負的，代表還沒繳的卡費；繳卡費記成「轉帳」。',
  transactions: '可以搜尋備註、用帳戶或分類篩選。點一筆就能修改或刪除。',
  reports: '看錢花到哪裡去。點分類可以往下看細項，上面可以切換月、年。',
  budget: '設定每個月可以花多少，首頁會顯示這個月還剩多少。',
  stocks: '先到「帳戶」新增證券戶，再用「買進／賣出」記成交，市值和損益會自動算。上面的「今日」可以看每檔今天的漲跌。',
  groups: '出去玩或和室友分攤時建一個群組，誰付了什麼都記進來，最後會算出誰該給誰多少。跟你有關的部分會自動記進你的帳。',
  friends: '記一筆時打開「分帳」，朋友的部分就會記到這裡。朋友還錢時按「收回」。',
  templates: '把常記的東西存成範本，首頁按一下就記好，或帶入表單再改。',
  recurring: '房租、薪水這種固定收支，時間到會出現在首頁「待確認」，按確認才會記。',
  subscriptions: '記下訂閱的服務和費用，快到期時首頁會提醒。',
  categories: '點分類可以改名、加子分類、或封存不用的。',
  goals: '設一個存錢目標，看看離目標還差多少。',
  bills: '信用卡、水電、保險、稅金都放這裡，快到期首頁會提醒，繳完按「繳了」就順便記好帳。',
  trips: '設好日期，那幾天的花費會自動算進這趟。跟別人一起去就接一本分帳本：每筆記一次，你的部分會進自己的帳，最後也算得出誰給誰多少。',
  taxyear: '把這一年的薪水、保險費、看醫生、房租加起來，5 月報稅時不用到處翻。',
  import: '從 CWMoney 或 Money+ 匯出的檔案可以在這裡匯入，之前的紀錄就不用重打。',
  cards: '照下面的步驟設定一次，之後刷卡就會自動進「待確認」。',
  settings: '外觀、首頁要顯示什麼、記帳預設都在這裡。用不到「例外」的話可以在「報表」裡關掉。',
};

export function Onboarding() {
  const { data, actions, backend } = useLedger();
  const [i, setI] = useState(0);
  const [closing, setClosing] = useState(false);
  if (!data || data.settings.onboardingDone || closing) return null;
  const slides = SLIDES.filter((x) => x.title !== '你的資料' || backend?.encrypted);
  const done = () => { setClosing(true); actions.updateSettings({ onboardingDone: true }).catch(() => {}); };
  const s = slides[i];
  const last = i === slides.length - 1;
  return (
    <div className="guide-mask" role="dialog" aria-modal="true" aria-label="新手引導">
      <div className="guide-card">
        <button type="button" className="link guide-skip" onClick={done}>跳過</button>
        <div className="guide-dots" aria-hidden="true">{slides.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</div>
        <h2>{s.title}</h2>
        <p>{s.body}</p>
        <div className="row-flex" style={{ gap: 8 }}>
          {i > 0 && <button type="button" className="btn grow" onClick={() => setI(i - 1)}>上一步</button>}
          <button type="button" className="btn primary grow" onClick={() => (last ? done() : setI(i + 1))}>{last ? '開始使用' : '下一步'}</button>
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
