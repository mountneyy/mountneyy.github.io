// 測試共用：小型網頁伺服器、開瀏覽器、記錄結果
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright-core';

const root = new URL('../..', import.meta.url).pathname;
const TYPE = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml' };
/** dirs：依序找檔案（試用版沒帶倉鼠圖，從 public 補） */
export function serve(dirs) {
  return new Promise((ok) => {
    const s = createServer(async (q, r) => {
      const p = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname)).replace(/^\/$/, '/index.html');
      for (const d of dirs) { try { const f = await readFile(join(root, d, p)); r.writeHead(200, { 'content-type': TYPE[extname(p)] ?? 'application/octet-stream' }); r.end(f); return; } catch { /* 下一個 */ } }
      r.writeHead(404); r.end();
    }).listen(0, '127.0.0.1', () => ok({ url: `http://localhost:${s.address().port}`, close: () => s.close() }));
  });
}
export const launch = () => chromium.launch({ channel: existsSync('/usr/bin/google-chrome') ? undefined : 'chrome', executablePath: existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined });

export const results = { pass: 0, fail: [] };
let suite = '';
export const begin = (name) => { suite = name; console.log(`\n${name}`); };
export function ok(cond, msg) {
  if (cond) { results.pass++; if (process.env.VERBOSE) console.log(`  ok ${msg}`); } else { results.fail.push(`${suite}：${msg}`); console.log(`  ✗ ${msg}`); }
  return !!cond;
}

/** 開一個手機大小的頁面；網頁自己的錯誤都算測試失敗 */
export async function phone(browser, { base, fake = null, width = 390, dark = false, ua, context = {}, sw = false, cloud = null } = {}) {
  const c = await browser.newContext({ ...context, ...(ua ? { userAgent: ua } : {}), viewport: { width, height: 844 }, serviceWorkers: sw ? 'allow' : 'block', colorScheme: dark ? 'dark' : 'light', timezoneId: 'Asia/Taipei', locale: 'zh-TW' });
  const g = await c.newPage(); g.setDefaultTimeout(12000);
  g.errors = [];
  g.on('pageerror', (e) => g.errors.push(e.message));
  g.on('console', (m) => { if (m.type() === 'error' && !/Failed to load|ERR_|讀取失敗|offline/i.test(m.text())) g.errors.push(m.text().slice(0, 200)); });
  await g.route('**/*', (r) => { const h = new URL(r.request().url()).hostname; return h === 'localhost' ? r.continue() : h.startsWith('ifkdzqudobvmhopfhhfu') ? (cloud ? cloud.handle(r) : r.abort()) : fake && h.endsWith('supabase.co') ? fake.handle(r) : r.abort(); });
  g.go = async (hash) => { await g.evaluate((h) => { location.hash = h; }, hash); await g.waitForTimeout(350); };
  g.home = base;
  return g;
}
export async function login(g) {
  await g.goto(`${g.home}/index.html#login`);
  await g.locator('input[type=email]').fill('stranger@example.com');
  await g.locator('input[type=password]').first().fill('password123');
  await g.locator('form button', { hasText: '登入' }).last().click();
  await g.locator('nav[aria-label=主選單]').waitFor(); await g.waitForTimeout(1500);
}
export async function demo(g, settings = {}) {
  await g.goto(`${g.home}/index.html#demo`); await g.locator('nav[aria-label=主選單]').waitFor(); await g.waitForTimeout(800); await g.go('more');
  await g.evaluate((s) => { const d = JSON.parse(localStorage['ledger.demo.v1']); const p = d.tables.profiles[0]; p.settings = { ...p.settings, onboardingDone: true, tipsOff: true, ...s }; localStorage['ledger.demo.v1'] = JSON.stringify(d); }, settings);
  await g.reload(); await g.locator('nav[aria-label=主選單]').waitFor(); await g.waitForTimeout(800); await g.go('home');
}
export const demoDb = (g) => g.evaluate(() => JSON.parse(localStorage['ledger.demo.v1']).tables);
/** 輪詢到成立為止 */
export async function until(fn, ms = 6000) { const t = Date.now(); for (;;) { try { if (await fn()) return true; } catch { /* 還沒好 */ } if (Date.now() - t > ms) return false; await new Promise((r) => setTimeout(r, 120)); } }
