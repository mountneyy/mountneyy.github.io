// 寄 6 位數驗證碼（Mountney Cloud 的 Edge Function）。
// 寄信帳號放在 Edge Function secrets：MAIL_USER（Gmail 地址）、MAIL_PASS（Gmail 的應用程式密碼，不是登入密碼）
// 驗證碼由資料庫的 mail_new 產生和限制次數，這裡只負責寄。不記錄 Email，也不記錄驗證碼。
import nodemailer from 'npm:nodemailer@6.9.16';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ORIGINS = ['https://mountneyy.github.io'];

function reply(req: Request, body: unknown, status = 200) {
  const o = req.headers.get('origin') ?? '';
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': ORIGINS.includes(o) ? o : ORIGINS[0], 'access-control-allow-headers': 'content-type, apikey', 'access-control-allow-methods': 'POST', vary: 'origin' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply(req, null, 204);
  if (req.method !== 'POST') return reply(req, { error: '不支援' }, 405);
  const user = Deno.env.get('MAIL_USER'); const pass = Deno.env.get('MAIL_PASS')?.replace(/\s/g, '');
  const body = await req.json().catch(() => ({}));
  if (body.check) return reply(req, { ready: !!(user && pass) }); // app 用來決定要不要顯示 Email
  if (!user || !pass) return reply(req, { error: 'Email 登入尚未開放' }, 503);
  const ip = req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? '?';
  const res = await fetch(`${URL_}/rest/v1/rpc/mail_new`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_mail: String(body.email ?? ''), p_ip: ip }) });
  const r = await res.json().catch(() => null);
  if (!res.ok || !r) { console.error('mail_new', res.status); return reply(req, { error: '寄送失敗，請稍後再試' }, 500); }
  if (r.error) return reply(req, { error: r.error }, 429);
  try {
    const t = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
    await t.sendMail({
      from: { name: 'Mountney', address: user }, to: r.to, subject: `${r.code} 是你的 Mountney 驗證碼`,
      text: `你的驗證碼：${r.code}\n\n10 分鐘內有效。若非本人操作，請忽略此信。`,
      html: `<div style="font-family:-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif;max-width:420px;margin:0 auto;padding:32px 16px;color:#1f211e"><p style="margin:0 0 8px;font-size:15px">你的 Mountney 驗證碼</p><p style="margin:0 0 16px;font-size:34px;font-weight:700;letter-spacing:6px">${r.code}</p><p style="margin:0;font-size:14px;color:#6d716a">10 分鐘內有效。若非本人操作，請忽略此信。</p></div>`,
    });
    return reply(req, { ok: true });
  } catch (e) {
    console.error('smtp', (e as { code?: string }).code ?? (e as Error).name, (e as { responseCode?: number }).responseCode ?? '');
    return reply(req, { error: '寄送失敗，請稍後再試' }, 502);
  }
});
