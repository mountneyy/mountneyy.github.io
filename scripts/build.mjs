// 打包：bun run build
//   dist/        → 部署到 GitHub Pages 的正式版
//   dist-demo/   → 單一 HTML 檔的試用版（不連 Supabase，資料存在瀏覽器）
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { CLOUD } from '../src/lib/cloudConfig.js';

const root = new URL('..', import.meta.url).pathname;
const r = (...p) => join(root, ...p);
const version = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

await rm(r('dist'), { recursive: true, force: true });
await rm(r('dist-demo'), { recursive: true, force: true });

// 倉鼠圖：每張圖算一個內容指紋放進網址（?v=…），圖沒變就一直用手機上快取的那份，換了圖網址才會變
const hamDir = r('public/hamster');
const hamV = {};
for (const f of (await readdir(hamDir)).filter((f) => f.endsWith('.webp')).sort()) {
  const buf = await readFile(join(hamDir, f));
  hamV[f.slice(0, -5)] = new Bun.CryptoHasher('sha1').update(buf).digest('hex').slice(0, 8);
}

// 毛色：每個毛色一個資料夾，整組共用一個指紋；每張原圖都要有對應的檔案，少一張就不給過
const furV = {};
const sprites = Object.keys(hamV).filter((n) => /^(a_|w_\d|f_|hamster|ov_)/.test(n));
for (const d of (await readdir(join(hamDir, 'fur'))).sort()) {
  const h = new Bun.CryptoHasher('sha1');
  for (const n of sprites) h.update(await readFile(join(hamDir, 'fur', d, `${n}.webp`)));
  furV[d] = h.digest('hex').slice(0, 8);
}

// supabase-js 裡沒用到的部分換成空的
const UNUSED = { '@supabase/realtime-js': 'no-realtime.js', '@supabase/storage-js': 'no-storage.js' };
const plugins = [{ name: 'unused', setup(b) { b.onResolve({ filter: /^@supabase\/(realtime|storage)-js$/ }, (a) => ({ path: r('src/vendor', UNUSED[a.path]) })); } }];
const options = {
  entrypoints: [r('src/main.jsx')],
  plugins,
  target: 'browser',
  format: 'esm',
  minify: true,
  sourcemap: 'none',
  naming: { entry: '[name]-[hash].[ext]', asset: '[name]-[hash].[ext]', chunk: '[name]-[hash].[ext]' },
  define: { 'process.env.NODE_ENV': '"production"', __APP_VERSION__: JSON.stringify(version), __HAM_V__: JSON.stringify(hamV), __FUR_V__: JSON.stringify(furV) },
};
async function bundle(extra) {
  const res = await Bun.build({ ...options, ...extra });
  if (!res.success) { for (const m of res.logs) console.error(m); process.exit(1); }
  return res;
}
// 正式版：常用的一包、其他頁各自一包（全部都會先存進手機，沒網路也打得開）
const result = await bundle({ outdir: r('dist/assets'), splitting: true });
const rel = (o) => relative(r('dist'), o.path);
const outs = result.outputs.map(rel);
const js = rel(result.outputs.find((o) => o.kind === 'entry-point' && o.path.endsWith('.js')));
const css = outs.find((p) => p.endsWith('.css'));

// 正式版
await cp(r('public'), r('dist'), { recursive: true });
const tpl = await readFile(r('index.html'), 'utf8');
let html = tpl
  .replace('<!--APP_CSS-->', css ? `<link rel="stylesheet" href="${css}">` : '')
  .replace('<!--APP_JS-->', `<script type="module" src="${js}"></script>`);
// 內容安全政策：只准跑自己網站的程式、只准連自己的資料庫。就算混進惡意內容，也沒辦法執行或把資料傳出去
const supaUrl = process.env.SUPABASE_URL || (await readFile(r('public/config.js'), 'utf8')).match(/supabaseUrl:\s*'(https:[^']+)'/)?.[1] || '';
const supaHost = supaUrl ? new URL(supaUrl).origin : 'https://*.supabase.co';
const csp = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", 'font-src https://fonts.gstatic.com', "img-src 'self' data: blob:",
  `connect-src 'self' ${supaHost} ${supaHost.replace('https:', 'wss:')} ${CLOUD.url}`, "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'self'"].join('; ');
html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${csp}">\n  <meta name="referrer" content="no-referrer">`);
if (!html.includes('Content-Security-Policy')) throw new Error('index.html 沒有加到 CSP');
await writeFile(r('dist/index.html'), html);
const files = ['./', './index.html', './manifest.webmanifest', ...outs.map((p) => `./${p}`),
  ...(await readdir(r('public/icons'))).map((f) => `./icons/${f}`)];
const sw = (await readFile(r('public/sw.js'), 'utf8')).replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(files)).replace('__FUR_V__', JSON.stringify(furV)).replace('__HAM_URLS__', JSON.stringify(Object.entries(hamV).map(([n, v]) => `hamster/${n}.webp?v=${v}`)));
await writeFile(r('dist/sw.js'), sw);
await writeFile(r('dist/404.html'), html); // GitHub Pages：任何路徑都回到 app
await writeFile(r('dist/.nojekyll'), '');

// 試用版：把 CSS、JS 都塞進同一個 HTML
await mkdir(r('dist-demo'), { recursive: true });
const jsText = (await (await bundle({})).outputs.find((o) => o.kind === 'entry-point' && o.path.endsWith('.js')).text()).replace(/<\/script/gi, '<\\/script');
const cssText = css ? await readFile(r('dist', css), 'utf8') : '';
const demo = tpl
  .replace('<script src="config.js"></script>', '<script>window.APP_CONFIG={appName:"Mountney",demoOnly:true}</script>')
  .replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n?\s*/g, '')
  .replace('<title>Mountney</title>', '<title>Mountney（試用）</title>')
  // 用函式回傳：直接給字串的話，程式裡剛好有 $& 會被當成特殊記號換掉
  .replace('<!--APP_CSS-->', () => `<style>${cssText}</style>`)
  .replace('<!--APP_JS-->', () => `<script type="module">${jsText}</script>`);
await writeFile(r('dist-demo/index.html'), demo);

const size = (await readFile(r('dist', js))).length;
console.log(`版本 ${version}：${js}（${(size / 1024).toFixed(0)} KB，共 ${outs.length} 個檔案）、${css}`);
