// 異地備份（Supabase Edge Function）。由資料庫排程（pg_cron）每天呼叫一次：
//   1. 拿資料庫裡最新的整份快照（backup_latest）
//   2. gzip 壓縮後用 AES-256-GCM 加密。密碼由資料庫產生（backup_secret），沒有密碼就不上傳
//   3. 推到「私人」GitHub repo：daily/2026/12/2026-12-23.glbk，只留最近 35 天
//   4. 結果記到 backup.log（backup_mark_offsite），app 會顯示上次成功的時間
// 需要的 Edge Function secrets：BACKUP_GITHUB_TOKEN、BACKUP_GITHUB_REPO（owner/repo）
// backup-crypto.mjs、backup-github.mjs 從 scripts/ 複製過來。
import { packBackup, readBackup, toBase64 } from './backup-crypto.mjs';
import { pushBackup } from './backup-github.mjs';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TOKEN = Deno.env.get('BACKUP_GITHUB_TOKEN') ?? '';
const REPO = Deno.env.get('BACKUP_GITHUB_REPO') ?? '';

const rpc = async (fn: string, body: unknown = {}) => {
  const res = await fetch(`${URL_}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${fn}：HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
};

const gh = (path: string, init: RequestInit = {}) => fetch(`https://api.github.com${path}`, {
  ...init,
  headers: {
    Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'mountney-backup', ...(init.headers ?? {}),
  },
});

/** 台北日期 */
const taipeiDate = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 10);

async function run() {
  const missing = [!TOKEN && 'BACKUP_GITHUB_TOKEN', !REPO && 'BACKUP_GITHUB_REPO'].filter(Boolean);
  if (missing.length) throw new Error(`還沒設定：${missing.join('、')}`);
  if (!/^[\w.-]+\/[\w.-]+$/.test(REPO)) throw new Error('BACKUP_GITHUB_REPO 格式要是 owner/repo');
  const secret = await rpc('backup_secret');
  if (!secret?.pass) throw new Error('資料庫裡沒有備份密碼，不上傳沒加密的檔');

  const snap = await rpc('backup_latest');
  if (!snap) throw new Error('資料庫裡還沒有快照');
  const ageH = (Date.now() - new Date(snap.taken_at).getTime()) / 3600e3;

  const payload = { format: 'greenledger-backup', snapshot_id: snap.id, taken_at: snap.taken_at, checksum: snap.checksum, counts: snap.counts, data: snap.data };
  const want = JSON.stringify(payload);
  const { bytes, ext } = await packBackup(payload, secret.pass);
  // 上傳前先解開一次，確定這個檔真的還原得回來
  const opens = async (b: Uint8Array) => { if (JSON.stringify(await readBackup(b, secret.pass)) !== want) throw new Error('備份檔解不回原本的內容，不上傳'); };
  await opens(bytes);

  const day = taipeiDate(snap.taken_at);
  const { removed } = await pushBackup({
    gh, repo: REPO, path: `daily/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.${ext}`, base64: toBase64(bytes),
    message: `備份 ${day}（快照 #${snap.id}）`, today: day, purge: secret.saved === true,
    check: (b64: string) => opens(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))),
  });
  return `${day}，已加密（${Math.round(bytes.length / 1024)} KB，快照 #${snap.id}${removed ? `，清掉 ${removed} 個舊檔` : ''}${ageH > 26 ? `，⚠ 快照已經 ${Math.round(ageH)} 小時沒更新` : ''}）`;
}

Deno.serve(async (req) => {
  const token = req.headers.get('x-cron-secret');
  const ok = token && (await rpc('market_cron_ok', { token }).catch(() => false)) === true;
  if (!ok) return new Response('forbidden', { status: 403 });
  try {
    const detail = await run();
    await rpc('backup_mark_offsite', { p_ok: true, p_detail: detail });
    return Response.json({ ok: true, detail });
  } catch (e) {
    const msg = (e as Error).message;
    await rpc('backup_mark_offsite', { p_ok: false, p_detail: msg }).catch(() => {});
    console.error(`[backup] ${msg}`);
    return Response.json({ ok: false, error: msg }, { status: 500 });
  }
});
