// 手機通知（Supabase Edge Function）。只有資料庫叫得動：
//   每天晚上的排程 {}、剛開通知時的確認 { test: 使用者 id }、第一次產生鑰匙 { init: true }
// 要通知誰、講什麼都由資料庫的 push_take 決定；這裡只負責加密和送出。
import { newKeys, send } from './webpush.mjs';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

async function rpc(name: string, args: unknown = {}) {
  const res = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!res.ok) throw new Error(`${name} ${res.status}`);
  const t = await res.text();
  return t ? JSON.parse(t) : null;
}

Deno.serve(async (req) => {
  const token = req.headers.get('x-cron-secret');
  if (!token || (await rpc('market_cron_ok', { token }).catch(() => false)) !== true) return new Response('forbidden', { status: 403 });
  const body = await req.json().catch(() => ({}));
  try {
    let keys = await rpc('push_keys');
    if (!keys) { const k = await newKeys(); keys = await rpc('push_keys', { p_pub: k.pub, p_priv: k.priv }); }
    if (body.init) return Response.json({ ok: true });
    const jobs = body.test ? [{ msg: { hi: true }, subs: await rpc('push_subs_of', { p_user: body.test }) }] : await rpc('push_take');
    const gone: string[] = []; const count: Record<string, number> = {};
    await Promise.all(jobs.flatMap((j: any) => (j.subs ?? []).map(async (s: any) => {
      const r = await send(s, j.msg, keys).catch((e: Error) => `fail ${e.name}`);
      const host = new URL(s.endpoint).hostname; count[`${host} ${r}`] = (count[`${host} ${r}`] ?? 0) + 1;
      if (r === 'gone') gone.push(s.id);
    })));
    if (gone.length) await rpc('push_gone', { p_ids: gone });
    console.log(JSON.stringify(count));
    return Response.json({ ok: true, count });
  } catch (e) {
    console.error((e as Error).message);
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
});
