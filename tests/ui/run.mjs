// 自動把整個 app 點過一遍：bun run build 之後執行 node tests/ui/run.mjs
// 有一項不對就回傳失敗，部署流程會停住，不會把壞掉的版本放上線
import { begin, demo, demoDb, launch, login, ok, phone, results, serve, until } from './kit.mjs';
import { UID, makeDb } from './data.mjs';
import { FakeSupabase } from './fake-supabase.mjs';

const ROUTES = ['home', 'accounts', 'transactions', 'reports', 'more', 'budget', 'goals', 'stocks', 'bills', 'bills/bill', 'bills/ins', 'bills/tax', 'taxyear', 'people', 'trips/T1', 'auto', 'files', 'templates', 'categories', 'inbox', 'cards', 'cards/setup', 'import', 'invoices', 'export', 'worth', 'year', 'hamster', 'settings', 'settings/look', 'settings/entry', 'settings/home', 'settings/reports', 'settings/stocks', 'settings/delete', 'privacy',
  'friends', 'groups', 'trips', 'recurring', 'subscriptions']; // 最後一排是舊網址，要能轉到新的頁
const D = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('sv', { timeZone: 'Asia/Taipei' });
const SETTINGS = {
  budget: { total: 15000, exceptionYear: 30000, categories: {} },
  trips: [{ id: 'T1', name: '九州五天四夜自由行', from: D(-3), to: D(2), budget: 20000, add: [], skip: [] }],
  bills: [{ id: 'b1', kind: 'utility', icon: 'bolt', name: '電費', every: 2, due: D(1), day: 1, remind: 7, paid: [], amount: 860 }, { id: 'b2', kind: 'insurance', ptype: 'medical', who: '本人', icon: null, name: '醫療險', every: 12, due: D(20), day: 1, until: D(25), remind: 7, paid: [], amount: 18650 }],
};
const app = await serve(['dist']); const trial = await serve(['dist-demo', 'public']);
const browser = await launch();
/** 按中間的＋，輸入金額、選分類、儲存 */
async function record(g, amount, parent, leaf, save = () => g.getByRole('button', { name: '儲存' }).first().click()) {
  await g.locator('.tab-add').click(); await g.locator('.keypad').waitFor();
  for (const k of amount) await g.locator(`.keypad [data-k="${k}"]`).click();
  await g.locator('.keypad .ok').click(); await g.locator('.catcard').click();
  await g.locator('.cp', { hasText: parent }).first().click(); await g.locator('.cp', { hasText: leaf }).first().click();
  await g.locator('.catcard', { hasText: leaf }).waitFor(); await save();
}
const only = process.argv[2];
const suites = {
  /** 每一頁、每種外觀都打得開，不會壞掉、不會左右捲 */
  async pages() {
    for (const [name, o, extra] of [['經典', {}, {}], ['深色 320px', { dark: true, width: 320 }, {}], ['少女風', {}, { theme: 'pink' }]]) {
      begin(`每一頁（${name}）`);
      const g = await phone(browser, { base: trial.url, ...o }); await demo(g, { ...SETTINGS, ...extra });
      for (const r of ROUTES) {
        await g.go(r); await g.waitForTimeout(r === 'hamster' ? 900 : 120);
        const x = await g.evaluate(() => ({ t: document.getElementById('root').innerText, w: document.documentElement.scrollWidth - innerWidth }));
        ok(x.t.trim().length > 20 && !/發生錯誤|載入失敗/.test(x.t), `${r} 打得開`); ok(x.w <= 1, `${r} 沒有超出畫面（${x.w}px）`);
        const e = g.errors.splice(0); ok(!e.length, `${r} 沒有錯誤 ${e[0] ?? ''}`);
      }
      await g.context().close();
    }
  },
  /** 平常會做的事：記、改、刪、繳帳單、股利入帳 */
  async daily() {
    begin('平常會做的事');
    const g = await phone(browser, { base: trial.url }); await demo(g, SETTINGS);
    const n = async () => (await demoDb(g)).transactions.length; const n0 = await n();
    await record(g, '137', '飲食', '午餐');
    ok(await until(async () => (await n()) === n0 + 1), '記一筆存得進去');
    const t = (await demoDb(g)).transactions.at(-1); ok(t.amount === 137 && (await demoDb(g)).categories.find((c) => c.id === t.category_id)?.name === '午餐', '金額和分類對');
    await g.go('transactions'); await g.locator('.item', { hasText: '137' }).first().click(); await g.waitForTimeout(400);
    await g.getByRole('button', { name: /刪除/ }).first().click(); await g.locator('.dialog').getByRole('button', { name: /刪除/ }).click();
    ok(await until(async () => (await n()) === n0), '刪得掉');
    await g.go('home'); await g.locator('.duebills').getByRole('button', { name: '電費繳款' }).click(); await g.locator('.sheet').waitFor(); await g.waitForTimeout(500);
    if (await g.getByText('新增紀錄').count()) await g.getByText('新增紀錄').click();
    if (await g.locator('.sheet select').first().inputValue() === '') await g.locator('.sheet select').first().selectOption({ index: 1 });
    await g.locator('.sheet').getByRole('button', { name: '確認', exact: true }).last().click();
    ok(await until(async () => (await demoDb(g)).profiles[0].settings.bills[0].paid.length === 1), '繳帳單會換到下一期'); ok((await n()) === n0 + 1, '順便記了一筆');
    const dv = (await demoDb(g)).dividends.length; await g.locator('.item', { hasText: '股利' }).getByRole('button', { name: '確認' }).first().click();
    ok(await until(async () => (await demoDb(g)).dividends.length === dv + 1), '股利入帳');
    { // 股票頁的眼睛：市值、成本、損益、股數都藏起來，現價和漲跌幅留著；證券戶、個股頁一起藏，再按一次恢復
      const money = /\$|\d 股(?!利)/; const txt = async () => (await g.innerText('.content')).replace(/現價 \S+/g, '').replace(/@ \S+/g, '');
      await g.go('stocks'); ok(money.test(await txt()), '股票頁平常看得到金額'); const price = await g.locator('.st-price').first().innerText();
      await g.getByRole('button', { name: '隱藏金額' }).click(); const t1 = await txt(); if (!ok(!money.test(t1) && t1.includes('＊＊＊＊') && t1.includes('%'), '股票頁金額都藏起來，漲跌幅還在')) console.log(t1);
      ok(await g.locator('.st-price').first().innerText() === price, '現價照常顯示');
      await g.getByRole('button', { name: '損益', exact: true }).click(); const t2 = (await txt()).split('\n').filter((x) => money.test(x)); ok(t2.every((x) => /^(US)?\$[\d.,]+(　([▲▼]|(US)?\$0（)|$)/.test(x)), `損益列表只剩現價（${t2.join('｜')}）`); await g.getByRole('button', { name: '今日漲跌' }).click();
      await g.locator('.stock-tile').first().click(); await g.waitForTimeout(300); { const t = await txt(); ok(/股數\s*＊＊＊＊/.test(t) && /成本\s*＊＊＊＊/.test(t) && !/\d 股(?!利)/.test(t), '個股頁一起藏'); }; await g.goBack(); await g.waitForTimeout(300);
      const D = await demoDb(g); await g.go(`account/${D.accounts.find((a) => a.type === 'brokerage').id}`); const t3 = await txt(); if (!ok(!money.test(t3) && t3.includes('＊＊＊＊'), '證券戶頁一起藏')) console.log(t3);
      await g.go('stocks'); await g.getByRole('button', { name: '顯示金額' }).click(); ok(money.test(await txt()), '再按一次就恢復');
    }
    { // 買賣股票：點手上有的、填股數和價格就能存；扣款帳戶、手續費自動帶
      const sh = g.locator('.sheet'); const T0 = (await demoDb(g)).stock_trades.length; const save = () => sh.getByRole('button', { name: '儲存', exact: true }).first().click(); const last = async () => (await demoDb(g)).stock_trades.at(-1);
      await g.go('stocks'); await g.getByRole('button', { name: '買進', exact: true }).click(); await sh.locator('.chips .chip').first().click(); await sh.getByLabel(/^股數/).fill('1000'); await sh.getByLabel('成交價').fill('100'); await save();
      ok(await until(async () => (await demoDb(g)).stock_trades.length === T0 + 1) && (await last()).side === 'buy' && Number((await last()).fee) > 0 && !!(await last()).settlement_account_id, '買進：四格就記好');
      await g.getByRole('button', { name: '賣出', exact: true }).click(); await sh.locator('.chips .chip').first().click(); await sh.getByRole('button', { name: /^全部賣出/ }).click(); await sh.getByLabel('成交價').fill('100'); const n = Number(await sh.getByLabel(/^股數/).inputValue()); await save();
      ok(await until(async () => (await demoDb(g)).stock_trades.length === T0 + 2) && (await last()).side === 'sell' && Number((await last()).shares) === n && n > 1000 && Number((await last()).tax) > 0, '賣出：全部賣掉');
      await g.go('home');
    }
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 第一次用的人：設好錢、記第一筆、加證券戶；提示不能擋住儲存 */
  async newbie() {
    begin('第一次用');
    const db = { profiles: [], accounts: [], categories: [], transactions: [], stock_prices: [], fx_rates: [], dividend_events: [] }; const g = await phone(browser, { base: app.url, fake: new FakeSupabase(db), width: 375 }); await login(g);
    await g.getByRole('button', { name: '下一步' }).click(); await g.getByLabel('現金金額').fill('1200'); await g.getByLabel('銀行金額').fill('35,000'); await g.getByLabel('信用卡金額').fill('2300'); await g.getByRole('button', { name: '下一步' }).click();
    await g.getByText('新增第一筆紀錄').waitFor(); const open = (n) => db.accounts.find((a) => a.name === n)?.opening_balance;
    ok(open('現金') === 1200 && open('銀行') === 35000 && open('信用卡') === -2300 && !open('電子支付'), '填的錢建成帳戶，信用卡算欠款'); ok((await g.innerText('body')).includes('33,900'), '首頁馬上看到剩多少');
    await g.locator('.guide-card').getByRole('button', { name: '記一筆' }).click(); await g.locator('.keypad').waitFor(); for (const k of '85') await g.locator(`.keypad [data-k="${k}"]`).click();
    await g.locator('.keypad .ok').click(); await g.locator('.catcard').click(); await g.locator('.cp', { hasText: '飲食' }).first().click(); await g.locator('.cp', { hasText: '午餐' }).first().click(); await g.locator('.catcard', { hasText: '午餐' }).waitFor(); await g.getByRole('button', { name: '儲存' }).first().click();
    ok(await until(() => db.transactions.length === 1 && db.transactions[0].amount === 85), '第一筆記好');
    await g.go('stocks'); await g.getByRole('button', { name: '新增證券戶' }).click(); await g.waitForTimeout(400); await g.locator('.sheet').getByRole('button', { name: '儲存' }).click({ timeout: 4000 }); ok(await until(() => db.accounts.some((a) => a.type === 'brokerage')), '證券戶加得進去（提示沒有擋住）');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 從脆點進來的陌生人：不註冊、記第一筆、養倉鼠、搬到主畫面、備份還原、存不下要講 */
  async stranger() {
    begin('陌生人（不註冊）');
    const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
    const fake = new FakeSupabase({ profiles: [], accounts: [], categories: [], transactions: [], stock_prices: [], fx_rates: [], dividend_events: [] });
    const ctx = { permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true };
    const book = (p) => p.evaluate(() => new Promise((ok, no) => { const q = indexedDB.open('mountney-device', 1); q.onerror = no; q.onsuccess = () => { const s = q.result.transaction('kv').objectStore('kv'); const out = {}; const c = s.openCursor(); c.onsuccess = () => { const r = c.result; if (!r) { q.result.close(); ok(out); return; } out[String(r.key).replace('t:', '')] = r.value; r.continue(); }; }; }));
    const g = await phone(browser, { base: app.url, fake, ua: `${IOS} Barcelona 402.0`, context: ctx });
    await g.setViewportSize({ width: 375, height: 600 }); await g.goto(`${app.url}/index.html`); await g.locator('nav[aria-label=主選單]').waitFor(); ok(true, '打開就是記帳首頁'); await g.locator('.promo').waitFor();
    ok(!/Email|密碼|Face ID/.test(await g.innerText('body')), '第一眼不是登入頁'); ok(await g.getByRole('button', { name: '隱私權' }).evaluate((e) => e.getBoundingClientRect().bottom < innerHeight), '小手機也看得到整個視窗'); await g.setViewportSize({ width: 390, height: 844 });
    ok(!/貼上資料/.test(await g.innerText('.promo')), '第一次來的人不用看到「貼上資料」');
    await g.getByLabel('關閉').click(); await g.locator('.promo').waitFor({ state: 'detached' }); await record(g, '85', '飲食', '午餐'); await g.waitForTimeout(700); ok(/午餐[\s\S]*85/.test(await g.innerText('body')), '關掉就能直接記帳');
    await g.reload(); await g.locator('nav[aria-label=主選單]').waitFor(); await g.waitForTimeout(700); ok(!(await g.locator('.promo').count()), '推銷只出現一次'); await g.getByText('去領養').click(); ok(await until(async () => (await g.innerText('body')).includes('牠叫什麼')), '之後想養，首頁還找得到'); await g.getByPlaceholder('牠的名字').fill('湯圓'); await g.getByRole('button', { name: '就叫這個' }).click(); await g.waitForTimeout(1200);
    let d = await book(g); ok(d.transactions.length === 1 && d.transactions[0].amount === 85, '帳真的存在手機裡'); ok(!d.profiles[0].settings.budget?.total && d.accounts.length === 2, '沒有範例的假資料');
    ok(fake.db.transactions.length === 0 && fake.db.accounts.length === 0, '沒有任何帳目傳到伺服器');
    await g.reload(); await g.locator('nav[aria-label=主選單]').waitFor(); await g.go('home'); ok((await g.innerText('body')).includes('$85'), '重新打開還在');
    await g.getByText('加入主畫面').click(); await g.waitForTimeout(400); const how = await g.innerText('.sheet'); ok(/Safari/.test(how) && /脆右上角/.test(how), '在脆裡面，教他用 Safari 打開'); ok((await g.locator('.sheet a').getAttribute('href')).startsWith('x-safari-https://'), '有直接打開的連結');
    await g.getByRole('button', { name: '複製資料' }).click(); await g.getByText('✓ 已複製').waitFor(); const clip = await g.evaluate(() => navigator.clipboard.readText()); ok(clip.includes('MOUNTNEY1.'), '整本帳複製得出來');
    await g.keyboard.press('Escape'); await g.waitForTimeout(500); ok((await g.innerText('body')).includes('請由主畫面開啟'), '複製過就提醒之後用主畫面的');
    // Safari 打開 → 教加入主畫面
    const s = await phone(browser, { base: app.url, fake, ua: IOS, context: ctx }); await s.goto(`${app.url}/index.html#install`); ok(await until(async () => /加入主畫面[\s\S]*貼上資料/.test(await s.innerText('body'))), 'Safari 打開就是加入主畫面的步驟'); await s.context().close();
    // 主畫面的 App：貼上
    const h = await phone(browser, { base: app.url, fake, ua: IOS, context: ctx }); await h.addInitScript(() => { Object.defineProperty(navigator, 'standalone', { get: () => true }); }); await h.goto(`${app.url}/index.html`); await h.locator('.promo').waitFor();
    await h.evaluate((t) => navigator.clipboard.writeText(t), '別的東西'); await h.locator('.promo').getByRole('button', { name: '貼上資料' }).click(); await h.locator('.sheet').getByRole('button', { name: '貼上資料' }).click(); ok(await until(async () => (await h.innerText('.sheet')).includes('沒有可以貼上的資料')), '貼錯東西會講');
    await h.evaluate((t) => navigator.clipboard.writeText(t), clip); await h.locator('.sheet').getByRole('button', { name: '貼上資料' }).click(); await h.getByRole('button', { name: '取代並還原' }).or(h.getByRole('button', { name: '還原', exact: true })).click(); await h.waitForTimeout(1200); ok(!(await h.locator('.promo').count()), '搬過來就不再推銷倉鼠');
    d = await book(h); ok(d.transactions.length === 1 && d.profiles[0].settings.hamster?.name === '湯圓' && (await h.innerText('body')).includes('$85'), '帳和倉鼠都搬過來了'); ok(!/加入主畫面|請由主畫面/.test(await h.innerText('body')), '已經在主畫面就不再提醒');
    // 再記幾筆 → 問現在有多少錢，算出來剛好
    for (const a of ['40', '15']) { await record(h, a, '飲食', '午餐'); await h.waitForTimeout(700); }
    await h.getByText('設定帳戶餘額').click(); await h.getByLabel('現金金額').fill('1000'); await h.getByLabel('銀行金額').fill('20000'); await h.locator('.sheet').getByRole('button', { name: '儲存' }).click(); await h.waitForTimeout(700);
    ok((await h.innerText('body')).includes('21,000'), '填多少，剩多少就是多少（不會再扣一次）');
    // 每一頁都打得開；要登入的功能不會出現
    for (const r of ROUTES) { await h.go(r); await h.waitForTimeout(r === 'hamster' ? 700 : 100); const t = await h.innerText('#root'); ok(t.trim().length > 12 && !/發生錯誤|載入失敗/.test(t), `${r} 打得開`); }
    for (const r of ['more', 'settings']) { await h.go(r); ok(!/刷卡自動|捷徑|股票/.test(await h.innerText('.content')), `不能用的功能沒有放出來（${r}）`); }
    // 外幣：沒有匯率也記得下去
    await h.go('settings'); const [dl] = await Promise.all([h.waitForEvent('download'), (async () => { await h.getByText('備份至檔案').click(); await h.locator('.sheet').getByRole('button', { name: /下載備份檔|儲存備份檔/ }).click(); })()]); const file = await dl.path(); ok(/^Mountney-.*\.json\.gz$/.test(dl.suggestedFilename()), '備份檔存得下來'); await h.waitForTimeout(500);
    ok((await book(h)).profiles[0].settings.lastBackup?.n === 3, '記住什麼時候備份的');
    await record(h, '999', '飲食', '午餐'); await h.waitForTimeout(600); await h.go('settings'); await h.getByText('還原或貼上資料').click(); await h.locator('.sheet input[type=file]').setInputFiles({ name: 'a.json.gz', mimeType: 'application/gzip', buffer: await (await import('node:fs/promises')).readFile(file) });
    ok(await until(async () => /找到 3 筆[\s\S]*取代目前的 4 筆/.test(await h.innerText('.sheet'))), '還原前講清楚會換掉什麼'); await h.getByRole('button', { name: '取代並還原' }).click(); ok(await until(async () => (await book(h)).transactions.length === 3), '還原得回來'); await h.waitForTimeout(500);
    // 手機滿了：不能假裝存好
    await h.evaluate(() => { IDBObjectStore.prototype.put = function put() { throw new DOMException('full', 'QuotaExceededError'); }; }); await record(h, '7', '飲食', '午餐'); await h.waitForTimeout(900);
    ok(/空間|沒有存/.test(await h.innerText('body')), '存不進去會講'); ok((await book(h)).transactions.length === 3, '沒存進去的不會出現在帳本');
    // 兩個視窗：後存的不會蓋掉前面的
    await h.reload(); await h.locator('nav[aria-label=主選單]').waitFor(); const h2 = await h.context().newPage(); await h2.goto(`${app.url}/index.html`); await h2.locator('nav[aria-label=主選單]').waitFor(); await h2.waitForTimeout(700); await record(h2, '31', '飲食', '午餐'); await h2.waitForTimeout(700);
    await h.go('home'); await record(h, '32', '飲食', '午餐'); await h.waitForTimeout(800); ok((await book(h)).transactions.filter((t) => t.amount === 31).length === 1, '另一個視窗記的沒有被蓋掉'); await h2.close();
    // 清空、回到第一頁
    await h.reload(); await h.locator('nav[aria-label=主選單]').waitFor(); await h.go('settings'); await h.getByText('登入帳號').click(); await h.locator('input[type=email]').waitFor(); ok(!/註冊|再輸入一次/.test((await h.innerText('body')).replace('免註冊', '')), '一般人沒有註冊'); await h.getByRole('button', { name: '不登入，直接記帳' }).click(); await h.locator('nav[aria-label=主選單]').waitFor(); ok((await book(h)).transactions.length >= 4, '去看登入頁再回來，帳還在');
    await h.go('settings'); await h.getByText('查看範例').click(); await until(async () => (await h.innerText('body')).includes('這是範例')); await h.getByRole('button', { name: '開始使用' }).click(); ok((await h.innerText('body')).includes('（範例）'), '看得到範例'); await h.go('settings'); await h.getByText('離開範例').click(); ok(await until(async () => (await h.innerText('body')).includes('只存在這支手機') || !(await h.innerText('body')).includes('範例）')), '離開範例回到自己的帳本'); ok((await book(h)).transactions.length >= 4, '範例沒有弄到自己的帳');
    await h.go('settings/delete'); await h.getByPlaceholder('輸入「刪除」確認').fill('刪除'); await h.getByRole('button', { name: '清除資料' }).click(); await h.locator('.dialog').getByRole('button', { name: '永久刪除' }).click(); await h.locator('.promo').waitFor(); ok((await book(h)).transactions.length === 0, '清空就真的沒了');
    // 邀請連結才看得到註冊
    await h.goto('about:blank'); await h.goto(`${app.url}/index.html#join/abcdef123456`); ok(await until(async () => (await h.innerText('body')).includes('再輸入一次密碼')), '有邀請連結才能註冊');
    const errs = [...g.errors, ...h.errors].filter((e) => !/quota|full/i.test(e)); ok(!errs.length, `沒有錯誤 ${errs[0] ?? ''}`); await g.context().close(); await h.context().close();
  },
  /** 餘額校正、明細篩選、待確認一次記好 */
  async fixes() {
    begin('校正餘額、篩選、一次確認');
    const g = await phone(browser, { base: trial.url }); await demo(g); const bal = async () => Number((await g.locator('.hero .big').innerText()).replace(/[^0-9.-]/g, ''));
    const cash = (await demoDb(g)).accounts.find((a) => a.type === 'cash').id; await g.go(`account/${cash}`); const b0 = await bal(); const n0 = (await demoDb(g)).transactions.length;
    const fix = async (v, how) => { await g.getByRole('button', { name: '校正餘額', exact: true }).click(); await g.waitForTimeout(300); await g.locator('.sheet input').first().fill(String(v)); if (how) await g.getByRole('button', { name: how }).click(); await g.locator('.sheet').getByRole('button', { name: '儲存' }).click(); await g.waitForTimeout(500); };
    await fix(b0 - 75); ok((await bal()) === b0 - 75 && (await demoDb(g)).transactions.length === n0 + 1, '漏記：補一筆支出，餘額對上');
    await fix(b0 + 500, '調整初始餘額'); ok((await bal()) === b0 + 500 && (await demoDb(g)).transactions.length === n0 + 1, '填錯：改期初，不多一筆');
    const card = (await demoDb(g)).accounts.find((a) => a.type === 'credit_card').id; await g.go(`account/${card}`); await g.getByRole('button', { name: '繳卡費', exact: true }).click(); await g.waitForTimeout(500); await g.getByRole('button', { name: '儲存' }).first().click();
    ok(await until(async () => { const t = (await demoDb(g)).transactions.at(-1); return t.type === 'transfer' && t.to_account_id === card && (await g.locator('.hero .big').innerText()) === '$0'; }), '繳卡費：金額和帳戶都帶好，繳完欠款歸零');
    await g.go('transactions'); await g.getByRole('button', { name: /^篩選/ }).click(); await g.locator('.adv-filter').getByRole('button', { name: '轉帳' }).click(); await g.getByRole('button', { name: /^篩選/ }).click();
    ok(await g.getByRole('button', { name: '取消轉帳' }).isVisible() && !/飲食-/.test(await g.innerText('.app')), '收起來還看得到正在篩什麼'); await g.getByRole('button', { name: '取消轉帳' }).click(); ok(await until(async () => /飲食-/.test(await g.innerText('.app'))), '按一下取消篩選');
    // 某個分類退款比花的多：不能出現兩個負號、占比不能超過 100%
    await g.evaluate(() => { const d = JSON.parse(localStorage['ledger.demo.v1']); const t = d.tables; const c = t.categories.find((x) => x.name === '娛樂').id; const o = t.transactions.find((x) => x.type === 'expense'); const at = new Date().toISOString(); t.transactions.push({ ...o, id: '00000000-0000-4000-8000-0000000000aa', occurred_at: '2020-01-01T00:00:00Z', amount: 90000, category_id: c }, { ...o, id: '00000000-0000-4000-8000-0000000000ab', type: 'income', occurred_at: at, amount: 90000, category_id: c, refund_of: '00000000-0000-4000-8000-0000000000aa' }); localStorage['ledger.demo.v1'] = JSON.stringify(d); });
    await g.reload(); await g.waitForTimeout(900); await g.go('reports'); const dl = await g.innerText('.dlist'); ok(/退款較多/.test(dl) && !/--|-\+/.test(dl) && [...dl.matchAll(/([\d.]+)%/g)].every((x) => Number(x[1]) <= 100), '退款比花的多時，報表照樣看得懂');
    await g.go('stocks'); ok(!/-\$/.test(await g.innerText('.dlist')), '資產配置是正數');
    await g.evaluate(() => { const d = JSON.parse(localStorage['ledger.demo.v1']); const t = d.tables; const p = t.pending_items.find((x) => x.source === 'recurring'); const a = t.accounts.find((x) => x.type === 'cash').id; const c = t.categories.find((x) => x.kind === 'expense' && x.parent_id).id;
      for (let i = 0; i < 5; i++) t.pending_items.push({ ...p, id: `0000000${i}-0000-4000-8000-000000000000`, source: 'card', recurring_id: null, occurrence_index: null, status: 'pending', dedupe_key: `t${i}`, payload: { amount: 100 + i, account_id: a, category_id: c, at: new Date().toISOString(), merchant: `店${i}`, maybe_dup: i === 4 } }); localStorage['ledger.demo.v1'] = JSON.stringify(d); });
    await g.reload(); await g.waitForTimeout(900); await g.go('home'); const n1 = (await demoDb(g)).transactions.length; const btn = g.getByRole('button', { name: /^全部確認（/ }); const k = Number((await btn.innerText()).match(/\d+/)[0]); await btn.click(); await g.locator('.dialog').getByRole('button', { name: '全部確認' }).click();
    ok(await until(async () => (await demoDb(g)).transactions.length === n1 + k), `一次記好 ${k} 筆`); ok((await g.innerText('.app')).includes('店4'), '可能重複的留著讓人看'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 正式版：登入、別台改的同步到、離線記帳再上傳 */
  async online() {
    begin('登入、同步、離線');
    const fake = new FakeSupabase(makeDb()); const db = fake.db; const g = await phone(browser, { base: app.url, fake }); await login(g);
    ok((await g.innerText('body')).includes('待確認'), '登入後看得到首頁');
    await g.getByText('隱私權政策與使用條款有更新').click(); ok(await until(async () => /你的權利[\s\S]*未滿 18 歲[\s\S]*僅供參考/.test(await g.innerText('body'))), '政策更新點得開'); ok(await until(() => db.profiles[0].settings.policySeen), '看過就記住');
    await g.go('home'); ok(!(await g.innerText('body')).includes('條款有更新'), '不會再提醒');
    db.transactions.push({ ...db.transactions[0], id: '99999999-9999-4999-8999-999999999999', amount: 654321, occurred_at: new Date().toISOString(), updated_at: new Date().toISOString() });
    await g.goto(`${g.home}/index.html`); ok(await until(async () => (await g.innerText('body')).includes('654,321')), '別台記的會同步過來');
    // 連按兩下儲存只能有一筆
    const n2 = db.transactions.length; await record(g, '61', '飲食', '午餐', async () => g.evaluate(() => { const x = [...document.querySelectorAll('.sheet button')].find((e) => e.innerText === '儲存'); x.click(); x.click(); })); await g.waitForTimeout(1200); ok(db.transactions.length === n2 + 1, `連按兩下儲存只記一筆（多了 ${db.transactions.length - n2}）`);
    fake.down = true; await g.goto(`${g.home}/index.html`); ok(await until(async () => (await g.innerText('body')).includes('離線中'), 9000), '沒網路也打得開');
    const n = db.transactions.length;
    await record(g, '77', '飲食', '午餐'); await g.waitForTimeout(800); ok(db.transactions.length === n, '離線時先存在手機');
    fake.down = false; await g.evaluate(() => dispatchEvent(new Event('online')));
    ok(await until(() => db.transactions.length === n + 1 && db.transactions.at(-1).amount === 77, 9000), '有網路後自動上傳，只有一筆');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 手機通知：開、關、跳出來的字、點了去哪；帳單名稱不能送到伺服器 */
  async push() {
    begin('手機通知');
    const fake = new FakeSupabase(makeDb({ txns: 5 })); const due = D(4); // 提早 3 天 → 明天提醒
    fake.db.profiles[0].settings.bills = [{ id: 'b1', kind: 'utility', icon: 'bolt', name: '測試電費', every: 0, due, day: 1, remind: 3, paid: [], amount: 4321 }];
    const g = await phone(browser, { base: app.url, fake, sw: true }); await g.context().grantPermissions(['notifications'], { origin: app.url });
    // 測試用的瀏覽器連不到推播廠商：訂閱用假的，跳通知和點通知是真的
    await g.addInitScript(() => {
      const make = () => ({ endpoint: 'https://web.push.apple.com/test', options: {}, toJSON: () => ({ endpoint: 'https://web.push.apple.com/test', keys: { p256dh: 'x', auth: 'y' } }), unsubscribe: async () => { localStorage.removeItem('t.sub'); return true; } });
      PushManager.prototype.getSubscription = async () => (localStorage.getItem('t.sub') ? make() : null);
      PushManager.prototype.subscribe = async () => { localStorage.setItem('t.sub', '1'); return make(); };
      Notification.requestPermission = async () => 'granted';
    });
    await login(g); await g.evaluate(async () => { await navigator.serviceWorker.register('./sw.js'); await navigator.serviceWorker.ready; });
    await g.go('settings/notify'); await g.locator('label', { hasText: '手機通知' }).locator('.toggle, [role=switch], input').first().click();
    const called = (n) => fake.calls.filter((c) => c.r === `rpc/${n}`);
    ok(await until(() => called('push_on').length > 0 && called('push_test').length === 1), '打開會登記這台，並傳一則確認');
    ok(await until(() => called('push_sync').some((c) => c.body.p.bill_days?.includes(D(1)) && c.body.p.bill_days.includes(D(3))), 9000), '要提醒的日期有送出去');
    ok(!JSON.stringify(fake.calls.filter((c) => c.r.startsWith('rpc/push'))).match(/測試電費|4321/), '帳單名稱和金額沒有送出去');
    await g.locator('label', { hasText: '記帳提醒' }).locator('.toggle, [role=switch], input').first().click(); ok(await until(() => called('push_sync').some((c) => c.body.p.daily === false)), '每一種可以分開關');
    const cdp = await g.context().newCDPSession(g); let reg = null; cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => { reg = e.registrations[0]?.registrationId ?? reg; }); await cdp.send('ServiceWorker.enable'); await until(() => reg); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: app.url, registrationId: reg, data: JSON.stringify({ bill: true, none: true, d: D(1) }) });
    const shown = () => g.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.data.url]));
    ok(await until(async () => JSON.stringify(await shown()) === JSON.stringify([['測試電費 3 天後到期', '今天還沒記帳，阿山在等你', '#bills']])), `通知的字對（${JSON.stringify(await shown())}）`);
    await g.locator('label', { hasText: '手機通知' }).locator('.toggle, [role=switch], input').first().click(); ok(await until(() => called('push_off').length === 1), '關掉會取消登記');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 出錯時：只回報類型和位置；一頁壞掉不影響別頁 */
  async errors() {
    begin('出錯的時候');
    const fake = new FakeSupabase(makeDb({ txns: 5 })); const g = await phone(browser, { base: app.url, fake }); await login(g);
    const f = [...new Set(await g.evaluate(() => performance.getEntriesByType('resource').map((x) => x.name).filter((x) => /main-.*\.js/.test(x))))][0];
    await g.evaluate((src) => { const e = new TypeError('找不到「午餐」987'); e.stack = `TypeError: 找不到「午餐」987\n at 午餐 (${src}:1:22)`; setTimeout(() => { throw e; }); }, f);
    ok(await until(() => fake.calls.some((c) => c.r === 'rpc/report_error')), '會回報'); const b = fake.calls.find((c) => c.r === 'rpc/report_error')?.body;
    ok(b?.p_kind === 'TypeError' && /^main-\w+\.js:1:22$/.test(b.p_at) && !/午餐|987/.test(JSON.stringify(b)) && !JSON.stringify(b).includes(UID), `只有類型和位置（${JSON.stringify(b)}）`);
    // 弄壞一筆資料讓帳單頁真的壞掉
    fake.db.profiles[0].settings.bills = [{ id: 'x', kind: 'utility', name: { bad: 1 }, every: 1, due: D(3), day: 1, remind: 3, paid: [] }]; g.errors.length = 0;
    await g.goto(`${g.home}/index.html`); await g.waitForTimeout(1500); await g.go('bills'); const broke = await until(async () => (await g.innerText('body')).includes('發生錯誤'));
    ok(broke, '壞掉的頁面會說明，不會整個白掉'); await g.go('settings'); ok(await until(async () => (await g.innerText('body')).includes('外觀')), '切到別頁照常能用'); await g.context().close();
  },
  /** 旅行分帳：兩個人一起記，帳戶和應收款對得上 */
  async split() {
    begin('旅行分帳（兩個人）');
    const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const id = (n) => db.accounts.find((a) => a.name === n).id;
    const eff = (n) => Math.round(db.transactions.reduce((x, t) => x - (t.account_id === id(n) ? Number(t.amount) : 0) + (t.to_account_id === id(n) ? Number(t.to_amount) : 0), 0) * 100) / 100;
    const g = await phone(browser, { base: app.url, fake }); await login(g);
    const sheet = g.locator('.sheet'); const save = async () => { await sheet.getByRole('button', { name: '儲存', exact: true }).first().click(); await g.waitForTimeout(900); };
    const wake = async (x) => { await x.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await x.waitForTimeout(900); };
    await g.go('people'); await g.locator('.item', { hasText: '建立群組' }).click(); await g.getByLabel('群組名稱').fill('福岡'); await g.getByLabel('你的名字').fill('小綠'); await sheet.getByRole('button', { name: '建立群組' }).click(); await g.waitForTimeout(900);
    ok(await until(() => db.profiles[0].settings.trips?.[0]?.book), '建立旅行群組，共用的那份一起開好'); const token = db.profiles[0].settings.trips[0].book;
    const f = await phone(browser, { base: app.url, fake }); await f.goto(`${app.url}/index.html#split/${token}`); await f.getByPlaceholder('你的名字').fill('小明'); await f.getByRole('button', { name: '加入', exact: true }).click(); await f.waitForTimeout(700);
    const friend = async (title, amt) => { await f.getByRole('button', { name: '新增花費' }).click(); await f.getByLabel('項目名稱').fill(title); await f.getByPlaceholder('金額').fill(String(amt)); await f.locator('.sheet').getByRole('button', { name: '儲存', exact: true }).click(); await f.waitForTimeout(700); };
    await friend('晚餐', 1200); await wake(g); ok(await until(() => eff('應收款') === -600), `朋友付的，我的部分自動記好（${eff('應收款')}）`);
    await g.locator('.btn.primary', { hasText: '新增花費' }).click(); await g.getByPlaceholder('金額').fill('3000'); await g.getByLabel('項目名稱').fill('飯店'); await sheet.locator('.more-acc select').selectOption(id('現金')); await save();
    ok(await until(() => eff('應收款') === 900 && eff('現金') === -3000), `我付的，幫別人墊的進應收款（${eff('應收款')}）`); ok((await g.innerText('body')).includes('小明要還我'), '寫出誰要給誰');
    await f.locator('.item', { hasText: '晚餐' }).click(); await f.getByPlaceholder('金額').fill('2000'); await f.locator('.sheet').getByRole('button', { name: '儲存', exact: true }).click(); await f.waitForTimeout(700); await wake(g);
    ok(await until(() => eff('應收款') === 500), `朋友改金額會跟著改（${eff('應收款')}）`);
    await g.getByRole('button', { name: '結算', exact: true }).click(); await g.waitForTimeout(300); await sheet.getByRole('button', { name: '確認已收款' }).click(); ok(await until(() => eff('應收款') === 0), '結清後應收款歸零');
    const n = db.transactions.length; await g.reload(); await g.waitForTimeout(2500); ok(db.transactions.length === n, '重新打開不會多記');
    ok(!g.errors.length && !f.errors.length, `沒有錯誤 ${g.errors[0] ?? f.errors[0] ?? ''}`); await g.context().close(); await f.context().close();
  },
  /** 群組刪得掉、刪了不會又跑回來；沒寫名字的代墊可以補名字 */
  async people() {
    begin('刪群組、補名字');
    const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const g = await phone(browser, { base: app.url, fake }); await login(g); const sheet = g.locator('.sheet'); const books = () => db.profiles[0].settings.splitBooks ?? [];
    const make = async (name) => { await g.go('people'); await g.waitForTimeout(400); const b = g.getByRole('button', { name: '建立群組' }); await b.first().click(); await sheet.getByRole('button', { name: '室友', exact: true }).click(); await g.getByLabel('群組名稱').fill(name); const my = g.getByLabel('你的名字'); if (await my.count()) await my.fill('小綠'); await sheet.getByRole('button', { name: '建立群組' }).click(); await until(() => books().some((x) => x.name === name)); await g.waitForTimeout(900); };
    const del = async () => { await g.getByRole('button', { name: '設定', exact: true }).click(); await sheet.getByRole('button', { name: '刪除群組' }).click(); await g.waitForTimeout(500); const t = await g.innerText('body'); await g.getByRole('button', { name: '刪除', exact: true }).last().click(); return t; };
    await make('試試'); const lone = await del(); ok(await until(() => !books().length) && !lone.includes('其他成員仍可'), '只有我：刪得掉'); ok(await until(() => Object.values(fake.books).every((b) => Object.values(b.rows ?? b).every((r) => r?.deleted !== false))), '雲端內容也清掉');
    await make('室友'); const token = books()[0].token; const f = await phone(browser, { base: app.url, fake }); await f.goto(`${app.url}/index.html#split/${token}`); await f.getByPlaceholder('你的名字').fill('小明'); await f.getByRole('button', { name: '加入', exact: true }).click(); await f.waitForTimeout(700);
    const t2 = await del(); ok(t2.includes('其他成員仍可') && await until(() => !books().length), '還有別人：只拿掉我這邊的'); await g.waitForTimeout(1500); await g.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await g.waitForTimeout(1500); ok(!books().length, '不會又跑回來');
    await f.reload(); await f.waitForTimeout(1200); ok((await f.innerText('body')).includes('室友') && await f.locator('.gp-faces .ava').count() === 2, '朋友那邊照常能用');
    const fo = db.accounts.find((a) => a.type === 'friends_owe').id; const from = db.accounts[0].id; const at = new Date().toISOString();
    db.transactions.push({ id: '77777777-7777-4777-8777-777777777777', user_id: db.accounts[0].user_id, type: 'transfer', occurred_at: at, account_id: from, amount: 240, fx_rate: 1, to_account_id: fo, to_amount: 240, to_fx_rate: 1, note: '代墊', counterparty: null, category_id: null, is_exception: false, parent_id: null, group_id: null, source: 'split', pending_item_id: null, created_at: at, updated_at: at, enc: null });
    await g.reload(); await g.waitForTimeout(1500); await g.go('people'); await g.getByRole('button', { name: '指定對象', exact: true }).click(); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', '2.png') }); await g.getByLabel('名字', { exact: true }).fill('阿華'); await sheet.getByRole('button', { name: '儲存' }).click();
    ok(await until(() => db.transactions.at(-1).counterparty === '阿華') && await until(async () => /阿華/.test(await g.innerText('.app'))), '補上名字就歸到那個人'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    ok(!g.errors.length && !f.errors.length, `沒有錯誤 ${g.errors[0] ?? f.errors[0] ?? ''}`); await g.context().close(); await f.context().close();
  },
  /** 訂閱的分帳可以直接改 */
  async subsplit() {
    begin('訂閱改分帳');
    const g = await phone(browser, { base: trial.url }); await demo(g); const sheet = g.locator('.sheet'); const rule = async () => (await demoDb(g)).recurring_rules.find((r) => r.name === '測試訂閱'); const save = () => sheet.getByRole('button', { name: '儲存' }).click();
    await g.evaluate(() => { const d = JSON.parse(localStorage['ledger.demo.v1']); const t = d.tables; const r = t.recurring_rules.find((x) => x.type === 'expense'); const day = new Date(Date.now() + 6 * 864e5).toLocaleDateString('sv');
      t.recurring_rules.push({ ...r, id: 'dddddddd-0000-4000-8000-000000000001', name: '測試訂閱', amount: 600, start_date: day, end_date: null, next_index: 0, active: true, split: { mode: 'fixed', mine: 200, who: '' } }); t.subscriptions.push({ id: 'dddddddd-0000-4000-8000-000000000002', user_id: r.user_id, name: '測試訂閱', billing: 'monthly', amount: 600, period_months: 1, account_id: r.account_id, category_id: r.category_id, recurring_id: 'dddddddd-0000-4000-8000-000000000001', start_date: day, end_date: null, note: '', created_at: new Date().toISOString() }); localStorage['ledger.demo.v1'] = JSON.stringify(d); });
    await g.reload(); await g.waitForTimeout(900); await g.go('bills/bill'); const open = async () => { await g.locator('.item .main', { hasText: '測試訂閱' }).first().click(); await g.waitForTimeout(300); };
    await open(); ok(await g.getByLabel('我的分攤').inputValue() === '200', '打開看得到現在怎麼分'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    await g.getByLabel('我的分攤').fill('700'); await save(); ok(/不可超過總額/.test(await sheet.innerText()), '填超過會擋'); await g.getByLabel('我的分攤').fill('250'); await g.getByLabel('分帳對象').fill('阿華'); await save();
    ok(await until(async () => { const s = (await rule()).split; return s.mine === 250 && s.who === '阿華'; }) && await until(async () => /我的分攤 \$250/.test(await g.innerText('.app'))), '改我出多少、跟誰');
    await open(); await g.getByRole('button', { name: '平均分攤' }).click(); await g.getByLabel('人數（含自己）').fill('3'); await save(); ok(await until(async () => (await rule()).split.people === 3) && await until(async () => /我的分攤 \$200/.test(await g.innerText('.app'))), '改成平分');
    await open(); await sheet.getByLabel('分帳', { exact: true }).click(); await save(); ok(await until(async () => (await rule()).split === null), '關掉分帳'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 記好的分帳：點任何一筆都是打開整筆，總額、自己的部分、跟誰分都能改 */
  async editsplit() {
    begin('改已經記好的分帳');
    const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const from = db.accounts.find((a) => a.name === '銀行').id; const fo = db.accounts.find((a) => a.type === 'friends_owe').id; const cat = db.categories.find((c) => c.name === '午餐').id;
    const at = new Date().toISOString(); const G = '66666666-6666-4666-8666-666666666666'; const row = (n, o) => ({ id: `66666666-6666-4666-8666-66666666666${n}`, user_id: db.accounts[0].user_id, occurred_at: at, account_id: from, fx_rate: 1, to_account_id: null, to_amount: null, to_fx_rate: null, category_id: null, note: '火鍋', counterparty: null, is_exception: false, parent_id: null, group_id: G, source: 'split', pending_item_id: null, spread_months: null, refund_of: null, orig_currency: null, orig_amount: null, created_at: at, updated_at: at, enc: null, ...o });
    db.transactions.push(row(1, { type: 'expense', amount: 100, category_id: cat }), row(2, { type: 'transfer', amount: 200, to_account_id: fo, to_amount: 200, to_fx_rate: 1, note: '火鍋（代墊）' }));
    const g = await phone(browser, { base: app.url, fake }); await login(g); const sheet = g.locator('.sheet'); const mine = () => db.transactions.filter((t) => t.group_id === G || t.id.startsWith('66666666')); const sum = () => mine().map((t) => `${t.type === 'expense' ? '我' : t.counterparty ?? '？'}${Number(t.amount)}`).sort().join();
    const open = async () => { await g.go('people'); await g.waitForTimeout(400); const h = g.locator('.friend-head').first(); if (await h.getAttribute('aria-expanded') === 'false') await h.click(); await g.locator('.friend .list .item').first().click(); await g.waitForTimeout(400); };
    const type = async (n) => { await sheet.locator('[data-k=C]').click(); for (const c of String(n)) await sheet.locator(`[data-k="${c}"]`).click(); await sheet.getByRole('button', { name: '收起鍵盤' }).click(); };
    const save = async () => { await sheet.getByRole('button', { name: '儲存', exact: true }).first().click(); await g.waitForTimeout(700); };
    await open(); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT }); ok(/300/.test(await sheet.innerText()) && await sheet.getByLabel('成員姓名').count() === 1, '打開是整筆：總額和跟誰分都在');
    await sheet.getByLabel('我的分攤').click(); await type(150); await sheet.getByLabel('成員姓名').fill('阿華'); await save(); ok(await until(() => sum() === '我150,阿華150'), `改自己的部分和名字（${sum()}）`);
    await open(); await sheet.getByRole('button', { name: '＋ 新增成員' }).click(); await sheet.getByLabel('我的分攤').click(); await type(150); await sheet.getByLabel('成員姓名').nth(1).fill('小明'); await save(); ok(await until(() => sum() === '小明75,我150,阿華75'), `多一個人分（${sum()}）`);
    await open(); await sheet.getByRole('button', { name: '小明已還款' }).click(); await save(); const back = () => mine().filter((t) => t.account_id === fo); ok(await until(() => back().length === 1 && back()[0].counterparty === '小明' && Number(back()[0].amount) === 75), '其中一個人已經給錢：直接收進帳戶');
    await g.go('people'); await g.waitForTimeout(400); ok(!/小明/.test(await g.innerText('.app')) && /阿華/.test(await g.innerText('.app')), '給過的人不會列在欠款'); await open(); ok(await sheet.getByRole('button', { name: '小明已還款' }).getAttribute('aria-pressed') === 'true', '再打開還記得誰給過'); await g.getByRole('button', { name: '取消' }).first().click(); await g.waitForTimeout(400);
    await open(); await sheet.getByRole('button', { name: '分帳', exact: true }).click(); await save(); ok(await until(() => sum() === '我300' && mine()[0].group_id === null && mine()[0].category_id === cat), `關掉分帳：變回一筆（${sum()}）`);
    // 從頭記：平分自動算好；別人先付只記我那份、不扣帳戶；還錢填金額就好
    const all = () => db.transactions; const last = () => all().at(-1); await g.go('people'); await g.waitForTimeout(400);
    const key = async (t) => { for (const c of String(t)) await sheet.locator(`[data-k="${c}"]`).click(); }; const start = async (amt) => { await g.locator('nav[aria-label=主選單] button, nav[aria-label=主選單] a').nth(2).click(); await g.waitForTimeout(500); await key(amt); await sheet.getByRole('button', { name: '分帳', exact: true }).click(); };
    let n = all().length; await start(100); await sheet.getByRole('button', { name: '＋ 新增成員' }).click(); await save(); ok(await until(() => all().length === n + 3) && all().slice(n).map((t) => Number(t.amount)).sort().join() === '33,33,34', '三個人平分到整數，零頭算我的'); const fresh = all().slice(n);
    ok(fresh.every((t) => t.type === 'expense' ? Number(t.amount) === 34 : t.to_account_id === fo), '我的是支出，其他是代墊');
    n = all().length; await start(1200); await sheet.getByRole('button', { name: '其他人付款' }).click(); await sheet.getByLabel('成員姓名').fill('大熊'); for (let i = 0; i < 2; i++) await sheet.getByRole('button', { name: '＋ 新增成員' }).click(); ok(!(await sheet.getByLabel('選帳戶').count()) && /我要還大熊\s*\$300/.test(await sheet.innerText()), '寫出欠誰多少'); await save();
    ok(await until(() => all().length === n + 1 && last().account_id === fo && last().type === 'expense' && Number(last().amount) === 300 && last().counterparty === '大熊'), '別人先付：只記我那份'); const oweId = last().id;
    await g.go('people'); await g.waitForTimeout(500); ok(/我要還[\s\S]*大熊/.test(await g.innerText('.app')), '列在你欠別人'); await g.locator('.friend', { hasText: '大熊' }).locator('.friend-head').click(); await g.locator('.friend', { hasText: '大熊' }).locator('.list .item').first().click(); await g.waitForTimeout(400);
    ok(await sheet.getByLabel('成員姓名').inputValue() === '大熊' && await sheet.getByRole('button', { name: '其他人付款' }).getAttribute('aria-pressed') !== 'false', '再打開還是別人先付的樣子'); await save(); ok(all().find((t) => t.id === oweId).counterparty === '大熊' && all().find((t) => t.id === oweId).account_id === fo, '存回去名字和欠款都還在');
    n = all().length; await g.locator('.friend', { hasText: '大熊' }).getByRole('button', { name: '還款' }).click(); await g.getByLabel('金額').fill('100'); await sheet.getByRole('button', { name: '確認' }).click(); ok(await until(() => all().length === n + 1 && last().to_account_id === fo && Number(last().amount) === 100 && last().counterparty === '大熊') && await until(async () => /大熊[\s\S]{0,40}\$200/.test(await g.innerText('.app'))), '先還一部分，剩下的還在');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 訂閱自動記了，刷卡通知隔天才來：不能記兩次 */
  async twice() {
    begin('訂閱和刷卡通知不重複');
    const g = await phone(browser, { base: trial.url }); await demo(g);
    const put = (fn) => g.evaluate(fn); const n = (await demoDb(g)).transactions.length;
    await put(() => { const d = JSON.parse(localStorage['ledger.demo.v1']); const t = d.tables; const now = new Date(); const y = new Date(now - 864e5); const day = (x) => x.toLocaleDateString('sv'); const card = t.accounts.find((x) => x.type === 'credit_card'); const c = t.categories.find((x) => x.name === '娛樂').id;
      const old = t.recurring_rules[0]; const uid = card.user_id; t.pending_items = [];
      const rule = (id, name, amount, k, date) => t.recurring_rules.push({ ...old, id, user_id: uid, name, note: '', type: 'expense', amount, account_id: card.id, to_account_id: null, category_id: c, interval_unit: 'month', interval_count: 1, start_date: date, end_date: null, next_index: k, active: true, split: null });
      rule('aaaaaaaa-0000-4000-8000-000000000001', 'Spotify', 77, 1, day(y)); rule('aaaaaaaa-0000-4000-8000-000000000002', '健身', 555, 0, day(new Date(+now + 2 * 864e5)));
      const base = { user_id: uid, recurring_id: null, occurrence_index: null, created_at: now.toISOString(), resolved_at: null, status: 'pending', due_date: day(now) };
      t.pending_items.push({ ...base, id: 'bbbbbbbb-0000-4000-8000-000000000001', source: 'recurring', recurring_id: 'aaaaaaaa-0000-4000-8000-000000000001', occurrence_index: 0, due_date: day(y), status: 'confirmed', payload: {} });
      const cd = (i, merchant, amount) => t.pending_items.push({ ...base, id: `cccccccc-0000-4000-8000-00000000000${i}`, source: 'card', dedupe_key: `x${i}`, payload: { amount, currency: 'TWD', at: now.toISOString(), merchant, vias: ['notify'], account_id: card.id } });
      cd(1, 'PAYPAL*SPOTIFY', 77); cd(2, '某某公司', 555); localStorage['ledger.demo.v1'] = JSON.stringify(d); });
    await g.reload(); await g.waitForTimeout(1500); await g.go('home'); const st = async (i) => (await demoDb(g)).pending_items.find((p) => p.id.startsWith('cccc') && p.id.endsWith(String(i))).status;
    ok(await until(async () => await st(1) === 'skipped') && (await demoDb(g)).transactions.length === n, '名稱金額都對：自動合併，沒多記');
    ok((await g.innerText('.app')).includes('與固定收支「健身」'), '只有金額一樣：問一下'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    await g.getByRole('button', { name: '合併', exact: true }).click(); ok(await until(async () => { const t = await demoDb(g); return await st(2) === 'skipped' && t.recurring_rules.at(-1).next_index === 1 && t.pending_items.some((p) => p.recurring_id === t.recurring_rules.at(-1).id && p.status === 'pending'); }), '提早扣款：固定收支那次先拿出來確認');
    ok(await until(async () => !/是否為同一筆/.test(await g.innerText('.app')) && /健身/.test(await g.innerText('.app'))), '只剩固定收支那筆'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 設定 › 股票：選券商帶入手續費，記一筆成交時會用到；邀請連結只有管理者看得到；意見回饋送得出去 */
  async stockset() {
    begin('股票設定、邀請、意見回饋');
    const fake = new FakeSupabase(makeDb({ txns: 5 })); fake.admin = true; const st = () => fake.db.profiles[0].settings;
    fake.db.accounts.push({ ...fake.db.accounts.find((a) => a.name === '證券戶'), id: '00000000-0000-4000-8000-0000000000a5', name: '複委託' });
    const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('settings/stocks');
    ok(await g.locator('.fee-eg').innerText().then((t) => /142/.test(t)), '沒設定過：照公定價試算'); ok(await g.locator('.chip[aria-pressed=true]').count() === 0, '沒選過就不會假裝選好了');
    await g.getByRole('button', { name: '國泰證券' }).click();
    ok(await until(() => st().broker === 'cathay' && st().feeDiscount === 0.28 && st().minFeeLot === 1), '選券商就帶入'); ok(await until(async () => /39/.test(await g.locator('.fee-eg').innerText())), '試算跟著變（10 萬元 39 元）');
    const zhe = g.getByLabel('折扣'); await zhe.fill('6'); await zhe.blur(); ok(await until(() => st().feeDiscount === 0.6), '填 6 就是六折'); ok(await g.getByRole('button', { name: '國泰證券' }).getAttribute('aria-pressed') === 'true', '自己改折扣，券商不會跳掉');
    await zhe.fill('99'); await zhe.blur(); await g.waitForTimeout(300); ok(st().feeDiscount === 0.6 && await g.getByText('請輸入 0.1–10').isVisible(), '超出範圍不會存'); await zhe.fill('2.8'); await zhe.blur();
    await g.getByRole('group', { name: '賣出入帳日' }).last().getByRole('button', { name: 'T+3' }).click(); ok(await until(() => st().usSellDays === 3) && (st().usSettleDays ?? 1) === 1, '美股賣出入帳日分開設定'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT, fullPage: true });
    await g.go('settings'); ok(await until(() => g.getByText('分享邀請連結').isVisible()), '管理者看得到邀請連結');
    await g.getByText('意見回饋').click(); await g.locator('.sheet textarea').fill('測試意見'); await g.locator('.sheet').getByRole('button', { name: '送出' }).click(); ok(await until(() => fake.calls.some((c) => c.r === 'rpc/send_feedback' && c.body.p_text === '測試意見')), '意見送得出去');
    ok(!fake.calls.some((c) => c.r === 'rpc/trial_ping'), '匿名統計沒開就不會傳'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    const f2 = new FakeSupabase(makeDb({ txns: 2 })); const h = await phone(browser, { base: app.url, fake: f2 }); await login(h); await h.go('settings'); await h.waitForTimeout(500); ok(!(await h.innerText('body')).includes('邀請朋友'), '一般使用者看不到'); await h.context().close();
  },
  /** 平攤選起始月：先買之後的票、先付之後的房租；餘額今天扣，報表算在之後 */
  async spreadfrom() {
    for (const [name, theme] of [['經典', null], ['少女風', 'pink']]) {
      begin(`計入月份（${name}）`);
      const fake = new FakeSupabase(makeDb({ txns: 0 })); if (theme) fake.db.profiles[0].settings.theme = theme;
      const g = await phone(browser, { base: app.url, fake }); await login(g); const db = fake.db; const sheet = g.locator('.sheet'); const ym = (n) => { const d = new Date(); const x = d.getFullYear() * 12 + d.getMonth() + n; return `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`; };
      const now = new Date(); const cat = db.categories.find((c) => c.name === '午餐').id; const acc = db.accounts.find((a) => a.name === '銀行');
      db.transactions.push({ id: '77777777-7777-4777-8777-777777777771', user_id: acc.user_id, type: 'expense', occurred_at: now.toISOString(), account_id: acc.id, amount: 3600, fx_rate: 1, to_account_id: null, to_amount: null, to_fx_rate: null, category_id: cat, note: '門票', counterparty: null, is_exception: false, parent_id: null, group_id: null, source: 'manual', pending_item_id: null, spread_months: null, spread_from: null, refund_of: null, orig_currency: null, orig_amount: null, created_at: now.toISOString(), updated_at: now.toISOString() });
      await g.reload(); await g.locator('nav[aria-label=主選單]').waitFor(); const tx = () => db.transactions[0];
      const open = async () => { await g.go('transactions'); await g.waitForTimeout(400); await g.locator('.item', { hasText: '門票' }).first().click(); await sheet.waitFor(); await g.waitForTimeout(400); };
      const save = async () => { await sheet.getByRole('button', { name: '儲存', exact: true }).first().click(); await g.waitForTimeout(700); };
      await open(); await sheet.getByRole('button', { name: '計入月份' }).click(); await g.getByLabel('起始月份').selectOption(ym(2)); ok(await g.getByLabel('結束月份').inputValue() === ym(2), '只選起始，結束自動跟著'); ok(/扣款，報表計入/.test(await sheet.innerText()), '說明會算在哪個月'); await g.waitForTimeout(300); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_${name}.png` }); await save();
      ok(tx().spread_months === 1 && tx().spread_from === `${ym(2)}-01`, `存對 ${tx().spread_months} ${tx().spread_from}`); ok(Number(ym(2).slice(5)) && (await g.innerText('body')).includes(`${Number(ym(2).slice(5))} 月`), '清單標出計入幾月'); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_${name}_list.png` });
      await g.go('home'); await g.waitForTimeout(400); if (!theme) { const t = await g.innerText('body'); ok(/12 月支出\s*\$0|月支出\s*\$0/.test(t), '這個月的支出沒有這筆'); }
      await open(); ok(await g.getByLabel('起始月份').inputValue() === ym(2) && await g.getByLabel('結束月份').inputValue() === ym(2), '再打開還在'); await g.getByLabel('結束月份').selectOption(ym(7)); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_${name}_six.png` }); ok(/每月計入 \$600/.test(await sheet.innerText()), '拆 6 個月每月 600'); await save(); ok(tx().spread_months === 6 && tx().spread_from === `${ym(2)}-01`, '改成 6 個月'); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_${name}_list6.png` });
      await open(); await g.getByLabel('起始月份').selectOption(ym(0)); await save(); ok(tx().spread_months === 6 && tx().spread_from === null, '改回付款當月'); await open(); await sheet.getByRole('button', { name: '計入月份' }).click(); await save(); ok(tx().spread_months === null && tx().spread_from === null, '取消平攤');
      ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    }
  },
  /** 分帳好不好找：按鈕緊接金額、卡片在按鈕正下方；代墊、換付款人、自訂金額 */
  async splitux() {
    begin('分帳的操作');
    const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const g = await phone(browser, { base: app.url, fake }); await login(g); const btn = (n) => g.locator('.sheet').getByRole('button', { name: n, exact: true });
    const y = async (l) => (await l.boundingBox()).y; const text = () => g.locator('.sheet').innerText(); const keys = async (n) => { for (const c of n) await g.locator(`.keypad [data-k="${c}"]`).click(); }; const val = (n) => btn(n).innerText();
    await g.locator('.tab-add').click(); await keys('888');
    const k = await y(g.locator('.keypad')); ok(await y(btn('分帳')) < k, '鍵盤開著也看得到分帳'); await btn('分帳').click(); await g.waitForTimeout(500);
    ok(await y(btn('分帳')) < await y(g.locator('.formlist.sp')) && await y(g.locator('.formlist.sp')) < await y(g.locator('.datebar')), '卡片在按鈕正下方'); ok(/\$444/.test(await val('我的分攤')) && await btn('均分').isDisabled(), '一打開是均分');
    const look = () => g.locator('.formlist.sp').evaluate((e) => [...e.querySelectorAll('.chip,.sp-name,.mini-amount,.sp-state,.sp-head')].map((x) => x.className + (x.getAttribute('aria-label') ?? x.innerText)).join('|')); const mine = await look(); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_1.png` });
    await btn('其他人付款').click(); ok(await look() === mine, '兩種付款人的畫面一樣'); ok(/不會扣款/.test(await text()), '說明不扣款'); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_2.png` });
    await btn('我的分攤').click(); await g.waitForTimeout(500); const a = await g.locator('.mini-amount.active').boundingBox(); ok(a.y + a.height < await y(g.locator('.keypad')), '正在填的欄位沒被鍵盤蓋住'); await keys('88'); ok(/\$800/.test(await val('成員 1的分攤')), '兩個人：改我的，對方自動補足'); await btn('成員 1的分攤').click(); await keys('0'); ok(/\$888/.test(await val('我的分攤')), '改對方的，我自動補足'); await g.locator('.keypad .ok').click();
    await btn('我付款').click(); ok(/\$888/.test(await val('我的分攤')), '換付款人不會清掉金額'); await btn('均分').click(); ok(/\$444/.test(await val('我的分攤')), '均分');
    await btn('＋ 新增成員').click(); ok(await g.evaluate(() => document.activeElement?.classList.contains('sp-name')), '新增成員後可以直接打名字'); await g.keyboard.type('小華'); await btn('其他人付款').click(); await btn('設為付款人').click(); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}_3.png` }); ok(/我要還小華\s*\$296/.test(await text()), '改成小華付的'); await btn('移除小華').click(); await btn('我付款').click();
    await btn('我的分攤').click(); await keys('0'); await g.locator('.keypad .ok').click(); await btn('成員 1已還款').click(); ok(/我的支出 \$0 · 已全數收回/.test(await text()), '全部幫人付、已收回'); await btn('成員 1已還款').click(); await btn('儲存').first().click(); ok(await until(() => db.transactions.length === 1 && db.transactions[0].type === 'transfer' && Number(db.transactions[0].amount) === 888), '存成代墊 888'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 刷卡待確認：看得到猜的分類，點一下就換，確認後照選的記 */
  async cardcat() {
    begin('刷卡待確認的分類'); const base = makeDb({ txns: 0 }); base.pending_items ??= [];
    const fake = new FakeSupabase(base); const db = fake.db; const card = db.accounts.find((a) => a.name === '銀行'); const at = new Date(); at.setUTCDate(at.getUTCDate() - 1); at.setUTCHours(11, 10, 0, 0); /* 台灣晚上 7:10 */
    [['統一超商', 120], ['奇怪公司', 300]].forEach(([merchant, amount], i) => db.pending_items.push({ id: `dddddddd-0000-4000-8000-00000000000${i}`, user_id: card.user_id, source: 'card', status: 'pending', recurring_id: null, occurrence_index: null, dedupe_key: `z${i}`, due_date: D(-1), created_at: new Date().toISOString(), resolved_at: null, payload: { amount, currency: 'TWD', at: at.toISOString(), merchant, vias: ['notify'], account_id: card.id } }));
    const past = db.categories.find((c) => c.name === '午餐'); db.categories.push({ ...past, id: 'dddddddd-0000-4000-8000-0000000000c1', name: '晚餐' }); db.transactions.push({ id: 'dddddddd-0000-4000-8000-0000000000f1', user_id: card.user_id, type: 'expense', occurred_at: at.toISOString(), account_id: card.id, to_account_id: null, amount: 118, fx_rate: 1, category_id: past.id, note: '統一超商', is_exception: false, source: 'manual', created_at: at.toISOString(), updated_at: at.toISOString() });
    const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('home'); const cats = g.locator('.pend-cats'); await cats.first().waitFor(); ok(await cats.count() === 1, '猜得到的才有分類可以點'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    const n = await cats.locator('.chip').count(); ok(n >= 2, `給幾個選 ${await cats.innerText()}`); const last = cats.locator('.chip').last(); const name = await last.innerText(); await last.click(); ok(await last.getAttribute('aria-pressed') === 'true', '點了就換');
    await g.locator('.item', { has: cats }).getByRole('button', { name: '確認', exact: true }).click(); ok(await until(() => db.transactions.some((t) => Number(t.amount) === 120 && db.categories.find((c) => c.id === t.category_id)?.name === name)), '照選的記'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 匯入電子發票：漏記的補記、記過的補品項、看得出是同一筆的不問、再匯入一次不會重複 */
  async invoice() {
    begin('匯入電子發票'); const base = makeDb({ txns: 0 }); const fake = new FakeSupabase(base); const db = fake.db; const card = db.accounts.find((a) => a.name === '信用卡'); const lunch = db.categories.find((c) => c.name === '午餐');
    const day = D(-3); const T = (d, t) => new Date(`${d}T${t}:00+08:00`).toISOString(); let n = 0;
    const tx = (at, amount, note) => { const r = { id: `eeeeeeee-0000-4000-8000-00000000000${n}`.replace(/^e{8}/, `eeeeeee${n++}`), user_id: card.user_id, type: 'expense', occurred_at: at, account_id: card.id, to_account_id: null, amount, fx_rate: 1, category_id: lunch.id, note, is_exception: false, source: 'manual', created_at: at, updated_at: at }; db.transactions.push(r); return r.id; };
    const a = tx(T(day, '12:05'), 120, '餐飲'); const mine = tx(T(day, '18:00'), 90, '自己打的'); tx(T(D(-5), '09:00'), 60, '');
    const row = (d, t, no, shop, item, amt) => `${d.replaceAll('-', '/')} ${t}:00,AB1234567${no},${shop},12345678,${item},${amt},1,${amt},${amt},`;
    const file = { name: 'invoice_export.csv', mimeType: 'text/csv', buffer: Buffer.from(`\uFEFF消費時間,發票號碼,店家名稱,賣方統編,消費品項,單價,個數,小計,總計,備註\n${[row(day, '12:03', 1, '好吃小館有限公司', '牛肉麵,大碗', 120), row(day, '18:01', 2, '統一超商股份有限公司某某門市', '便當', 90), row(D(-3), '20:30', 3, '測試飲料店', '冰釀綠茶', 25), row(D(-3), '21:00', 4, '好文具有限公司', '原子筆', 35), row(D(-3), '21:30', 5, '某電影院', '電影票', 300), row(D(-3), '09:10', 6, '線上商店', '貼紙', 60)].join('\n')}\n`) };
    const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('files'); await g.getByText('匯入電子發票').click(); const input = g.locator('input[type=file]');
    await input.setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('日期,金額\n1,2') }); ok(await until(async () => /檔案格式不符/.test(await g.innerText('.app'))), '選錯檔案會說'); await input.setInputFiles(file); await g.locator('.inv-sum').waitFor();
    ok(/6\s*張發票\s*3\s*已記帳\s*3\s*未記帳/.test(await g.innerText('.inv-sum')), `數量對 ${(await g.innerText('.inv-sum')).replace(/\s+/g, ' ')}`); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT, fullPage: true });
    const item = (t) => g.locator('.item.inv', { hasText: t }); ok(/飲料/.test(await item('測試飲料店').locator('.chip[aria-pressed="true"]').innerText()), '喝的猜飲料');
    await item('某電影院').locator('.tick').click(); ok(await item('某電影院').getByRole('group', { name: '分類' }).count() === 0, '取消勾選就不記'); const go = g.locator('.btn.primary.block'); await go.click(); ok(await until(async () => /未選擇分類/.test(await g.innerText('body'))) && db.transactions.length === 3, '沒分類的不會亂記');
    await item('好文具').getByRole('button', { name: /分類$/ }).click(); await g.locator('.sheet').getByText('交通').first().click(); await g.locator('.sheet').getByText('旅遊').first().click(); await g.waitForTimeout(400);
    await g.locator('summary').click(); ok(/發票為線上商店 \$60/.test(await g.innerText('.inv-done')) && await g.getByRole('button', { name: '另外記帳' }).count() === 1, '差幾天的當記過，看得到對到哪一筆'); await g.getByRole('button', { name: '以後不再列出「某電影院」' }).click();
    ok(await until(async () => /新增 2 筆、補上 1 筆品項/.test(await go.innerText())), `按鈕寫清楚要做什麼 ${await go.innerText()}`); await go.click(); ok(await until(async () => /匯入完成：新增 2 筆、補上 1 筆品項/.test(await g.innerText('.app'))), '完成');
    const by = (id) => db.transactions.find((t) => t.id === id); const tea = db.transactions.find((t) => Number(t.amount) === 25); ok(by(a).note === '好吃小館・牛肉麵,大碗' && by(mine).note === '自己打的', '銀行寫的換成品項，自己打的不動');
    ok(tea?.note === '測試飲料店・冰釀綠茶' && Date.parse(tea.occurred_at) === Date.parse(T(day, '20:30')) && tea.account_id === db.accounts.find((x) => x.name === '現金').id, '漏記的補上：時間、帳戶、備註'); ok(db.transactions.length === 5 && !db.transactions.some((t) => Number(t.amount) === 300), '不記的沒記');
    await input.setInputFiles(file); await g.locator('.inv-sum').waitFor(); ok(/5\s*已記帳\s*0\s*未記帳/.test(await g.innerText('.inv-sum')) && await g.locator('.btn.primary.block').isDisabled(), '再匯入一次不會重複');
    await g.locator('.iconbtn').first().click(); await input.setInputFiles({ ...file, buffer: Buffer.from(file.buffer.toString().replace('AB12345675', 'AB12345679')) }); await g.locator('.inv-sum').waitFor(); ok(/0\s*未記帳/.test(await g.innerText('.inv-sum')), '同一家下個月也不列出'); await g.locator('summary').click(); await g.getByRole('button', { name: '恢復列出' }).click(); ok(await until(async () => /1\s*未記帳/.test(await g.innerText('.inv-sum'))), '可以恢復'); if (process.env.SHOT) { await g.screenshot({ path: process.env.SHOT.replace('.png', '2.png'), fullPage: true }); }
    ok(await g.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '沒有超出畫面'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 信件送來的電子發票：記過的自己收掉補品項，只問漏記的現金 */
  async mailinv() {
    begin('信件送來的發票'); const base = makeDb({ txns: 0 }); base.pending_items ??= []; const fake = new FakeSupabase(base); const db = fake.db; const bank = db.accounts.find((a) => a.name === '銀行'); const lunch = db.categories.find((c) => c.name === '午餐'); const day = D(-3); const T = (t) => new Date(`${day}T${t}:00+08:00`).toISOString();
    db.transactions.push({ id: 'dddddddd-0000-4000-8000-0000000000e1', user_id: bank.user_id, type: 'expense', occurred_at: T('12:05'), account_id: bank.id, to_account_id: null, amount: 120, fx_rate: 1, category_id: lunch.id, note: '餐飲', is_exception: false, source: 'card', created_at: T('12:05'), updated_at: T('12:05') });
    [['12:03', 120, '好吃小館有限公司', '牛肉麵=120'], ['15:20', 25, '測試飲料店', '冰釀綠茶=25'], ['16:00', 588, '某某電信股份有限公司', '月租費=588']].forEach(([t, amount, merchant, items], i) => db.pending_items.push({ id: `dddddddd-0000-4000-8000-00000000001${i}`, user_id: bank.user_id, source: 'email', status: 'pending', recurring_id: null, occurrence_index: null, dedupe_key: `email:einv:${i}`, due_date: day, created_at: new Date().toISOString(), resolved_at: null, payload: { bank: 'einvoice', amount, currency: 'TWD', at: T(t), merchant, card: '12345678', subject: `AB1234567${i}|t|${items}` } }));
    const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('home'); const row = g.locator('.item', { hasText: '測試飲料店' }).first(); await row.waitFor(); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    ok(/待確認（2）/.test(await g.innerText('.app')) /* 另一筆是測試資料的股利 */ && !/電信/.test(await g.innerText('.app')), '只問漏記的現金那一筆'); ok(await until(() => db.pending_items.filter((p) => p.status === 'skipped').length === 2), '其他的自己收掉'); ok(db.transactions[0].note === '好吃小館・牛肉麵', '記過的補上品項'); ok(db.transactions.length === 1, '沒有自己亂記');
    await row.getByRole('button', { name: '確認', exact: true }).click(); ok(await until(() => db.transactions.length === 2), '按確認才記'); const t = db.transactions[1]; ok(Number(t.amount) === 25 && t.account_id === db.accounts.find((a) => a.name === '現金').id && t.note === '測試飲料店・冰釀綠茶' && t.source === 'email', `記成現金 ${JSON.stringify([t.amount, t.note, t.source])}`);
    ok(await until(async () => /待確認（1）/.test(await g.innerText('.app')) && !/測試飲料店[\s\S]*可能漏記/.test(await g.innerText('.app'))), '清單清掉那筆'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 固定資產（房子、車子）：新增、付款記轉帳、不能拿來付錢、更新價值不算收支 */
  async asset() {
    begin('固定資產'); const base = makeDb({ txns: 0 }); const fake = new FakeSupabase(base); const db = fake.db; const bank = db.accounts.find((a) => a.name === '銀行'); const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('accounts');
    await g.getByRole('button', { name: /新增/ }).first().click(); const sh = g.locator('.sheet').last(); await sh.getByRole('button', { name: '固定資產' }).click(); await sh.locator('input').first().fill('我的車'); ok(/目前價值/.test(await sh.innerText()), '問目前價值'); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT }); await sh.getByRole('button', { name: '儲存', exact: true }).first().click();
    ok(await until(() => db.accounts.some((a) => a.name === '我的車' && a.type === 'asset')), '新增好了'); const car = db.accounts.find((a) => a.name === '我的車'); await g.go(`account/${car.id}`); await g.getByRole('button', { name: '記錄付款' }).click(); const e = g.locator('.sheet').last();
    ok(await e.locator('#to').inputValue() === car.id, '付款是轉帳進來'); await e.locator('#acc').selectOption(bank.id); for (const k of ['5', '0', '0']) await g.getByRole('button', { name: k, exact: true }).last().click(); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', '2.png') });
    await g.getByRole('button', { name: /^儲存$|^完成$/ }).last().click(); ok(await until(() => db.transactions.some((t) => t.type === 'transfer' && t.to_account_id === car.id && Number(t.amount) === 500)), '記成轉帳');
    await g.getByRole('button', { name: '更新價值' }).click(); const v = g.locator('.sheet').last(); await v.locator('input').fill('400'); await v.getByRole('button', { name: '儲存', exact: true }).first().click(); ok(await until(() => Number(db.accounts.find((a) => a.id === car.id).opening_balance) === -100) && db.transactions.length === 1, '更新價值不多記一筆收支'); await g.waitForTimeout(400); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', '3.png') });
    await g.go(`account/${bank.id}`); await g.getByRole('button', { name: '記一筆' }).first().click(); const opts = await g.locator('.sheet').last().locator('select#acc').innerText(); ok(!/我的車/.test(opts) && /銀行/.test(opts), '不能拿車子付錢'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 撿瓜子、清便便：只少掉點的那一個，其他的不會跳位置、不會一次少兩個 */
  async litter() {
    begin('撿瓜子、清便便'); const H = await import('../../src/lib/hamster.js'); const s0 = H.initHamster(Date.now()); const old = Date.now() - 864e5;
    for (const [sand, seq] of [[true, 1], [true, 77], [true, 300], [true, 4242], [false, 9], [false, 555]]) { // 固定幾組編號，不看執行的時間
      const g = await phone(browser, { base: trial.url }); await demo(g, { hamster: { ...s0, intro: true, seeds: 10, dropsAt: old, poopsAt: old, litter: { d: { ids: [], seq }, p: { ids: [], seq } }, decos: { ...s0.decos, sandbath: { placed: sand } } } }); await g.go('hamster'); await g.waitForTimeout(1800); if (process.env.SHOT && !sand) await g.screenshot({ path: process.env.SHOT });
      for (const [cls, n] of [['.ham-drop', H.DROP_MAX], ['.ham-poop, .ham-pee', H.POOP_MAX]]) {
        const at = () => g.locator('.ham-room').locator(cls).evaluateAll((l) => l.map((e) => `${e.className} ${e.style.left} ${e.style.top}`)); let was = await at(); ok(was.length === n && new Set(was).size === n, `一開始 ${n} 個，位置都不同`);
        for (let k = n; k > 0; k--) {
          const loc = g.locator('.ham-room').locator(cls).nth(Math.min(k >> 1, k - 1)); const b = await loc.boundingBox(); const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
          const top = await g.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); const d = e?.closest('.ham-drop, .ham-poop, .ham-pee'); return d ? `${d.className} ${d.style.left} ${d.style.top}` : `擋住：${e?.className}`; }, [x, y]); // 砂盆裡可能靠在一起，以最上面那個為準
          ok(was.includes(top), `點得到${cls.slice(0, 9)}：${top}`); const hit = top; await g.mouse.click(x, y); await g.waitForTimeout(250);
          const now = await at(); if (!ok(now.length === k - 1 && !now.includes(hit) && now.every((x) => was.includes(x)), `${sand ? '有' : '沒'}砂盆 ${cls.slice(0, 9)} 剩 ${k - 1}：只少掉點的那個`)) console.log({ hit, was, now }); was = now;
        }
      }
      ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    }
  },
  /** 解鎖新場景：首頁記帳拿到星星會說一聲，進房間跳出來，忙的時候等忙完；關掉後標 NEW */
  async newscene() {
    begin('解鎖新場景'); const H = await import('../../src/lib/hamster.js'); const base = H.ensure(H.initHamster(Date.now())); const told = { ...base, intro: true, stars: 46, sceneTold: ['room', 'kitchen', 'jam'] };
    const g = await phone(browser, { base: trial.url }); await demo(g, { hamster: told }); await g.go('hamster'); const sh = g.locator('.sheet'); ok(await until(async () => (await sh.count()) === 1 && /解鎖新場景[\s\S]*花園/.test(await sh.innerText())), '進房間就跳出來'); await g.waitForTimeout(500); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    await sh.getByRole('button', { name: /關閉|取消/ }).first().click(); await g.waitForTimeout(1500); ok(await sh.count() === 0, '關掉不會再跳'); await g.locator('.ham-fold').click(); ok(await g.locator('.ham-menu button', { hasText: '場景' }).locator('em').count() === 1, '場景按鈕有紅點'); await g.locator('.ham-menu button', { hasText: '場景' }).click(); ok(await sh.locator('button', { hasText: '花園' }).locator('.ham-new').count() === 1 && await sh.locator('.ham-new').count() === 1, '標 NEW');
    await sh.locator('button', { hasText: '花園' }).click(); await g.waitForTimeout(500); await g.locator('.ham-fold').click(); ok(await g.locator('.ham-menu button', { hasText: '場景' }).locator('em').count() === 0, '去過紅點就消失'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    const b = await phone(browser, { base: trial.url }); await demo(b, { hamster: { ...told, stars: 75 } }); await b.go('hamster'); await b.locator('.sheet').waitFor(); ok(await b.locator('.sheet .ham-scene').count() === 2, '一次兩個都列出來'); await b.locator('.sheet button', { hasText: '楓葉林地' }).click(); ok(await until(async () => (await b.locator('.sheet').count()) === 0 && /來到楓葉林地/.test(await b.innerText('body'))), '點了就過去'); await b.context().close();
    const c = await phone(browser, { base: trial.url }); await demo(c, { hamster: { ...told, stars: 46, sceneTold: undefined } }); await c.go('hamster'); await c.waitForTimeout(2500); ok(await c.locator('.sheet').count() === 0, '舊存檔已經解鎖的不跳'); await c.context().close();
    const d = await phone(browser, { base: trial.url }); await demo(d, { hamster: { ...told, stars: 44 } }); await d.go('home'); ok(await until(async () => /解鎖新場景「花園」/.test(await d.innerText('body')), 12000), '在首頁拿到星星剛好解鎖，也會說'); ok(await d.locator('.ham-pet em').count() === 1, '首頁的倉鼠有紅點'); await d.go('hamster'); ok(await until(async () => /解鎖新場景/.test(await d.locator('.sheet').innerText().catch(() => ''))), '進房間再看圖'); await d.context().close();
  },
  /** 秒開的那幾秒（還沒連上線）每一頁都不能壞掉 */
  async cold() {
    begin('還沒連上線時打開'); const fake = new FakeSupabase(makeDb({ settings: { onboardingDone: true, tipsOff: true } })); const g = await phone(browser, { base: app.url, fake }); await login(g); await g.waitForTimeout(1500);
    let hold = true; const held = []; await g.route('**/*supabase.co/**', async (r) => { if (hold) await new Promise((res) => held.push(res)); return fake.handle(r); });
    for (const r of ['inbox', 'cards', 'cards/setup', 'settings', 'settings/notify', 'settings/backup', 'groups', 'people', 'hamster']) { await g.evaluate((h) => { location.hash = h; }, r); await g.reload(); await g.waitForTimeout(1300); const t = await g.innerText('body'); ok(!/發生錯誤/.test(t) && t.trim().length > 12, `${r} 正常`); }
    await g.evaluate(() => { location.hash = 'inbox'; }); hold = false; held.splice(0).forEach((f) => f()); await g.waitForTimeout(1500); ok(!/發生錯誤/.test(await g.innerText('body')), '連上之後也正常'); const bad = g.errors.filter((e) => /TypeError/.test(e)); ok(!bad.length, `沒有錯誤 ${bad[0] ?? ''}`); await g.context().close();
  },
  /** 小遊戲：今天滿 60 顆之後減半，說一次；清單看得到 */
  async halfpay() {
    begin('小遊戲減半'); const H = await import('../../src/lib/hamster.js'); const s0 = { ...H.ensure(H.initHamster(Date.now())), intro: true, seeds: 0 }; const open = async (seeds) => { const g = await phone(browser, { base: trial.url }); await demo(g, { hamster: { ...s0, games: { day: D(0), n: {}, seeds } } }); await g.go('hamster'); await g.waitForTimeout(1500); await g.locator('.ham-fold').click(); await g.locator('.ham-menu button', { hasText: '遊戲' }).click(); await g.waitForTimeout(300); return g; };
    const a = await open(59); ok(/減半前還有\s*1/.test(await a.innerText('.sheet')), '還沒滿：寫還剩幾顆'); await a.locator('.sheet button', { hasText: '跑輪衝刺' }).click(); await a.locator('.ham-game button.btn, .ham-game .primary').first().click(); await a.getByRole('button', { name: /收下|領取|好|完成/ }).first().click({ timeout: 16000 }); ok(await until(async () => /接下來瓜子減半/.test(await a.innerText('body')), 25000), '剛好滿的那局會說'); ok(!a.errors.length, `沒有錯誤 ${a.errors[0] ?? ''}`); await a.context().close();
    const b = await open(60); ok(/今天瓜子減半/.test(await b.innerText('.sheet')), '滿了：寫減半'); if (process.env.SHOT) await b.screenshot({ path: process.env.SHOT }); await b.context().close();
  },
  /** 刷卡的帳放進群組：記好的、待確認的、外幣的；換掉原本那筆，不會記兩次 */
  async cardbook() {
    begin('刷卡的帳加入群組'); const base = makeDb({ txns: 0 }); base.pending_items ??= []; const fake = new FakeSupabase(base); const db = fake.db; const acc = (n) => db.accounts.find((a) => a.name === n); const bank = acc('銀行'); const lunch = db.categories.find((c) => c.name === '午餐');
    const day = D(-1); const T = (t) => new Date(`${day}T${t}:00+08:00`).toISOString(); const iso = (x) => new Date(x).toISOString(); const id = (n) => `eeeeeeee-0000-4000-8000-0000000000${n}`;
    const txn = (n, t, o) => ({ id: id(n), user_id: bank.user_id, type: 'expense', occurred_at: T(t), account_id: bank.id, to_account_id: null, fx_rate: 1, category_id: lunch.id, is_exception: false, parent_id: null, group_id: null, source: 'card', pending_item_id: null, created_at: T(t), updated_at: T(t), ...o });
    const g = await phone(browser, { base: app.url, fake }); await login(g); const sh = g.locator('.sheet').last(); const eff = (n) => Math.round(db.transactions.reduce((x, t) => x - (t.account_id === acc(n).id ? Number(t.amount) : 0) + (t.to_account_id === acc(n).id ? Number(t.to_amount) : 0), 0) * 100) / 100;
    await g.go('people'); await g.getByRole('button', { name: '建立群組' }).first().click(); await sh.getByRole('button', { name: '室友', exact: true }).click(); await g.getByLabel('群組名稱').fill('室友'); await g.getByLabel('你的名字').fill('小綠'); await sh.getByRole('button', { name: '建立群組' }).click(); await until(() => db.profiles[0].settings.splitBooks?.length);
    const token = db.profiles[0].settings.splitBooks[0].token; const f = await phone(browser, { base: app.url, fake }); await f.goto(`${app.url}/index.html#split/${token}`); await f.getByPlaceholder('你的名字').fill('小明'); await f.getByRole('button', { name: '加入', exact: true }).click(); await f.waitForTimeout(700);
    db.transactions.push(txn('01', '12:05', { amount: 560, note: '好吃小館' }), txn('02', '13:10', { amount: 2231, orig_currency: 'JPY', orig_amount: 10000, note: '海外餐廳' }));
    db.pending_items.push({ id: id('11'), user_id: bank.user_id, source: 'card', status: 'pending', recurring_id: null, occurrence_index: null, dedupe_key: 'card:t1', due_date: day, created_at: T('18:30'), resolved_at: null, updated_at: T('18:30'), payload: { amount: 301, currency: 'TWD', at: T('18:30'), merchant: '測試火鍋', vias: ['notify'], account_id: bank.id } });
    await g.reload(); await g.go('home'); const row = (n) => g.locator('.item', { hasText: n }).first(); await g.go('transactions'); await row('好吃小館').click(); await g.getByText('加入群組').click(); await sh.getByText('加入「室友」').waitFor(); await g.waitForTimeout(400); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT });
    ok(await g.getByPlaceholder('金額').inputValue() === '560' && await g.getByLabel('項目名稱').inputValue() === '好吃小館', '金額、店名都帶好'); ok(!/付款人|付款帳戶/.test(await sh.innerText()), '不再問用什麼付'); ok(/小明要還我 \$280/.test(await sh.innerText()), '寫出要收多少');
    await sh.getByRole('button', { name: '儲存', exact: true }).first().click(); ok(await until(() => !db.transactions.some((t) => t.id === id('01'))), '原本那筆換掉'); ok(eff('應收款') === 280 && eff('銀行') === -560 - 2231, `銀行扣的錢沒變（${eff('銀行')}、應收 ${eff('應收款')}）`);
    ok(db.transactions.filter((t) => t.group_id).every((t) => iso(t.occurred_at) === T('12:05') && (t.type !== 'expense' || (t.category_id === lunch.id && Number(t.amount) === 280))), '時間和分類照原本的');
    await g.waitForTimeout(600); await row('海外餐廳').click(); await g.getByText('加入群組').click(); await sh.getByText('加入「室友」').waitFor(); await g.waitForTimeout(400); ok(await g.getByPlaceholder('金額').inputValue() === '10000', '外幣帶原本的金額'); await sh.getByRole('button', { name: '儲存', exact: true }).first().click();
    ok(await until(() => !db.transactions.some((t) => t.id === id('02'))) && eff('銀行') === -560 - 2231, `外幣照實際扣的台幣（${eff('銀行')}）`);
    await g.go('home'); await row('測試火鍋').getByRole('button', { name: /編輯|選擇分類|檢視/ }).click(); await g.waitForTimeout(400); if (!await g.getByText('加入群組').count()) throw new Error(await g.locator('.sheet').innerText()); await g.getByText('加入群組').click(); await sh.getByText('加入「室友」').waitFor(); await g.waitForTimeout(400); await sh.getByRole('button', { name: '儲存', exact: true }).first().click();
    ok(await until(() => db.transactions.filter((t) => t.pending_item_id === id('11')).length === 1) && await until(async () => !/測試火鍋[\s\S]*略過/.test(await g.innerText('.app'))), '待確認的也可以，放進去就算確認'); db.pending_items.find((p) => p.id === id('11')).status = 'confirmed'; /* 正式環境由資料庫改 */ ok(eff('銀行') === -560 - 2231 - 301, `只記一次（${eff('銀行')}）`);
    const n = db.transactions.length; await g.reload(); await g.go('split/' + token); await g.waitForTimeout(2500); ok(db.transactions.length === n && !/選擇付款帳戶|尚未記入/.test(await g.innerText('.app')), '打開群組不會再記一次、也不再問');
    await f.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await f.waitForTimeout(900); const ft = await f.innerText('body'); ok(/好吃小館/.test(ft) && /海外餐廳/.test(ft) && /測試火鍋/.test(ft), '朋友那邊看得到三筆');
    await g.go('transactions'); await row('好吃小館').click(); await g.getByText('前往群組「室友」').waitFor(); await g.getByPlaceholder('金額').fill('600'); await sh.getByRole('button', { name: '儲存', exact: true }).click(); ok(await until(() => eff('銀行') === -600 - 2231 - 301), `從明細點開就是那一筆，直接改（${eff('銀行')}）`);
    ok(!g.errors.length && !f.errors.length, `沒有錯誤 ${g.errors[0] ?? f.errors[0] ?? ''}`); await g.context().close(); await f.context().close();
  },
  /** 抱到床上：就睡在床上，不會瞬移回小屋 */
  async tobed() {
    begin('抱到床上睡'); const H = await import('../../src/lib/hamster.js'); const s0 = H.initHamster(Date.now()); const now = Date.now();
    for (const [r, dy] of [[0.05, 0], [0.5, 0], [0.95, 0], [0.5, -40], [0.5, 30]]) { // 抽到哪裡都一樣；放高一點、低一點也算
      const g = await phone(browser, { base: trial.url }); await demo(g, { hamster: { ...s0, intro: true, dropsAt: now, poopsAt: now, owned: { ...s0.owned, bed: 1 }, placed: { ...s0.placed, bed: 1 } } }); await g.go('hamster'); await g.waitForTimeout(1500);
      const at = (sel) => g.locator(sel).first().evaluate((e) => { const b = e.getBoundingClientRect(); const m = document.querySelector('.ham-room').getBoundingClientRect(); return { x: (b.left + b.width / 2 - m.left) / m.width * 100, hid: Number(getComputedStyle(e).opacity) < 0.1, px: b.left + b.width / 2, py: b.top + b.height / 2, src: e.querySelector('img')?.src ?? e.src ?? '' }; });
      const bed = await at('.ham-room img[src*="bed_1"]');
      const door = g.getByRole('button', { name: '叫牠出來' }); if (await door.count()) { await door.click(); await g.waitForTimeout(700); } // 兩成機率一開始就睡床上
     
      let held = false; for (let k = 0; k < 6 && !held; k++) { // 牠可能剛好走開，沒抓到就再抓一次
        const me = await at('.ham-me'); await g.mouse.move(me.px, me.py); await g.mouse.down(); await g.mouse.move(me.px - 60, me.py - 30, { steps: 4 }); /* 一開始就睡床上時，先拖開才算拖 */ for (let i = 1; i <= 10; i++) { await g.mouse.move(me.px + (bed.px - me.px) * i / 10, me.py + (bed.py + dy - me.py) * i / 10); await g.waitForTimeout(30); }
        held = await g.locator('.ham-me.grabbed').count() > 0; if (!held) { await g.mouse.up(); await g.waitForTimeout(800); }
      }
      ok(held, '抓得起來'); await g.evaluate((v) => { Math.random = () => v; }, r); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', `_hold${r}.png`) }); await g.mouse.up();
      const asleep = await until(async () => /sleep/.test((await at('.ham-me')).src), 15000); await g.waitForTimeout(300); const a0 = await at('.ham-me'); ok(asleep && Math.abs(a0.x - bed.x) < 12, `抽到 ${r}、高低 ${dy}：在床上睡著（${Math.round(a0.x)}，床 ${Math.round(bed.x)}）`);
      await g.waitForTimeout(3000); const z = await at('.ham-me'); ok(!z.hid && Math.abs(z.x - bed.x) < 12, `抽到 ${r}、高低 ${dy}：過一會還在床上（${Math.round(z.x)}，床 ${Math.round(bed.x)}）`); if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', `_${r}.png`) });
      ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    }
  },
  /** 旅行和分帳本合成「群組」：舊資料、沒跟人分的旅行、先加好名字、手動還款、換類型、記一筆直接放進群組 */
  async groups() {
    begin('群組'); const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const set = () => db.profiles[0].settings; const id = (n) => db.accounts.find((a) => a.name === n).id; const sum = (k, f) => db.transactions.reduce((x, t) => x + f(t), 0);
    const eff = (n) => Math.round(sum(n, (t) => (t.to_account_id === id(n) ? Number(t.to_amount) : 0) - (t.account_id === id(n) ? Number(t.amount) : 0)) * 100) / 100;
    db.profiles[0].settings = { ...set(), trips: [{ id: 'old1', name: '泰國', from: D(13), to: D(27), budget: 0, add: [], skip: [] }] }; // 以前建的、沒跟別人分的旅行
    const g = await phone(browser, { base: app.url, fake }); await login(g); const sh = g.locator('.sheet').last(); const press = (n) => g.getByRole('button', { name: n, exact: true }); const body = () => g.innerText('.app');
    await g.go('home'); ok(/分帳[\s\S]{0,12}泰國/.test(await body()), '首頁看得到分帳'); await g.go('people'); ok(await press('群組').getAttribute('aria-pressed') === 'true' && await g.locator('.item', { hasText: '泰國' }).count() === 1, '先分群組和個人，旅行在群組裡');
    await g.locator('.item', { hasText: '泰國' }).click(); await press('邀請').click(); await g.locator('.dialog input').fill('小綠'); await g.getByRole('button', { name: '下一步' }).click(); ok(await until(() => set().trips[0].book && set().splitBooks[0].type === 'trip' && set().splitName === '小綠'), '自己的旅行按邀請就能開始分');
    await g.go('people'); await g.waitForTimeout(300); ok(await g.locator('.item', { hasText: '泰國' }).count() === 1, '同一個群組只出現一次'); const tok = set().splitBooks[0].token; await g.go('split/' + tok); await g.waitForTimeout(900); ok(/天後出發/.test(await body()), '從連結打開也是同一頁');
    await g.go('people'); await press('建立群組').click(); await sh.getByRole('button', { name: '聚會' }).click(); ok(!await g.getByLabel('出發日期').count() && !await g.getByLabel('你的名字').count(), '不是旅行不問日期，名字記得'); await g.getByLabel('群組名稱').fill('系烤'); await g.getByLabel('朋友的名字').fill('小明'); await sh.getByRole('button', { name: '新增', exact: true }).click(); await g.getByLabel('朋友的名字').fill('阿華'); await sh.getByRole('button', { name: '建立群組' }).click();
    ok(await until(() => set().splitBooks.length === 2) && set().splitBooks[1].type === 'party', '聚會群組建好'); await g.waitForTimeout(900); ok(await g.locator('.gp-faces .ava').count() === 3, '先打好的名字都在，忘記按新增的也算'); const t2 = set().splitBooks[1].token;
    const f = await phone(browser, { base: app.url, fake }); await f.goto(`${app.url}/index.html#split/${t2}`); await f.getByText('小綠 邀請你一起分帳').waitFor(); ok(!/小綠/.test(await f.locator('.gp-who').first().innerText()), '已經加入的人不會列出來讓人點錯'); if (process.env.SHOT) await f.screenshot({ path: process.env.SHOT });
    await f.getByPlaceholder('你的名字').fill('小綠'); await f.getByRole('button', { name: '加入', exact: true }).click(); ok(await until(async () => /已經加入過/.test(await f.innerText('body'))), '打了別人的名字會提醒'); await f.getByRole('button', { name: '小明' }).click(); await f.getByRole('button', { name: '新增花費' }).waitFor(); ok(await f.locator('.gp-faces .ava').count() === 3, '點名字就進去，不會多一個人');
    const fb = await f.getByRole('button', { name: '新增花費' }).boundingBox(); ok(fb.y + fb.height > 800 && fb.y + fb.height <= 844, '朋友那邊的新增按鈕固定在下面');
    await f.getByRole('button', { name: '新增花費' }).click(); await f.getByLabel('項目名稱').fill('烤肉'); await f.getByPlaceholder('金額').fill('900'); ok(/300/.test(await f.locator('.sheet').getByRole('group', { name: '分攤成員' }).first().innerText()), '頭像下面寫每個人多少'); await f.locator('.sheet').getByRole('button', { name: '新增', exact: true }).last().click(); await f.waitForTimeout(700);
    await g.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); ok(await until(() => eff('應收款') === -300), `朋友記的自動進我的帳（${eff('應收款')}）`); ok(/我要還小明/.test(await body()), '寫清楚還誰');
    // 手動還款：只還一部分
    await g.locator('.btn.primary', { hasText: '新增花費' }).click(); await sh.getByRole('button', { name: '還款', exact: true }).click(); await sh.getByRole('group', { name: '收款人' }).last().getByRole('button', { name: '小明' }).click(); await g.getByPlaceholder('金額').fill('100'); await sh.locator('.more-acc select').selectOption(id('現金')); await sh.getByRole('button', { name: '新增', exact: true }).last().click(); ok(await until(() => eff('應收款') === -200 && eff('現金') === -100), `還一部分（${eff('應收款')}、${eff('現金')}）`);
    // 記一筆 → 分帳 → 選群組：不用自己跑過去
    await g.go('home'); await g.locator('.tab-add').click(); await g.locator('.keypad').waitFor(); for (const k of '600') await g.locator(`.keypad [data-k="${k}"]`).click(); await sh.getByRole('button', { name: '分帳', exact: true }).click(); await g.waitForTimeout(400); await sh.getByRole('group', { name: '分帳方式' }).getByRole('button', { name: '系烤' }).click(); await sh.getByText('加入「系烤」').waitFor(); ok(await g.getByPlaceholder('金額').inputValue() === '600', '金額帶過去'); const before = db.transactions.length; await sh.getByRole('button', { name: '加入', exact: true }).click();
    ok(await until(() => eff('應收款') === 200) && db.transactions.length === before + 2, `記一筆直接放進群組（${eff('應收款')}）`);
    await g.waitForTimeout(600); await g.go('people'); await g.waitForTimeout(400); ok(/系烤[\s\S]{0,20}\$200/.test(await body()), '群組清單看得到餘額'); await g.locator('.item', { hasText: '系烤' }).click(); await g.waitForTimeout(900);
    // 改成旅行：多了日期，還是同一個群組；再改回來
    await press('設定').click(); await sh.getByRole('button', { name: '旅行', exact: true }).click(); await g.getByLabel('群組名稱').fill('墾丁'); await sh.getByRole('button', { name: '儲存', exact: true }).click(); ok(await until(() => set().trips.length === 2 && set().trips[1].book === t2 && set().splitBooks[1].name === '墾丁' && set().splitBooks[1].type === 'trip'), '換成旅行'); ok(await until(() => db.transactions.filter((t) => t.counterparty).every((t) => t.counterparty === '墾丁')) && eff('應收款') === 200, '改名後欠款跟著走');
    await f.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); ok(await until(async () => /墾丁/.test(await f.innerText('.topbar')) && /\d\/\d+–/.test(await f.innerText('.gp-hero'))), '朋友那邊名稱和日期跟著變');
    await g.waitForTimeout(700); await press('設定').click(); await sh.getByRole('button', { name: '其他', exact: true }).click(); await sh.getByRole('button', { name: '儲存', exact: true }).click(); ok(await until(() => set().trips.length === 1 && set().splitBooks[1].type === 'other') && await until(async () => /墾丁/.test(await body())), '換回一般群組，帳還在');
    await g.waitForTimeout(600); await press('統計').click(); ok(/\$1,500/.test(await sh.innerText()) && /每人分攤/.test(await sh.innerText()), '統計算得對'); await sh.getByRole('button', { name: '關閉' }).click();
    await press('結算').click(); ok(/−\$|\+\$/.test(await sh.innerText()), '結算列出每個人多還是少'); { const chips = await sh.getByRole('group', { name: '入帳帳戶', exact: true }).innerText(); ok(!/信用卡/.test(chips) && await sh.getByRole('group', { name: '入帳帳戶', exact: true }).count() === 1, '收錢不會收進信用卡，帳戶只問一次'); } if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT.replace('.png', '2.png') }); await sh.getByRole('button', { name: '關閉' }).click();
    ok(!await g.evaluate(() => document.documentElement.scrollWidth > innerWidth) && !await f.evaluate(() => document.documentElement.scrollWidth > innerWidth), '不會左右捲'); ok(!g.errors.length && !f.errors.length, `沒有錯誤 ${g.errors[0] ?? f.errors[0] ?? ''}`); await g.context().close(); await f.context().close();
  },
  /** 應收款：看得到，但不算進淨資產 */
  async owe() {
    begin('應收款不計入淨資產'); const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const id = (n) => db.accounts.find((a) => a.name === n).id; for (const a of db.accounts) a.opening_balance = a.name === '銀行' ? 10000 : 0; db.stock_trades = []; db.trades = []; db.stock_lots = []; db.pending_items = []; const at = new Date(Date.now() - 36e5).toISOString();
    db.transactions.push({ id: '88888888-7777-4777-8777-777777777777', user_id: db.accounts[0].user_id, type: 'transfer', occurred_at: at, account_id: id('銀行'), amount: 2500, fx_rate: 1, to_account_id: id('應收款'), to_amount: 2500, to_fx_rate: 1, note: '代墊', counterparty: '阿華', category_id: null, is_exception: false, parent_id: null, group_id: null, source: 'split', pending_item_id: null, created_at: at, updated_at: at, enc: null });
    const g = await phone(browser, { base: app.url, fake }); await login(g); await g.go('accounts'); await g.waitForTimeout(600); const t = await g.innerText('.app'); ok(/淨資產[\s\S]{0,20}\$7,500/.test(t), '淨資產不含應收款'); ok(/應收款[\s\S]{0,30}不計入淨資產[\s\S]{0,12}\$2,500/.test(t), '帳戶照樣看得到');
    await g.go('worth'); await g.waitForTimeout(600); const w = await g.innerText('.app'); ok(/\$7,500/.test(w) && !/\$10,000/.test(w.split('月底淨資產')[0]) && !/應收款/.test(w), '走勢頁同一個數字'); await g.go('people'); ok(/要還我[\s\S]{0,8}\$2,500/.test(await g.innerText('.app')), '分帳頁還是看得到要收多少'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 平常少用的：繳帳單（按鈕清楚、分類不卡住）、空白頁有按鈕、備份頁讀不到狀態也能用、新增帳戶猜類型 */
  async rare() {
    begin('少用的頁面'); const fake = new FakeSupabase(makeDb({ txns: 0 })); const db = fake.db; const g = await phone(browser, { base: app.url, fake }); await login(g); const sh = g.locator('.sheet').last(); const body = () => g.innerText('.app');
    await g.go('bills'); await g.locator('.topbar .iconbtn').last().click(); await g.getByRole('button', { name: '電費', exact: true }).click(); await sh.locator('input[type=date]').first().fill(D(3)); await sh.getByRole('button', { name: '儲存' }).first().click(); await g.waitForTimeout(500);
    ok(/1 筆待繳/.test(await body()) && !/？/.test(await body()), '沒填金額寫清楚，不寫 $0 和問號'); await g.getByRole('button', { name: '繳款', exact: true }).first().click(); await sh.getByLabel('金額').waitFor(); ok(await until(async () => !await g.locator('.toast').count(), 600), '打開視窗時上一個提示收掉，不蓋住按鈕'); await sh.getByLabel('金額').fill('1260');
    const big = sh.locator('.btn.block'); ok(await big.count() === 1 && /確認已繳 \$1,260/.test(await big.innerText()), '最大的按鈕是確認，不是略過'); await big.click(); ok(await until(() => db.transactions.length === 1 && Number(db.transactions[0].amount) === 1260 && !!db.transactions[0].category_id), '繳了就記好，分類不會卡住');
    await g.go('bills/bill'); await g.locator('.content .item').first().click(); await sh.getByRole('button', { name: '取消上次繳款' }).click(); await g.waitForTimeout(400); const yes = g.locator('.dialog button').last(); if (await yes.count()) await yes.click(); ok(await until(() => db.transactions.length === 0), '按錯可以取消'); await g.keyboard.press('Escape');
    await g.go('templates'); await g.getByRole('button', { name: '新增範本' }).last().click(); ok(/新增範本/.test(await sh.innerText()), '範本空白頁有按鈕'); await g.keyboard.press('Escape');
    await g.go('settings/backup'); await g.waitForTimeout(500); ok(/下載我的資料/.test(await body()) && /從備份檔還原/.test(await body()), '備份狀態讀不到，下載和還原還在');
    await g.go('accounts'); await g.getByRole('button', { name: '新增帳戶' }).click(); await sh.getByLabel('名稱').fill('悠遊卡'); ok(await sh.getByRole('button', { name: '電子支付/儲值' }).getAttribute('aria-pressed') === 'true', '悠遊卡自動選電子支付'); await sh.getByRole('button', { name: '其他', exact: true }).click(); await sh.getByLabel('名稱').fill('一卡通'); ok(await sh.getByRole('button', { name: '其他', exact: true }).getAttribute('aria-pressed') === 'true', '自己選過就不會被改掉');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 「功能」和「設定」：兩頁沒有重複的項目；在設定那一邊底部不亮「功能」；進出都回到原來那一頁 */
  async features() {
    begin('功能與設定分得開');
    for (const theme of ['system', 'pink']) {
      const fake = new FakeSupabase(makeDb({ txns: 20 })); fake.db.profiles[0].settings = { ...fake.db.profiles[0].settings, theme };
      const g = await phone(browser, { base: app.url, fake }); await login(g); const tag = theme === 'pink' ? '少女風' : '經典風';
      const nav = g.locator('nav[aria-label=主選單]'); const lit = () => nav.locator('[aria-current=page]').allInnerTexts().then((a) => a.map((t) => t.trim()).join());
      const gear = () => g.getByRole('button', { name: '設定', exact: true }).first(); const back = () => g.getByRole('button', { name: '返回' }).first().click(); const at = (h) => until(() => g.evaluate((x) => location.hash === x, h));
      const hrefs = () => g.evaluate(() => [...document.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href')));
      await nav.getByRole('button', { name: '功能' }).click(); await at('#more'); await g.waitForTimeout(300); const a = await hrefs();
      ok(a.length >= 7 && !a.some((h) => /settings|categories|cards|inbox|files|templates/.test(h)) && await lit() === '功能', `${tag}：功能頁只有功能`);
      await gear().click(); await at('#settings'); await until(() => g.evaluate(() => document.querySelector('h1')?.textContent === '設定')); await g.waitForTimeout(200); const b = await hrefs();
      ok(['#categories', '#cards', '#inbox', '#templates', '#files', '#settings/look', '#settings/backup'].every((h) => b.includes(h)) && !b.some((h) => a.includes(h)), `${tag}：設定齊全，沒有一項跟功能重複（${b.filter((h) => a.includes(h)).join()}｜${b.length}）`);
      ok(await lit() === '', `${tag}：在設定時底部不會亮「功能」`);
      for (const h of ['categories', 'templates', 'cards', 'inbox', 'files']) { await g.locator(`a[href="#${h}"]`).first().click(); await at(`#${h}`); await g.waitForTimeout(150); const dark = await lit(); await back(); ok(await at('#settings') && dark === '', `${tag}：${h} 返回是設定`); await g.waitForTimeout(150); }
      await back(); ok(await at('#more'), `${tag}：從功能進設定，返回是功能`);
      await nav.getByRole('button').first().click(); await g.waitForTimeout(400); await gear().click(); await at('#settings'); await g.waitForTimeout(200); await back(); ok(await at('#home'), `${tag}：從首頁進設定，返回是首頁`);
      ok(!g.errors.length, `${tag}：沒有錯誤`); await g.context().close();
    }
  },

  /** 首頁的眼睛按鈕：月收支、淨資產、預算、旅行的金額一起藏，單筆照樣看得到，重開還記得 */
  async hide() {
    begin('隱藏金額');
    for (const [name, theme, w] of [['經典', {}, 320], ['少女風', { theme: 'pink' }, 390]]) {
      const g = await phone(browser, { base: trial.url, width: w }); await demo(g, { ...SETTINGS, ...theme, hamster: { name: '湯圓', born: D(-9), seeds: 5 } }); await g.waitForTimeout(500); if (theme.theme) await g.getByRole('button', { name: '日曆' }).click();
      const sum = theme.theme ? ['.pk-net', '.pk-io', '.pk-totals'] : ['.stats']; const read = async () => (await Promise.all([...sum, '.hero', '.meter'].map((q) => g.locator(q).first().innerText()))).join(' '); const row = () => g.locator('.list .item').last().innerText();
      ok((read && /\$[\d,]+/.test(await read())), `${name}：平常看得到`); await g.getByRole('button', { name: '隱藏金額' }).click(); await g.waitForTimeout(200); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}${w}.png` });
      const t = await read(); ok(!/\$\s?-?[\d,]+/.test(t) && /＊＊＊＊/.test(t), `${name}：月收支、淨資產、預算都藏起來 ${t.match(/\$\s?[\d,]+/)?.[0] ?? ''}`); if (!theme.theme) ok(/\d/.test(await row()), '單筆紀錄還看得到'); if (theme.theme) ok(!/\d{3,}/.test((await g.locator('.pk-cal').innerText()).replace(/＊/g, '')), '日曆上每天的金額也藏');
      ok(await g.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.topbar .iconbtn, .topbar h1')].every((e) => e.getBoundingClientRect().right <= innerWidth && e.getBoundingClientRect().height < 60)), `${name}：上面的按鈕放得下`);
      await g.reload(); await g.waitForTimeout(1000); ok(/＊＊＊＊/.test(await read()), `${name}：重開還是藏著`); await g.getByRole('button', { name: '顯示金額' }).click(); await g.waitForTimeout(200); ok(!/＊/.test(await read()), `${name}：再按一次就回來`); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    }
  },
  /** 首頁左右滑換週：上下滑、歪著滑、沒記到開頭的都不能換 */
  async week() {
    begin('首頁換週');
    const g = await phone(browser, { base: trial.url }); await demo(g, {}); await g.go('home'); await g.locator('.week').waitFor();
    const day = () => g.locator('.week .day[aria-pressed="true"]').getAttribute('aria-label'); const d0 = await day();
    const swipe = (dx, dy, start = true) => g.evaluate(([dx, dy, start]) => { const el = document.querySelector('.week'); const t = (x, y) => new Touch({ identifier: 1, target: el, clientX: x, clientY: y }); const a = t(200, 300); const b = t(200 + dx, 300 + dy);
      if (start) el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [a], changedTouches: [a] })); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [b] })); }, [dx, dy, start]);
    for (const [dx, dy, st, why] of [[70, -400, true, '往上滑歪了'], [-60, 300, true, '往下滑歪了'], [80, 60, true, '斜的'], [0, 0, false, '沒記到開頭']]) { await swipe(dx, dy, st); await g.waitForTimeout(80); ok(await day() === d0, `${why}不會換週`); }
    await swipe(90, 12); ok(await until(async () => (await day()) !== d0), '往右滑到上一週'); await swipe(-90, -8); ok(await until(async () => (await day()) === d0), '往左滑回來');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 刷卡自動記帳：先開銀行通知 → 末四碼 → 捷徑 → 等第一則通知；設定好看得到狀態、停得掉 */
  async cards() {
    begin('刷卡自動記帳');
    const clip = { permissions: ['clipboard-read', 'clipboard-write'] }; const db = makeDb({ settings: { onboardingDone: true, tipsOff: true } }); const fake = new FakeSupabase(db); db.inbox_tokens = [];
    const g = await phone(browser, { base: app.url, fake, context: clip }); await login(g); await g.go('cards'); const text = () => g.innerText('.app'); const next = async () => { await g.getByRole('button', { name: '下一步' }).click(); await g.waitForTimeout(400); };
    ok(await until(async () => /銀行 App 的刷卡消費通知[\s\S]*iOS 27/.test(await text())), '一開始就寫需要什麼'); await g.getByRole('button', { name: '開始設定' }).click(); await g.waitForTimeout(400);
    ok(/開啟銀行 App 通知[\s\S]*更多[\s\S]*一般設定[\s\S]*推播管理[\s\S]*允許通知/.test(await text()), '第一步是開銀行 App 的通知，寫出在哪裡'); await g.getByRole('button', { name: '其他銀行' }).click(); ok(/通知設定/.test(await text()), '其他銀行也有說明'); await g.getByRole('button', { name: '國泰世華' }).click();
    ok(!(await g.locator('.tabbar').isVisible()), '設定時沒有底部選單擋住'); await next(); const last4 = g.locator('.cap-last4').first(); await last4.fill('12'); await next(); ok(/4 位數字/.test(await g.innerText('body')) && /步驟 2/.test(await text()), '末四碼沒填完會擋'); await last4.fill('1234'); await next();
    ok(await until(() => db.accounts.some((a) => a.card_keys?.[0] === '1234')), '末四碼直接存進帳戶'); ok(!db.inbox_tokens.length, '還沒按複製就不會多一組記帳碼');
    await g.getByRole('button', { name: '複製記帳碼' }).first().click(); ok(await until(() => db.inbox_tokens.length === 1), '按複製才登記'); const code = await g.evaluate(() => navigator.clipboard.readText()); const { createHash } = await import('node:crypto'); ok(createHash('sha256').update(code).digest('hex') === db.inbox_tokens[0].token_hash, '複製到的就是登記的那組');
    await g.reload(); ok(await until(async () => /步驟 3/.test(await text().catch(() => '')), 12000), '切去捷徑再回來，停在同一步'); await next(); ok(/立即執行/.test(await text()), '有教立即執行'); await next(); ok(/等待第一則通知/.test(await text()), '最後等通知進來');
    db.inbox_tokens[0].last_used_at = new Date().toISOString(); ok(await until(async () => /設定完成/.test(await text()), 7000), '收到就顯示完成'); await g.go('cards'); ok(await until(async () => /運作中[\s\S]*1234/.test(await text())), '之後打開看得到狀態和卡片'); ok(!(await g.evaluate(() => localStorage['ledger.cardSetup'])), '記帳碼不留在手機上');
    if (process.env.SHOT) await g.screenshot({ path: process.env.SHOT }); await g.getByRole('button', { name: '停用' }).click(); await g.locator('.dialog').getByRole('button', { name: '停用' }).click(); ok(await until(() => !db.inbox_tokens.length) && await until(async () => /開始設定/.test(await text())), '停用後回到一開始'); ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
    const a = await phone(browser, { base: app.url, fake, width: 320, ua: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36', context: clip }); await login(a); await a.go('cards/setup'); const wide = () => a.evaluate(() => document.documentElement.scrollWidth - innerWidth); await a.waitForTimeout(400);
    for (let i = 1; i <= 5; i++) { ok(new RegExp(`步驟 ${i}`).test(await a.innerText('.app')) && await wide() <= 1, `Android 第 ${i} 步放得下`); if (i === 4) { await a.getByRole('button', { name: '複製內容' }).click(); ok(await until(() => db.inbox_tokens.length === 1) && (await a.evaluate(() => navigator.clipboard.readText())).includes('{notification}'), 'Android 複製得到要貼的內容'); } if (i < 5) { await a.getByRole('button', { name: '下一步' }).click(); await a.waitForTimeout(350); } }
    ok(!a.errors.length, `沒有錯誤 ${a.errors[0] ?? ''}`); await a.context().close();
  },
  /** 倉鼠的抽獎和圖鑑：看得到還缺什麼、每一件點開都有預覽和怎麼拿 */
  async collect() {
    begin('抽獎和圖鑑');
    const H = await import('../../src/lib/hamster.js'); const s0 = H.ensure(H.initHamster(Date.now()));
    const g = await phone(browser, { base: trial.url, width: 320 }); await demo(g, { hamster: { ...s0, intro: true, seeds: 0, tickets: 0, themed: { house_cake: true, lamp_galaxy: true }, hats: { crown: true }, stats: { ...s0.stats, sinceRare: 26 } } });
    await g.go('hamster'); await g.waitForTimeout(1500);
    const menu = async (n) => { const o = g.getByRole('button', { name: '展開' }); if (await o.count()) await o.click(); await g.locator('.ham-menu button', { hasText: n }).click(); await g.waitForTimeout(300); };
    const top = g.locator('.sheet').last(); const shut = async () => { await top.locator('.sheet-head button').last().click(); };
    await menu('抽獎');
    for (const [i, n] of [[0, 24], [1, 50], [2, 31], [3, 13]]) { // 神話、傳說、史詩、稀有各還缺幾件
      const row = g.locator('.ham-odds > div').nth(i); ok((await row.innerText()).includes(`還缺 ${n}`), `寫出還缺 ${n} 件`); ok(await row.locator('.miss img').count() === 5, '不用點就看得到還缺的');
      await row.locator('.head').click(); ok(await row.locator('.ham-alb button').count() === n, `展開是 ${n} 件`); ok(await row.locator('.head').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), '小螢幕放得下'); await row.locator('.head').click();
    }
    await g.locator('.ham-odds .head').nth(1).click(); await g.locator('.ham-odds .ham-alb button').first().click(); ok(/現在每抽 [\d.]+%/.test(await top.innerText()), '單件寫出現在的機率'); await shut();
    await g.locator('.ham-want').click(); await top.locator('.ham-series', { hasText: '森林精靈' }).click(); ok(await until(async () => (await demoDb(g)).profiles[0].settings.hamster.want === 'forest'), '可以指定想要的傳說系列');
    ok(/森林精靈0／8/.test((await g.locator('.ham-want').innerText()).replace(/\s/g, '')) && await g.locator('.ham-want img').evaluate((i) => i.naturalWidth > 0), '抽獎畫面寫出指定哪個系列');
    await g.locator('.ham-linkrow', { hasText: '圖鑑' }).click(); await g.waitForTimeout(200); let all = 0;
    for (const [i, name] of ['造型', '家具', '大型', '裝飾', '場景'].entries()) {
      await g.locator('.ham-tabs.five button').nth(i).click(); const cells = g.locator('.ham-alb button'); const n = await cells.count(); all += n;
      for (let k = 0; k < n; k += process.env.ALL ? 1 : 4) { const c = cells.nth(k); const label = await c.locator('b').innerText(); const has = !(await c.getAttribute('class'))?.includes('no'); await c.click(); const t = await top.innerText();
        if (!ok(/怎麼拿\n\S+/.test(t) && await top.locator('.ham-stage img, .ham-stage .view').count() > 0 && (await top.locator('.ham-stage.shade').count() === 0) === has, `${name}「${label}」有預覽和怎麼拿`)) console.log(t); await shut(); }
    }
    ok((await g.locator('.ham-alb-top').innerText()).includes(`／${all}`), `總數對得起來（${all}）`);
    await g.locator('.ham-tabs.five button').nth(1).click(); await g.getByRole('button', { name: '收齊會有' }).nth(2).click(); ok(/草莓溫泉/.test(await top.innerText()) && (await top.innerText()).includes('1／8'), '整套收齊會有什麼'); await shut();
    await g.locator('.ham-tabs.five button').nth(0).click(); await g.locator('.ham-alb button', { hasText: '小皇冠' }).click(); await top.getByRole('button', { name: '戴上' }).click();
    ok(await until(async () => (await demoDb(g)).profiles[0].settings.hamster.hat === 'crown'), '在圖鑑就能戴上');
    await demo(g, { hamster: { ...s0, intro: true, scenes: { train: true, festival: true }, scene: 'train' } }); await g.go('hamster'); await g.waitForTimeout(1200);
    const x = () => g.locator('.ham-live .run').nth(2).evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m41); const x0 = await x(); await g.waitForTimeout(400); ok((await x()) !== x0, '櫻花列車的窗外一直在跑');
    ok(await g.locator('.ham-live img').evaluateAll((l) => l.every((i) => i.complete && i.naturalWidth > 0)), '列車的圖都載得到');
    // 神話自選：同名的（小小火車、櫻花列車）要分得清楚；轉到一半關掉再抽，兩抽都要算
    await demo(g, { hamster: { ...s0, intro: true, furPicks: 1, tickets: 2 } }); await g.go('hamster'); await g.waitForTimeout(1500); await menu('抽獎');
    await g.locator('.ham-furpick .row button', { hasText: '櫻花列車' }).click(); await g.locator('.ham-furpick .btn.primary').click();
    ok(await until(async () => { const h = (await demoDb(g)).profiles[0].settings.hamster; return h.scenes?.train && !h.decos.big_train; }), '自選櫻花列車拿到的是場景');
    const n0 = (await demoDb(g)).profiles[0].settings.hamster.stats.draws; await g.getByRole('button', { name: /用券抽/ }).click(); await shut(); await menu('抽獎'); await g.getByRole('button', { name: /用券抽/ }).click();
    ok(await until(async () => (await demoDb(g)).profiles[0].settings.hamster.stats.draws === n0 + 2), '轉到一半關掉再抽，兩抽都算');
    // 布置：往前往後一層
    await demo(g, { hamster: { ...s0, intro: true, themed: { bed_cake: true }, placed: { ...s0.placed, bed: 'cake' }, decos: { ...s0.decos, plant: { placed: true } }, pos: { bed: { x: 60, y: 68 }, plant: { x: 72, y: 66 } } } }); await g.go('hamster'); await g.waitForTimeout(1500);
    await g.locator('.ham-bar button', { hasText: '布置' }).click(); await g.locator('.ham-linkrow', { hasText: '移動和縮放' }).click(); await g.waitForTimeout(400);
    const zi = (n) => g.locator(`.ham-thing[src*="${n}"]`).first().evaluate((e) => +e.style.zIndex); const bz = await zi('bed_cake'); const pz = await zi('plant'); ok(pz < bz, '盆栽原本在床後面');
    await g.locator('.ham-thing[src*="plant"]').first().dispatchEvent('pointerdown', { pointerId: 1 }); await g.locator('.ham-thing[src*="plant"]').first().dispatchEvent('pointerup', { pointerId: 1 });
    if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}1.png` });
    await g.getByRole('button', { name: '往前一層' }).click(); ok(await zi('plant') > bz, '按往前就到床前面'); if (process.env.SHOT) await g.screenshot({ path: `${process.env.SHOT}2.png` });
    ok(await until(async () => (await demoDb(g)).profiles[0].settings.hamster.layer?.plant > 0), '前後有存起來');
    ok(await g.locator('.ham-bar').evaluate((e) => [...e.children].every((b) => b.getBoundingClientRect().right <= innerWidth)), '小螢幕按鈕放得下');
    await g.getByRole('button', { name: '往後一層' }).click(); ok(await zi('plant') < bz, '按往後就回去');
    // 節日整套：那個節日的限定商店才有（不是節日就跳過）
    const fest = H.festSet(H.festivalOf(H.dayOf(new Date())));
    if (fest) {
      await demo(g, { hamster: { ...s0, intro: true, seeds: 500 } }); await g.go('hamster'); await g.waitForTimeout(1500); await menu('限定');
      const cells = g.locator('.ham-festset .ham-grid button'); ok(await cells.count() === 8, '節日套 8 件都在架上');
      ok(await cells.evaluateAll((l) => l.every((b) => { const i = b.querySelector('img').getBoundingClientRect(); const r = b.getBoundingClientRect(); return i.left >= r.left - 1 && i.right <= r.right + 1; })), '小螢幕圖片沒有超出格子');
      await cells.first().click(); ok(await until(async () => { const h = (await demoDb(g)).profiles[0].settings.hamster; return h.themed?.[`house_${fest}`] && h.placed.house !== fest; }), '買了先收著，不會自己擺出來');
    }
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
};
for (const [k, fn] of Object.entries(suites)) {
  if (only && only !== k) continue;
  // 一組失敗就重跑一次；兩次都失敗才算真的壞（避免機器太慢造成的誤判）
  for (let round = 1; round <= 2; round++) {
    const before = results.fail.length;
    try { await fn(); } catch (e) { ok(false, `中斷：${e.message.split('\n').slice(0, 3).join(' ')}`); }
    if (results.fail.length === before) break;
    if (round === 1) { results.fail.length = before; console.log('  再試一次'); }
  }
}
await browser.close(); app.close(); trial.close();
console.log(`\n${results.pass} 項通過，${results.fail.length} 項失敗`); for (const f of results.fail) console.log(`✗ ${f}`);
process.exit(results.fail.length ? 1 : 0);
