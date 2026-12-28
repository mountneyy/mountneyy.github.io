// Safari 才有的問題用這支找：WebKit 跟 iPhone 同核心（apt install webkit2gtk-driver xvfb，bun run build 後執行 node tests/ui/webkit.mjs）。部署流程不跑這支
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { FakeCloud } from './fake-cloud.mjs';
const P = 4567; const B = `http://127.0.0.1:${P}`;
const call = async (m, p, body) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (j.value?.error) throw new Error(JSON.stringify(j.value).slice(0, 300)); return j.value; };
async function wk() {
  const env = { ...process.env, DISPLAY: ':97', WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1', NO_PROXY: '*', no_proxy: '*', HTTPS_PROXY: '', HTTP_PROXY: '', https_proxy: '', http_proxy: '', LIBGL_ALWAYS_SOFTWARE: '1', WEBKIT_DISABLE_COMPOSITING_MODE: '1' };
  const x = spawn('Xvfb', [':97', '-screen', '0', '500x1000x24'], { stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 1200));
  const d = spawn('WebKitWebDriver', [`--port=${P}`], { env, stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 1000));
  const dir = ['4.1', '4.0', '6.0'].map((v) => `/usr/lib/x86_64-linux-gnu/webkit2gtk-${v}/MiniBrowser`);
  const { existsSync } = await import('node:fs'); const bin = dir.find(existsSync);
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { 'webkitgtk:browserOptions': { binary: bin, args: ['--automation'] } } } }); const S = `/session/${s.sessionId}`;
  const EL = 'element-6066-11e4-a52e-4f735466cecf';
  const o = {
    ua: s.capabilities?.browserVersion, go: (url) => call('POST', `${S}/url`, { url }), js: (script, ...args) => call('POST', `${S}/execute/sync`, { script, args }),
    find: async (css) => (await call('POST', `${S}/element`, { using: 'css selector', value: css }))[EL], xp: async (v) => (await call('POST', `${S}/element`, { using: 'xpath', value: v }))[EL],
    click: (id) => call('POST', `${S}/element/${id}/click`, {}), size: (w, h) => call('POST', `${S}/window/rect`, { width: w, height: h }), wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    shot: async (p) => { const b = await call('GET', `${S}/screenshot`); (await import('node:fs')).writeFileSync(p, Buffer.from(b, 'base64')); },
    close: async () => { await call('DELETE', S).catch(() => {}); d.kill(); x.kill(); },
  };
  return o;
}

const { serve } = await import('./kit.mjs');
const ROUTES = ['home', 'accounts', 'transactions', 'reports', 'more', 'budget', 'goals', 'stocks', 'bills', 'bills/bill', 'bills/ins', 'bills/tax', 'taxyear', 'people', 'auto', 'files', 'templates', 'categories', 'inbox', 'settings', 'settings/look', 'settings/stocks', 'settings/entry', 'settings/home', 'hamster', 'privacy'];
const app = await serve(['dist-demo', 'public']); const w = await wk(); let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log(`✗ ${m}`); } };
try {
  await w.size(430, 900); await w.go(`${app.url}/index.html#demo`); await w.wait(2500);
  await w.js(`window.__e=[]; addEventListener('error',e=>__e.push(e.message)); addEventListener('unhandledrejection',e=>__e.push(String(e.reason))); const o=console.error; console.error=(...a)=>{__e.push(a.join(' ').slice(0,200)); o(...a)}; [...document.querySelectorAll('button')].find((b)=>b.innerText==='跳過')?.click()`);
  for (const r of ROUTES) {
    await w.js('location.hash=arguments[0]', r); await w.wait(r === 'hamster' ? 2500 : 600);
    const x = await w.js(`const e=__e.splice(0); return {n:document.querySelector('#root').innerText.length, over:document.documentElement.scrollWidth-innerWidth, bad:/發生錯誤|載入失敗/.test(document.body.innerText), e}`);
    ok(!x.bad && x.over <= 1 && !x.e.length && x.n > 12, `${r} ${JSON.stringify(x)}`);
  }
  // 換圖示：選單要打得開、選了要換（label 會重複按的問題）
  for (const [page, name] of [['categories', '交通'], ['accounts', null]]) {
    await w.js('location.hash=arguments[0]', page); await w.wait(800);
    if (name) await w.click(await w.xp(`//*[contains(@class,'item')]//*[text()='${name}']`)); else { await w.click(await w.find('[aria-label*="新增"]')); }
    await w.wait(700); const b = await w.find('.iconnow b').catch(() => null); if (!b) { ok(false, `${page} 找不到圖示欄`); continue; }
    await w.js(`document.querySelector('.iconnow').scrollIntoView({block:'center'})`); await w.click(b); await w.wait(500); ok(await w.js(`return !!document.querySelector('.iconpick')`), `${page} 圖示選單打得開`);
    await w.click(await w.find('.iconpick [aria-label=購物車]')); await w.wait(500); ok(/購物車/.test(await w.js(`return document.querySelector('.iconnow')?.innerText ?? ''`)), `${page} 換成購物車`);
    await w.js(`[...document.querySelectorAll('.sheet button')].find((x)=>x.innerText.trim()==='取消')?.click()`); await w.wait(500);
  }
  // 雲端同步（正式版的程式，雲端換成假的）：加密、壓縮、存 IndexedDB 在 Safari 的核心上都要能動
  const cloud = new FakeCloud(); cloud.mailOn = true; let base = '';
  const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png' };
  const s = createServer(async (q, r) => { const path = new URL(q.url, 'http://x').pathname; if (q.method === 'POST') { let b = ''; for await (const c of q) b += c; try { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(cloud.call(path, JSON.parse(b)))); } catch (e) { r.end(JSON.stringify({ message: e.message })); } return; }
    try { let f = await readFile(join('dist', path === '/' ? 'index.html' : path)); if (path.endsWith('.js')) f = f.toString().replaceAll('https://ifkdzqudobvmhopfhhfu.supabase.co', base); r.writeHead(200, { 'content-type': TYPE[extname(path)] ?? 'text/html' }); r.end(f); } catch { r.writeHead(404); r.end(); } });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok)); base = `http://localhost:${s.address().port}`;
  const T = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn().catch(() => 0)) return true; await w.wait(150); } return false; };
  const click = (t) => w.js(`const b=[...document.querySelectorAll('button,a')].filter((x)=>x.innerText.trim().startsWith(arguments[0])).pop(); b?.click(); return !!b`, t);
  const type = async (css, v) => w.js(`const i=document.querySelector(arguments[0]); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i, arguments[1]); i.dispatchEvent(new Event('input',{bubbles:true}))`, css, v);
  const text = () => w.js('return document.body.innerText');
  const mail = async (btn) => { await click(btn); await T(() => w.js(`return !!document.querySelector('input[type=email]')`)); await type('input[type=email]', 'me@x.co'); await w.wait(100); await click('寄送驗證碼'); await T(() => w.js(`return !!document.querySelector('.code-in')`)); await type('.code-in', cloud.codes.get('me@x.co')); await w.wait(100); };
  await w.size(430, 900); await w.go(`${base}/index.html`); await T(async () => /養一隻倉鼠/.test(await text())); await w.js(`document.querySelector('.promo-x').click()`);
  await w.js(`location.hash='settings/cloud'`); await w.wait(700); await click('開啟雲端同步'); await w.wait(600); await mail('使用 Email 開啟'); await click('確認'); ok(await T(async () => /雲端同步已開啟/.test(await text())) && cloud.v.size === 1, '雲端同步：用 Email 開啟');
  await click('完成'); await w.wait(800); await click('立即同步'); await w.wait(800); ok(/me@x\.co/.test(await text()), '雲端同步：Email 已連結');
  await w.go(`${base}/index.html`); await w.wait(1500); await w.js(`location.hash='settings/cloud'`); await w.wait(900); ok(/上次同步/.test(await text()), '雲端同步：重開還在');
  await click('登出此裝置'); await w.wait(400); await w.js(`[...document.querySelectorAll('.dialog button')].find(b=>b.innerText==='登出').click()`); ok(await T(async () => /養一隻倉鼠/.test(await text())), '雲端同步：登出');
  await click('登入既有帳本'); await w.wait(500); await mail('使用 Email 登入'); await click('登入'); ok(await T(async () => (await w.js(`return !document.querySelector('.sheet')`))), '雲端同步：登回來'); await w.wait(800); await w.js(`location.hash='settings/cloud'`); await w.wait(900); ok(/上次同步/.test(await text()), '雲端同步：登入後是開啟的');
  s.close();
} catch (e) { ok(false, `中斷：${e.message}`); }
await w.close(); app.close(); console.log(fail ? `${fail} 項失敗` : '全部通過'); process.exit(fail ? 1 : 0);
