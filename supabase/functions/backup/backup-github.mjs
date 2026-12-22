// 把備份檔推到私人 GitHub repo（Edge Function backup 用；改了要複製到 supabase/functions/backup/）
//   purge=false：只加今天的檔（管理者還沒抄備份密碼，舊檔先留著）
//   purge=true ：重寫成「只有一個 commit」的歷史，只留最近 35 天的加密檔。
//                沒加密的舊檔、過期的檔和它們的 git 歷史都不再留著，刪帳號的人 35 天後也會從這裡消失。
export const KEEP_DAYS = 35;

/** 留下哪些檔：不是每日備份的（README）照留；每日備份只留最近 35 天、有加密的 */
export function keepEntries(entries, today) {
  const min = new Date(new Date(`${today}T00:00:00Z`).getTime() - KEEP_DAYS * 864e5).toISOString().slice(0, 10);
  return entries.filter((e) => {
    if (e.type !== 'blob') return false;
    if (!e.path.startsWith('daily/')) return true;
    const m = e.path.match(/^daily\/\d{4}\/\d{2}\/(\d{4}-\d{2}-\d{2})\.glbk$/);
    return !!m && m[1] >= min && m[1] <= today;
  });
}

/** gh(path, init)：帶好授權的 fetch。check(base64)：把上傳的內容讀回來後驗證，不對要丟錯誤 */
export async function pushBackup({ gh, repo, path, base64, message, today, purge, check }) {
  const api = async (p, init) => {
    const r = await gh(`/repos/${repo}${p}`, init);
    if (!r.ok) throw new Error(`GitHub ${init?.method ?? 'GET'} ${p.split('?')[0]}：HTTP ${r.status}`);
    return r.json();
  };
  const post = (p, body, method = 'POST') => api(p, { method, body: JSON.stringify(body) });
  const info = await gh(`/repos/${repo}`);
  if (!info.ok) throw new Error(`讀不到備份 repo（HTTP ${info.status}），請確認 token 權限`);
  const meta = await info.json();
  if (!meta.private) throw new Error('備份 repo 不是私人的，拒絕上傳');

  if (!purge) {
    const old = await gh(`/repos/${repo}/contents/${path}`);
    const sha = old.ok ? (await old.json()).sha : undefined;
    await post(`/contents/${path}`, { message, content: base64, ...(sha ? { sha } : {}) }, 'PUT');
    return { removed: 0 };
  }

  const ref = `heads/${meta.default_branch}`;
  const head = (await api(`/git/ref/${ref}`)).object.sha;
  const tree = await api(`/git/trees/${(await api(`/git/commits/${head}`)).tree.sha}?recursive=1`);
  if (tree.truncated) throw new Error('備份 repo 的檔案清單不完整，先不清理');
  const blob = await post('/git/blobs', { content: base64, encoding: 'base64' });
  // 讀回來確認打得開，才動舊的
  await check((await api(`/git/blobs/${blob.sha}`)).content.replace(/\s/g, ''));
  const kept = keepEntries(tree.tree, today).filter((e) => e.path !== path);
  const next = await post('/git/trees', { tree: [...kept.map(({ path: p, mode, type, sha }) => ({ path: p, mode, type, sha })), { path, mode: '100644', type: 'blob', sha: blob.sha }] });
  const commit = await post('/git/commits', { message, tree: next.sha, parents: [] });
  // 整理期間有別的東西推上去就停手，免得蓋掉
  if ((await api(`/git/ref/${ref}`)).object.sha !== head) throw new Error('備份 repo 剛剛有別的更新，這次先不清理');
  await post(`/git/refs/${ref}`, { sha: commit.sha, force: true }, 'PATCH');
  return { removed: tree.tree.filter((e) => e.type === 'blob').length - kept.length - (tree.tree.some((e) => e.path === path) ? 1 : 0) };
}
