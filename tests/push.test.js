// 手機通知：加密照標準文件的範例對過；提醒日期；錯誤回報不帶內容
import { expect, test } from 'bun:test';
import { b64u, encrypt, newKeys, send, unb64u, vapid } from '../supabase/functions/push/webpush.mjs';
import { billNotes, cleanError, deviceOf } from '../src/lib/notify.js';

test('推播加密：跟 RFC 8291 附錄 A 的範例一模一樣', async () => {
  const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8'; const raw = unb64u(pub);
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(raw.slice(1, 33)), y: b64u(raw.slice(33)) }; const EC = { name: 'ECDH', namedCurve: 'P-256' };
  const keys = { publicKey: await crypto.subtle.importKey('raw', raw, EC, true, []), privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, EC, false, ['deriveBits']) };
  const out = await encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, { salt: unb64u('DGv6ra1nlYgDCS1FRnbzlw'), keys });
  expect(b64u(out)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('發送者簽章驗得過；這台不收了會說 gone', async () => {
  const k = await newKeys(); const h = await vapid('https://web.push.apple.com/abc', k);
  const [, t, pub] = /^vapid t=(.+), k=(.+)$/.exec(h); const [a, b, sig] = t.split('.');
  const key = await crypto.subtle.importKey('raw', unb64u(pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), new TextEncoder().encode(`${a}.${b}`))).toBe(true);
  expect(JSON.parse(new TextDecoder().decode(unb64u(b))).aud).toBe('https://web.push.apple.com');
  const sub = { endpoint: 'https://web.push.apple.com/abc', p256dh: k.pub, auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  expect(await send(sub, { none: true }, k, async () => new Response('', { status: 410 }))).toBe('gone');
  expect(await send(sub, { none: true }, k, async () => new Response('', { status: 201 }))).toBe('ok');
});

const ctx = { accById: new Map(), txns: [] }; const T = '2026-03-01';
const bill = (o) => ({ id: o.name, kind: 'utility', every: 1, day: Number(o.due.slice(8)), remind: 3, paid: [], ...o });
test('帳單提醒：提早幾天照設定，再加到期前一天', () => {
  const n = billNotes([bill({ name: '電費', due: '2026-03-10', every: 0 })], ctx, T);
  expect(n).toEqual({ '2026-03-07': '電費 3 天後到期', '2026-03-09': '電費明天到期' });
});
test('同一天好幾張合在一起；不提醒的、繳完的不算；下一期也排好', () => {
  const n = billNotes([bill({ name: '甲', due: '2026-03-10', remind: 1 }), bill({ name: '乙', due: '2026-03-10', remind: 1, every: 0 }), bill({ name: '丙', due: '2026-03-10', remind: -1 }), bill({ name: '丁', due: '2026-03-10', ended: true }), bill({ name: '戊', due: '2026-03-09', remind: 0, every: 0 })], ctx, T);
  expect(n['2026-03-09']).toBe('戊今天到期，甲、乙明天到期'); expect(n['2026-04-09']).toBe('甲明天到期'); expect(JSON.stringify(n)).not.toMatch(/丙|丁/);
});
test('錯誤回報：只有類型和位置，內容不會帶出去', () => {
  const e = new TypeError('找不到「午餐」120'); e.stack = 'TypeError: 找不到「午餐」120\n    at 午餐 (https://x.io/assets/main-ab12.js:10:200)\n    at https://x.io/assets/Bills-9z.js?v=1:3:4';
  expect(cleanError(e)).toEqual({ kind: 'TypeError', at: 'main-ab12.js:10:200 > Bills-9z.js:3:4' });
  expect(cleanError('字串')).toEqual({ kind: 'Error', at: '' });
  expect(deviceOf('Mozilla/5.0 (iPhone; CPU iPhone OS 26_4 like Mac OS X)')).toBe('iOS 26.4');
});
