// Web Push：內容加密（RFC 8291）和發送者簽章（VAPID，RFC 8292）。只用內建的 WebCrypto，不靠外部套件。
const te = new TextEncoder();
export const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const cat = (...a) => { const out = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { out.set(x, i); i += x.length; } return out; };
const EC = { name: 'ECDH', namedCurve: 'P-256' };

async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

/** 新的一組發送者鑰匙：{ pub（給瀏覽器）, priv（JWK 字串） } */
export async function newKeys() {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), priv: JSON.stringify(await crypto.subtle.exportKey('jwk', k.privateKey)) };
}

/** fixed：只有測試用（固定的 salt 和一次性鑰匙，拿來對標準文件的範例） */
export async function encrypt(text, { p256dh, auth }, fixed = null) {
  const ua = unb64u(p256dh); const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const eph = fixed?.keys ?? await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', ua, EC, false, []) }, eph.privateKey, 256));
  const ikm = await hkdf(unb64u(auth), shared, cat(te.encode('WebPush: info\0'), ua, pub), 32);
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(te.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, pub.length]), pub, body);
}

export async function vapid(endpoint, keys, now = Date.now()) {
  const seg = (o) => b64u(te.encode(JSON.stringify(o)));
  const head = `${seg({ typ: 'JWT', alg: 'ES256' })}.${seg({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://mountneyy.github.io' })}`;
  const k = await crypto.subtle.importKey('jwk', JSON.parse(keys.priv), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(head));
  return `vapid t=${head}.${b64u(sig)}, k=${keys.pub}`;
}

/** 發一則。回傳 'ok' | 'gone'（這台已經不收了，可以刪掉）| 'fail 狀態碼' */
export async function send(sub, payload, keys, fetcher = fetch) {
  const res = await fetcher(sub.endpoint, {
    method: 'POST', redirect: 'manual',
    headers: { TTL: '21600', Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: await vapid(sub.endpoint, keys) },
    body: await encrypt(JSON.stringify(payload), sub),
  });
  if (res.status === 404 || res.status === 410) return 'gone';
  return res.ok ? 'ok' : `fail ${res.status} ${(await res.text().catch(() => '')).slice(0, 80)}`;
}
