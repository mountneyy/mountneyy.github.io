import { expect, test } from 'bun:test';
import { keepEntries, pushBackup } from '../scripts/backup-github.mjs';

/** 假的 GitHub：只做備份會用到的那幾個 */
function fake({ files, priv = true, race = false }) {
  const s = { files: new Map(Object.entries(files)), blobs: new Map(), trees: new Map([['t0', null]]), commits: new Map([['c0', { tree: 't0', parents: ['old'] }]]), head: 'c0', n: 0 };
  s.trees.set('t0', Object.keys(files).map((path) => ({ path, mode: '100644', type: 'blob', sha: `b:${path}` })));
  const J = (o, status = 200) => new Response(JSON.stringify(o), { status });
  const gh = async (p, init = {}) => {
    const path = p.replace('/repos/me/bk', ''); const body = init.body ? JSON.parse(init.body) : null; const m = init.method ?? 'GET';
    if (path === '') return J({ private: priv, default_branch: 'main' });
    if (path.startsWith('/contents/')) { if (m === 'PUT') { s.files.set(path.slice(10), body.content); return J({}); } return s.files.has(path.slice(10)) ? J({ sha: 'x' }) : J({}, 404); }
    if (path === '/git/ref/heads/main') return J({ object: { sha: race && s.n > 2 ? 'other' : s.head } });
    if (path.startsWith('/git/commits/')) return J({ tree: { sha: s.commits.get(path.slice(13)).tree } });
    if (path.startsWith('/git/trees/')) return J({ tree: s.trees.get(path.slice(11).split('?')[0]) });
    s.n++; const sha = `s${s.n}`;
    if (path === '/git/blobs') { s.blobs.set(sha, body.content); return J({ sha }); }
    if (path.startsWith('/git/blobs/')) { s.n--; return J({ content: s.blobs.get(path.slice(11)) }); }
    if (path === '/git/trees') { s.trees.set(sha, body.tree); return J({ sha }); }
    if (path === '/git/commits') { s.commits.set(sha, { tree: body.tree, parents: body.parents }); return J({ sha }); }
    if (path === '/git/refs/heads/main' && m === 'PATCH') { expect(body.force).toBe(true); s.head = body.sha; return J({}); }
    return J({}, 404);
  };
  return { s, gh };
}
const args = (gh, purge, check = async () => {}) => ({ gh, repo: 'me/bk', path: 'daily/2026/12/2026-12-23.glbk', base64: 'QUJD', message: 'm', today: '2026-12-23', purge, check });
const FILES = { 'README.md': 1, 'daily/2026/12/2026-12-22.json.gz': 1, 'daily/2026/12/2026-12-20.glbk': 1, 'daily/2026/10/2026-10-01.glbk': 1 };

test('只留最近 35 天、有加密的備份；README 照留', () => {
  const e = Object.keys(FILES).map((path) => ({ path, type: 'blob' }));
  expect(keepEntries([...e, { path: 'daily', type: 'tree' }], '2026-12-23').map((x) => x.path)).toEqual(['README.md', 'daily/2026/12/2026-12-20.glbk']);
});
test('還沒抄備份密碼：只加檔，不動舊的', async () => {
  const { s, gh } = fake({ files: FILES });
  expect(await pushBackup(args(gh, false))).toEqual({ removed: 0 });
  expect(s.files.size).toBe(5); expect(s.head).toBe('c0');
});
test('抄好了：歷史重寫成一個 commit，沒加密和過期的都不在裡面', async () => {
  const { s, gh } = fake({ files: FILES });
  expect(await pushBackup(args(gh, true))).toEqual({ removed: 2 });
  const c = s.commits.get(s.head);
  expect(c.parents).toEqual([]);
  expect(s.trees.get(c.tree).map((e) => e.path)).toEqual(['README.md', 'daily/2026/12/2026-12-20.glbk', 'daily/2026/12/2026-12-23.glbk']);
});
test('讀回來打不開、中途有別的更新、repo 不是私人：都不動舊檔', async () => {
  let f = fake({ files: FILES });
  await expect(pushBackup(args(f.gh, true, async () => { throw new Error('壞掉'); }))).rejects.toThrow('壞掉'); expect(f.s.head).toBe('c0');
  f = fake({ files: FILES, race: true });
  await expect(pushBackup(args(f.gh, true))).rejects.toThrow('別的更新'); expect(f.s.head).toBe('c0');
  f = fake({ files: FILES, priv: false });
  await expect(pushBackup(args(f.gh, false))).rejects.toThrow('不是私人'); expect(f.s.files.size).toBe(4);
});
