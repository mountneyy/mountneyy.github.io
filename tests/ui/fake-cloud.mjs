// 假的 Mountney Cloud：規則跟 cloud/migrations 一樣，資料放在記憶體。單元測試和瀏覽器測試共用
export class FakeCloud {
  constructor() { this.v = new Map(); this.days = new Map(); this.mail = new Map(); this.codes = new Map(); this.calls = []; this.down = false; this.mailOn = false; this.full = false; }
  own(b) { const x = this.v.get(b.p_id); return x && x.auth === b.p_auth ? x : null; }
  call(path, b) {
    this.calls.push([path, b]);
    if (this.down) throw new Error('Failed to fetch');
    const fn = path.split('/').pop(); const err = (m) => { throw Object.assign(new Error(m), { status: 400 }); };
    if (fn === 'mail-code') { if (b.check) return { ready: this.mailOn }; const c = String(100000 + this.codes.size); this.codes.set(b.email.toLowerCase(), c); return { ok: true }; }
    if (fn === 'vault_put') {
      const x = this.v.get(b.p_id);
      if (!x) { if (b.p_rev) return { gone: true }; if (this.full) err('雲端同步名額已滿，請稍後再試'); this.v.set(b.p_id, { auth: b.p_auth, rev: 1, data: b.p_data }); return { rev: 1 }; }
      if (x.auth !== b.p_auth) err('沒有權限'); if (x.rev !== b.p_rev) return { conflict: true, rev: x.rev };
      x.data = b.p_data; x.rev += 1; return { rev: x.rev };
    }
    if (fn === 'vault_get') { const x = this.own(b); return !x ? { gone: true } : x.rev === b.p_rev ? { rev: x.rev } : { rev: x.rev, data: x.data }; }
    if (fn === 'vault_info') { const x = this.own(b); return !x ? { gone: true } : { at: new Date().toISOString(), mail: [...this.mail.values()].some((m) => m.id === b.p_id), days: [...(this.days.get(b.p_id) ?? new Map()).keys()] }; }
    if (fn === 'vault_day') return this.own(b) ? this.days.get(b.p_id)?.get(b.p_day) ?? null : null;
    if (fn === 'vault_delete') { if (this.own(b)) this.v.delete(b.p_id); return null; }
    if (fn === 'mail_link') { if (this.codes.get(b.p_mail.toLowerCase()) !== b.p_code) return { wrong: true }; const m = this.mail.get(b.p_mail.toLowerCase()); if (m && m.id !== b.p_id) return { taken: true }; this.mail.set(b.p_mail.toLowerCase(), { id: b.p_id, key: b.p_key }); return { ok: true }; }
    if (fn === 'mail_open') { if (this.codes.get(b.p_mail.toLowerCase()) !== b.p_code) return { wrong: true }; const m = this.mail.get(b.p_mail.toLowerCase()); return m ? { key: m.key } : { none: true }; }
    if (fn === 'mail_unlink') { for (const [k, m] of this.mail) if (m.id === b.p_id) this.mail.delete(k); return null; }
    return err(`沒有 ${fn}`);
  }
  /** Playwright：await route('…', (r) => cloud.handle(r)) */
  async handle(route) {
    const req = route.request(); const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
    try { return route.fulfill({ status: 200, headers: h, body: JSON.stringify(this.call(new URL(req.url()).pathname, req.postDataJSON())) }); } catch (e) { return e.status ? route.fulfill({ status: e.status, headers: h, body: JSON.stringify({ message: e.message }) }) : route.abort(); }
  }
}
