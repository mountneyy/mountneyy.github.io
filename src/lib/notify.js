// 手機通知的內容。帳單名稱只留在手機：伺服器只知道「哪幾天要提醒」，跳通知時由手機自己補上名稱
import { addDays } from './dates.js';
import { currentBill, defaultRemind, nextDue } from './bills.js';

const daysTo = (n) => (n === 0 ? '今天' : n === 1 ? '明天' : ` ${n} 天後`);

/** 接下來 60 天哪幾天要提醒：照帳單自己設定的提早天數，加上到期前一天 → { '2026-12-25': '電費明天到期' } */
export function billNotes(bills, ctx, today, days = 60) {
  const end = addDays(today, days); const by = new Map();
  const add = (at, name, left) => { if (at < today || at > end) return; if (!by.has(at)) by.set(at, new Map()); const m = by.get(at); m.set(left, [...(m.get(left) ?? []), name]); };
  for (const raw of bills) {
    if (raw.ended || !raw.due || raw.remind === -1) continue;
    let b = currentBill(raw, ctx, today);
    for (let i = 0; i < 4 && b && b.due <= addDays(end, 31); i++) {
      const ahead = b.remind ?? defaultRemind(b.kind);
      for (const n of new Set([ahead, Math.min(1, ahead)])) add(addDays(b.due, -n), b.name, n);
      const d = nextDue(b); b = d ? { ...b, due: d } : null;
    }
  }
  const text = (m) => [...m].sort((a, b) => a[0] - b[0]).map(([n, names]) => `${names.length > 3 ? `${names.slice(0, 2).join('、')}等 ${names.length} 張帳單` : names.join('、')}${daysTo(n)}到期`).join('，');
  return Object.fromEntries([...by].sort().map(([at, m]) => [at, text(m)]));
}

/** 錯誤回報：只留錯誤類型和程式位置。訊息可能帶到帳務內容，一律不送 */
export function cleanError(err) {
  const kind = String(err?.name ?? 'Error').replace(/[^A-Za-z ]/g, '').slice(0, 40) || 'Error';
  const at = [...String(err?.stack ?? '').matchAll(/([A-Za-z0-9_.-]+\.m?js)(?:\?[^:\s]*)?:(\d+):(\d+)/g)].slice(0, 5).map((m) => `${m[1]}:${m[2]}:${m[3]}`).join(' > ').slice(0, 300);
  return { kind, at };
}
/** 手機系統和版本（查問題用） */
export const deviceOf = (ua) => {
  const ios = /(?:iPhone|iPad).*? OS (\d+)_(\d+)/.exec(ua); if (ios) return `iOS ${ios[1]}.${ios[2]}`;
  const an = /Android (\d+)/.exec(ua); if (an) return `Android ${an[1]}`;
  const ch = /(Chrome|Firefox|Version)\/(\d+)/.exec(ua); return ch ? `${ch[1] === 'Version' ? 'Safari' : ch[1]} ${ch[2]}` : 'other';
};
