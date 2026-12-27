// 開了手機通知的裝置：打開 app 或資料有變時，更新「哪幾天要提醒」和存在手機上的名稱。沒開通知就什麼都不做
import { useEffect, useMemo, useRef } from 'react';
import { useLedger } from '../store.jsx';
import { readBills } from '../lib/bills.js';
import { billNotes } from '../lib/notify.js';
import { bookKeys } from '../lib/splitbook.js';
import { todayStr } from '../lib/dates.js';
import { currentSub, savePlan } from '../data/push.js';

export function NotifySync() {
  const { data, backend } = useLedger();
  const push = backend.pending ? null : backend.push;
  const s = data?.settings;
  const bill = useMemo(() => (push && data ? billNotes(readBills(s), { accById: data.accById, txns: data.transactions }, todayStr()) : null), [push, data]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = push && data ? JSON.stringify([bill, (s.splitBooks ?? []).map((b) => [b.token, b.name])]) : null;
  const saved = useRef(false); // 訂閱偶爾會換網址，每次打開 app 重新登記一次
  useEffect(() => {
    if (!key) return undefined;
    let last = 0;
    const run = async () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60e3) return;
      last = Date.now();
      try {
        const sub = await currentSub(); if (!sub) return;
        const book = {};
        for (const b of (s.splitBooks ?? []).slice(-50)) book[(await bookKeys(b.token)).lookup] = b.name ?? '分帳本';
        await savePlan({ bill, book });
        if (!saved.current) { await push.on(sub.toJSON()); saved.current = true; }
        await push.sync({ bill_days: Object.keys(bill), books: Object.keys(book) });
      } catch { /* 沒網路：下次打開再更新 */ }
    };
    const t = setTimeout(run, 4000);
    document.addEventListener('visibilitychange', run);
    addEventListener('mountney-push', run);
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', run); removeEventListener('mountney-push', run); };
  }, [key, push]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
