// 雲端同步的 Face ID：鑰匙 S 放在 Passkey 的 userHandle 裡，由 iCloud 鑰匙圈／Google 密碼管理工具保管和同步。
// 只有本人用 Face ID（或指紋、螢幕鎖）通過後，手機才會把它交回來。不需要伺服器驗證：拿得出 S 就是本人。
const TAG = [0x4d, 0x43, 1]; // 'MC' 版本 1：跟受邀帳號的 Passkey 區分（兩種都在同一個網域）

export const passkeySupported = () => typeof window !== 'undefined' && window.isSecureContext && !!window.PublicKeyCredential && !!navigator.credentials?.create;
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const human = (e) => {
  if (e?.name === 'NotAllowedError' || e?.name === 'AbortError') return Object.assign(new Error('已取消'), { cancel: true });
  if (e?.name === 'InvalidStateError') return new Error('此裝置已設定過 Passkey');
  return new Error('此裝置無法使用 Passkey，請確認已開啟螢幕鎖定與密碼自動填寫');
};

/** 建一把放著 S 的 Passkey。回傳 { synced }：會不會跟著帳號同步到其他裝置（false＝只在這台能用；null＝不知道） */
export async function savePasskey(secret) {
  const id = new Uint8Array(35); id.set(TAG); id.set(secret, 3);
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: {
      challenge: rnd(32), rp: { id: location.hostname, name: 'Mountney' }, user: { id, name: 'Mountney 帳本', displayName: 'Mountney 帳本' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, attestation: 'none', timeout: 120000,
    } });
  } catch (e) { throw human(e); }
  let synced = null;
  try { synced = !!(new Uint8Array(c.response.getAuthenticatorData())[32] & 0x08); } catch { /* 舊版瀏覽器沒有這個方法 */ }
  return { synced };
}

/** 跳出 Face ID，拿回 S */
export async function readPasskey() {
  let c;
  try { c = await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, userVerification: 'required', allowCredentials: [], timeout: 120000 } }); } catch (e) { throw human(e); }
  const h = new Uint8Array(c?.response?.userHandle ?? []);
  if (h.length !== 35 || TAG.some((x, i) => h[i] !== x)) throw new Error('此 Passkey 屬於受邀帳號，請改用「受邀帳號登入」');
  return h.slice(3);
}
