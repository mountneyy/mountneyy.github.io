// 假的 Supabase：攔下 app 送出去的請求，用記憶體裡的資料回答。測試不會碰到正式資料庫
import { randomUUID } from 'node:crypto';
import { UID } from './data.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const micros = (s) => { const m = /\.(\d+)/.exec(s); return Math.floor(Date.parse(s) / 1000) * 1e6 + Number((m?.[1] ?? '0').padEnd(6, '0').slice(0, 6)); };
let tick = 0;
const nowMicro = () => new Date().toISOString().replace('Z', `${String(tick = (tick + 1) % 1000).padStart(3, '0')}+00:00`);

export class FakeSupabase {
  constructor(db) { this.db = db; this.down = false; this.books = {}; this.calls = []; }
  async handle(route) {
    if (this.down) return route.abort();
    const q = route.request(); const u = new URL(q.url()); const p = u.pathname; const m = q.method();
    const H = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const J = (o, status = 200, h = {}) => route.fulfill({ status, headers: { ...H, 'content-type': 'application/json', ...h }, body: JSON.stringify(o) });
    if (m === 'OPTIONS') return route.fulfill({ status: 200, headers: H });
    let body = null; try { body = JSON.parse(q.postData() ?? 'null'); } catch { /* 不是 JSON */ }
    const user = { id: UID, email: 'stranger@example.com', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' };
    if (p.includes('/auth/v1/token')) {
      const exp = Math.floor(Date.now() / 1000) + 36000;
      return J({ access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, role: 'authenticated', aud: 'authenticated' })}.c2ln`, token_type: 'bearer', expires_in: 36000, expires_at: exp, refresh_token: 'r', user });
    }
    if (p.includes('/auth/v1/user')) return J(user);
    if (p.includes('/auth/v1/')) return J(m === 'GET' ? [] : {});
    const r = p.split('/rest/v1/')[1]; if (!r) return J({});
    this.calls.push({ m, r, body });
    if (r === 'rpc/e2ee_key') return J({ exempt: true });
    if (r === 'rpc/txn_stamp') return J({ n: this.db.transactions.length, s: String(this.db.transactions.reduce((a, x) => a + BigInt(micros(x.updated_at)), 0n)) });
    if (r.startsWith('rpc/split_')) return this.split(r.slice(10), body, J);
    if (r === 'rpc/push_get') return J({ key: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8', bills: true, trips: true, daily: true });
    if (r === 'rpc/signup_code') return J(this.admin ? 'testcode12345678' : null);
    if (r.startsWith('rpc/')) return J(null);
    const T = (this.db[r] ??= []); const key = r === 'profiles' ? 'user_id' : 'id';
    const sel = () => [...u.searchParams].reduce((rows, [k, v]) => {
      if (['select', 'order', 'offset', 'limit', 'columns', 'on_conflict'].includes(k)) return rows;
      if (v.startsWith('eq.')) return rows.filter((x) => String(x[k]) === v.slice(3));
      if (v.startsWith('gte.')) return rows.filter((x) => (v.includes('T') ? micros(x[k]) >= micros(v.slice(4)) : String(x[k]) >= v.slice(4)));
      if (v.startsWith('in.(')) { const z = new Set(v.slice(4, -1).split(',').map((a) => a.replaceAll('"', ''))); return rows.filter((x) => z.has(String(x[k]))); }
      return rows;
    }, T);
    const one = (q.headers().accept ?? '').includes('vnd.pgrst.object');
    if (m === 'GET') {
      let rows = [...sel()];
      for (const o of (u.searchParams.get('order') ?? '').split(',').filter(Boolean).reverse()) { const k = o.split('.')[0]; rows.sort((a, b) => (String(a[k]) < String(b[k]) ? -1 : String(a[k]) > String(b[k]) ? 1 : 0)); }
      const f = Number(u.searchParams.get('offset') ?? 0); const out = rows.slice(f, f + Number(u.searchParams.get('limit') ?? 1000));
      return J(one ? out[0] ?? null : out, 200, { 'content-range': `${f}-${f + out.length - 1}/${rows.length}` });
    }
    if (m === 'POST') {
      const out = []; const ignore = (q.headers().prefer ?? '').includes('ignore-duplicates');
      for (const x of [body].flat()) {
        const at = nowMicro(); const row = { user_id: UID, created_at: at, updated_at: at, ...x }; row[key] ??= randomUUID();
        const i = T.findIndex((y) => y[key] === row[key]);
        if (i >= 0 && ignore) continue;
        if (i >= 0) T.splice(i, 1);
        T.push(row); out.push(row);
      }
      return J(one ? out[0] : out, 201);
    }
    if (m === 'PATCH') { const out = sel(); for (const x of out) Object.assign(x, body, { updated_at: nowMicro() }); return J(one ? out[0] : out); }
    if (m === 'DELETE') { const z = new Set(sel()); this.db[r] = T.filter((x) => !z.has(x)); return J([]); }
    return J([]);
  }
  split(f, body, J) {
    const now = nowMicro(); const k = body?.p_lookup; const B = this.books;
    if (f === 'rate') return J(0.2);
    if (f === 'create') { B[k] = { enc: body.p_enc, rows: {} }; return J(null); }
    if (f === 'rename') { B[k].enc = body.p_enc; return J(null); }
    if (f === 'put') { B[k].rows[body.p_id] = { id: body.p_id, kind: body.p_kind, enc: body.p_enc, deleted: body.p_deleted, updated_at: now }; return J(now); }
    if (f === 'get') return J(B[k] ? { enc: B[k].enc, updated_at: now, now, rows: Object.values(B[k].rows).filter((x) => !body.p_since || micros(x.updated_at) > micros(body.p_since)) } : null);
    return J(null);
  }
}
