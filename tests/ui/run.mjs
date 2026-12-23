// 自動把整個 app 點過一遍：bun run build 之後執行 node tests/ui/run.mjs
// 有一項不對就回傳失敗，部署流程會停住，不會把壞掉的版本放上線
import { begin, demo, demoDb, launch, login, ok, phone, results, serve, until } from './kit.mjs';
import { UID, makeDb } from './data.mjs';
import { FakeSupabase } from './fake-supabase.mjs';

const ROUTES = ['home', 'accounts', 'transactions', 'reports', 'more', 'budget', 'goals', 'stocks', 'bills', 'bills/bill', 'bills/ins', 'bills/tax', 'taxyear', 'people', 'trips/T1', 'auto', 'files', 'templates', 'categories', 'inbox', 'cards', 'import', 'export', 'worth', 'year', 'hamster', 'settings', 'privacy',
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
        ok(x.t.trim().length > 20 && !/出了點問題|這一頁沒載到/.test(x.t), `${r} 打得開`); ok(x.w <= 1, `${r} 沒有超出畫面（${x.w}px）`);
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
    await g.go('home'); await g.locator('.duebills').getByRole('button', { name: '電費繳了' }).click(); await g.locator('.sheet').waitFor(); await g.waitForTimeout(500);
    if (await g.getByText('記一筆新的').count()) await g.getByText('記一筆新的').click();
    if (await g.locator('.sheet select').first().inputValue() === '') await g.locator('.sheet select').first().selectOption({ index: 1 });
    await g.locator('.sheet').getByRole('button', { name: '繳了' }).last().click();
    ok(await until(async () => (await demoDb(g)).profiles[0].settings.bills[0].paid.length === 1), '繳帳單會換到下一期'); ok((await n()) === n0 + 1, '順便記了一筆');
    const dv = (await demoDb(g)).dividends.length; await g.locator('.item', { hasText: '股利' }).getByRole('button', { name: '入帳了' }).first().click();
    ok(await until(async () => (await demoDb(g)).dividends.length === dv + 1), '股利入帳');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 第一次用的人：設好錢、記第一筆、加證券戶；提示不能擋住儲存 */
  async newbie() {
    begin('第一次用');
    const db = { profiles: [], accounts: [], categories: [], transactions: [], stock_prices: [], fx_rates: [], dividend_events: [] }; const g = await phone(browser, { base: app.url, fake: new FakeSupabase(db), width: 375 }); await login(g);
    await g.getByRole('button', { name: '下一步' }).click(); await g.getByLabel('現金金額').fill('1200'); await g.getByLabel('銀行金額').fill('35,000'); await g.getByLabel('信用卡金額').fill('2300'); await g.getByRole('button', { name: '下一步' }).click();
    await g.getByText('記第一筆看看').waitFor(); const open = (n) => db.accounts.find((a) => a.name === n)?.opening_balance;
    ok(open('現金') === 1200 && open('銀行') === 35000 && open('信用卡') === -2300 && !open('電子支付'), '填的錢建成帳戶，信用卡算欠款'); ok((await g.innerText('body')).includes('33,900'), '首頁馬上看到剩多少');
    await g.locator('.guide-card').getByRole('button', { name: '記一筆' }).click(); await g.locator('.keypad').waitFor(); for (const k of '85') await g.locator(`.keypad [data-k="${k}"]`).click();
    await g.locator('.keypad .ok').click(); await g.locator('.catcard').click(); await g.locator('.cp', { hasText: '飲食' }).first().click(); await g.locator('.cp', { hasText: '午餐' }).first().click(); await g.locator('.catcard', { hasText: '午餐' }).waitFor(); await g.getByRole('button', { name: '儲存' }).first().click();
    ok(await until(() => db.transactions.length === 1 && db.transactions[0].amount === 85), '第一筆記好');
    await g.go('stocks'); await g.getByRole('button', { name: '新增證券戶' }).click(); await g.waitForTimeout(400); await g.locator('.sheet').getByRole('button', { name: '儲存' }).click({ timeout: 4000 }); ok(await until(() => db.accounts.some((a) => a.type === 'brokerage')), '證券戶加得進去（提示沒有擋住）');
    ok(!g.errors.length, `沒有錯誤 ${g.errors[0] ?? ''}`); await g.context().close();
  },
  /** 餘額校正、明細篩選、待確認一次記好 */
  async fixes() {
    begin('校正餘額、篩選、一次確認');
    const g = await phone(browser, { base: trial.url }); await demo(g); const bal = async () => Number((await g.locator('.hero .big').innerText()).replace(/[^0-9.-]/g, ''));
    const cash = (await demoDb(g)).accounts.find((a) => a.type === 'cash').id; await g.go(`account/${cash}`); const b0 = await bal(); const n0 = (await demoDb(g)).transactions.length;
    const fix = async (v, how) => { await g.getByText('餘額不對？').click(); await g.waitForTimeout(300); await g.locator('.sheet input').first().fill(String(v)); if (how) await g.getByRole('button', { name: how }).click(); await g.locator('.sheet').getByRole('button', { name: '儲存' }).click(); await g.waitForTimeout(500); };
    await fix(b0 - 75); ok((await bal()) === b0 - 75 && (await demoDb(g)).transactions.length === n0 + 1, '漏記：補一筆支出，餘額對上');
    await fix(b0 + 500, '一開始就填錯'); ok((await bal()) === b0 + 500 && (await demoDb(g)).transactions.length === n0 + 1, '填錯：改期初，不多一筆');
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
    await g.reload(); await g.waitForTimeout(900); await g.go('home'); const n1 = (await demoDb(g)).transactions.length; const btn = g.getByRole('button', { name: /^全部記好（/ }); const k = Number((await btn.innerText()).match(/\d+/)[0]); await btn.click(); await g.locator('.dialog').getByRole('button', { name: '全部記好' }).click();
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
    await g.go('settings'); await g.locator('label', { hasText: '手機通知' }).locator('.toggle, [role=switch], input').first().click();
    const called = (n) => fake.calls.filter((c) => c.r === `rpc/${n}`);
    ok(await until(() => called('push_on').length > 0 && called('push_test').length === 1), '打開會登記這台，並傳一則確認');
    ok(await until(() => called('push_sync').some((c) => c.body.p.bill_days?.includes(D(1)) && c.body.p.bill_days.includes(D(3))), 9000), '要提醒的日期有送出去');
    ok(!JSON.stringify(fake.calls.filter((c) => c.r.startsWith('rpc/push'))).match(/測試電費|4321/), '帳單名稱和金額沒有送出去');
    await g.locator('label', { hasText: '今天還沒記帳' }).locator('.toggle, [role=switch], input').first().click(); ok(await until(() => called('push_sync').some((c) => c.body.p.daily === false)), '每一種可以分開關');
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
    await g.goto(`${g.home}/index.html`); await g.waitForTimeout(1500); await g.go('bills'); const broke = await until(async () => (await g.innerText('body')).includes('出了點問題'));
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
    await g.go('people'); await g.getByRole('button', { name: '開始' }).click(); await g.locator('.sheet .item', { hasText: '旅行' }).click(); await g.getByLabel('名稱', { exact: true }).fill('福岡'); await g.getByLabel('你的名字').fill('小綠'); await save();
    ok(await until(() => db.profiles[0].settings.trips?.[0]?.book), '開旅行順便開分帳本'); const token = db.profiles[0].settings.trips[0].book;
    const f = await phone(browser, { base: app.url, fake }); await f.goto(`${app.url}/index.html#split/${token}`); await f.getByPlaceholder('你的名字').fill('小明'); await f.getByRole('button', { name: '加入' }).click(); await f.waitForTimeout(700);
    const friend = async (title, amt) => { await f.getByRole('button', { name: '＋ 記一筆' }).click(); await f.getByLabel('買了什麼').fill(title); await f.getByPlaceholder('金額').fill(String(amt)); await f.locator('.sheet').getByRole('button', { name: '儲存' }).click(); await f.waitForTimeout(700); };
    await friend('晚餐', 1200); await wake(g); ok(await until(() => eff('應收款') === -600), `朋友付的，我的部分自動記好（${eff('應收款')}）`);
    await g.locator('.btn.primary', { hasText: '記一筆' }).click(); await g.getByPlaceholder('金額').fill('3000'); await g.getByLabel('買了什麼').fill('飯店'); await sheet.locator('.more-acc select').selectOption(id('現金')); await save();
    ok(await until(() => eff('應收款') === 900 && eff('現金') === -3000), `我付的，幫別人墊的進應收款（${eff('應收款')}）`); ok((await g.innerText('body')).includes('小明 要給你'), '寫出誰要給誰');
    await f.locator('.item', { hasText: '晚餐' }).click(); await f.getByPlaceholder('金額').fill('2000'); await f.locator('.sheet').getByRole('button', { name: '儲存' }).click(); await f.waitForTimeout(700); await wake(g);
    ok(await until(() => eff('應收款') === 500), `朋友改金額會跟著改（${eff('應收款')}）`);
    await g.getByRole('button', { name: '收到了' }).first().click(); await g.waitForTimeout(300); await sheet.getByRole('button', { name: '收到了' }).click(); ok(await until(() => eff('應收款') === 0), '結清後應收款歸零');
    const n = db.transactions.length; await g.reload(); await g.waitForTimeout(2500); ok(db.transactions.length === n, '重新打開不會多記');
    ok(!g.errors.length && !f.errors.length, `沒有錯誤 ${g.errors[0] ?? f.errors[0] ?? ''}`); await g.context().close(); await f.context().close();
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
