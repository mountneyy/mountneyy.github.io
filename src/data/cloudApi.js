// 連到 Mountney Cloud。只傳帳本編號、證明、密文；鑰匙不會出現在這裡（連結 Email 時除外，見隱私權政策）
export function createCloudApi({ url, key }) {
  const post = async (path, body) => {
    const res = await fetch(`${url}${path}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => null);
    if (!res.ok) throw new Error(/[一-鿿]/.test(j?.message ?? j?.error ?? '') ? j.message ?? j.error : '雲端服務暫時無法使用，請稍後再試');
    return j;
  };
  const rpc = (fn, body) => post(`/rest/v1/rpc/${fn}`, body);
  const who = (v) => ({ p_id: v.id, p_auth: v.auth });
  let ready = null;
  return {
    put: (v, rev, data) => rpc('vault_put', { ...who(v), p_rev: rev, p_data: data }),
    get: (v, rev) => rpc('vault_get', { ...who(v), p_rev: rev }),
    info: (v) => rpc('vault_info', who(v)),
    day: (v, day) => rpc('vault_day', { ...who(v), p_day: day }),
    remove: (v) => rpc('vault_delete', who(v)),
    /** 寄信設定好了沒（沒好就不顯示 Email） */
    mailReady: () => (ready ??= post('/functions/v1/mail-code', { check: true }).then((r) => !!r?.ready, () => false).then((ok) => { if (!ok) ready = null; return ok; })),
    mailCode: (email) => post('/functions/v1/mail-code', { email }),
    mailLink: (v, email, code, secret) => rpc('mail_link', { ...who(v), p_mail: email, p_code: code, p_key: secret }),
    mailOpen: (email, code) => rpc('mail_open', { p_mail: email, p_code: code }),
    mailUnlink: (v) => rpc('mail_unlink', who(v)),
  };
}
