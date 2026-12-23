// 不註冊、資料存在自己手機的版本：不能掉資料、備份還原要對、提醒的時機、搬家
import { describe, expect, test } from 'bun:test';
import { cleanBackup, createLocalBackend } from '../src/data/local.js';
import { seedBlank } from '../src/data/blank.js';
import { packText, unpackText } from '../src/data/transfer.js';
import { envOf, outsideUrl } from '../src/lib/env.js';
import { nextCard, pingOf, snoozePatch } from '../src/lib/trial.js';

/** 假的手機儲存空間；full＝空間滿了 */
function phoneDisk() {
  const d = { saved: null, full: false, writes: 0 };
  return Object.assign(d, {
    load: async () => (d.saved ? structuredClone(d.saved) : null),
    save: async (db, changed = Object.keys(db.tables)) => {
      await Promise.resolve();
      if (d.full) throw new Error('手機空間不夠');
      d.writes++;
      const old = d.saved?.tables ?? {};
      d.saved = structuredClone({ ...db, tables: { ...old, ...Object.fromEntries(changed.map((t) => [t, db.tables[t]])) } });
    },
    clear: async () => { d.saved = null; },
    changedElsewhere: async () => false,
  });
}
async function open(disk = phoneDisk()) { const b = createLocalBackend({ device: disk }); await b.ready; const user = await b.startDemo(seedBlank); return { b, disk, user, t: await b.loadAll() }; }
const cat = (t, n) => t.categories.find((c) => c.name === n).id;
const spend = (t, amount, extra = {}) => ({ type: 'expense', account_id: t.accounts[0].id, category_id: cat(t, '午餐'), amount, occurred_at: '2026-12-24T04:00:00Z', ...extra });

describe('存在手機的帳本', () => {
  test('空白帳本：有現金和常用分類，沒有假資料；重新打開還在', async () => {
    const { b, disk, user, t } = await open();
    expect(user.device).toBe(true); expect(user.demo).toBeUndefined();
    expect(t.transactions).toEqual([]); expect(t.accounts.map((a) => a.name)).toEqual(['現金', '應收款']); expect(t.accounts.every((a) => a.opening_balance === 0)).toBe(true);
    await b.insert('transactions', [spend(t, 85)]);
    const again = createLocalBackend({ device: disk }); await again.ready;
    expect((await again.getUser()).id).toBe(user.id); expect((await again.loadAll()).transactions.map((x) => x.amount)).toEqual([85]);
  });
  test('手機滿了：要丟錯誤，而且畫面上不能留著沒存進去的那筆', async () => {
    const { b, disk, t } = await open(); await b.insert('transactions', [spend(t, 1)]);
    disk.full = true;
    await expect(b.insert('transactions', [spend(t, 2)])).rejects.toThrow('空間不夠');
    await expect(b.update('accounts', t.accounts[0].id, { name: '錢包' })).rejects.toThrow('空間不夠');
    expect((await b.loadAll()).transactions).toHaveLength(1); expect((await b.loadAll()).accounts[0].name).toBe('現金');
    disk.full = false; await b.insert('transactions', [spend(t, 3)]);
    expect(disk.saved.tables.transactions.map((x) => x.amount)).toEqual([1, 3]);
  });
  test('一批裡有一筆不對，整批都不存', async () => {
    const { b, disk, t } = await open();
    await expect(b.insert('transactions', [spend(t, 1), spend(t, 2, { category_id: null })])).rejects.toThrow('請選擇分類');
    expect((await b.loadAll()).transactions).toEqual([]); expect(disk.saved.tables.transactions).toEqual([]);
  });
  test('同時存很多筆，每一筆都在', async () => {
    const { b, disk, t } = await open();
    await Promise.all(Array.from({ length: 40 }, (_, i) => b.insert('transactions', [spend(t, i + 1)])));
    expect(disk.saved.tables.transactions.map((x) => x.amount).sort((x, y) => x - y)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });
  test('只改設定時，不用重寫整本交易', async () => {
    const { b, disk, user } = await open(); const seen = []; const save = disk.save; disk.save = (db, ch) => { seen.push(ch); return save(db, ch); };
    await b.update('profiles', user.id, { settings: { a: 1 } }); expect(seen).toEqual([['profiles']]);
  });
  test('匯率：半天抓一次，沒網路用上次的', async () => {
    const disk = phoneDisk(); let n = 0; let down = false;
    const b = createLocalBackend({ device: disk, fx: async () => { n++; if (down) throw new Error('x'); return [{ currency: 'JPY', rate_date: '2026-12-24', rate: 0.21 }]; } });
    await b.ready; await b.startDemo(seedBlank);
    expect((await b.loadShared()).fx_rates).toHaveLength(1); await b.loadShared(); expect(n).toBe(1);
    down = true; const again = createLocalBackend({ device: disk, fx: async () => { throw new Error('x'); } }); await again.ready; expect((await again.loadShared()).fx_rates[0].rate).toBe(0.21);
  });
});

describe('備份、搬家', () => {
  test('複製 → 在新的地方貼上，帳完全一樣', async () => {
    const a = await open(); await a.b.insert('transactions', [spend(a.t, 85, { note: '雞腿便當🍱' }), spend(a.t, 120)]);
    await a.b.update('profiles', a.user.id, { settings: { ...a.t.profiles[0].settings, copiedAt: '2026-12-24', hamster: { name: '小白' } } });
    const text = await packText(await a.b.loadAll(), a.user.id);
    expect(text).toContain('MOUNTNEY1.');
    const got = await unpackText(`前面的字\n${text}\n後面的字`); expect(got.summary).toMatchObject({ transactions: 2, accounts: 2 });
    const c = await open(); await c.b.insert('transactions', [spend(c.t, 999)]);
    await c.b.restoreBackup(got.payload.data, got.summary.user);
    const t = await c.b.loadAll(); const src = await a.b.loadAll();
    const strip = (rows) => rows.map(({ user_id, ...r }) => r);
    expect(strip(t.transactions)).toEqual(strip(src.transactions)); expect(strip(t.accounts)).toEqual(strip(src.accounts));
    expect(t.transactions.every((r) => r.user_id === c.user.id)).toBe(true);
    const s = t.profiles[0].settings; expect(s.hamster.name).toBe('小白'); expect(s.copiedAt).toBeUndefined(); expect(s.trialId).toBe(a.t.profiles[0].settings.trialId);
  });
  test('貼錯東西、複製不完整，要講清楚', async () => {
    await expect(unpackText('你好')).rejects.toThrow('沒有可以貼上的資料'); await expect(unpackText('')).rejects.toThrow('沒有可以貼上的資料');
    const { t, user } = await open(); const text = await packText(t, user.id); await expect(unpackText(text.slice(0, -60))).rejects.toThrow('沒有複製完整');
  });
  test('備份檔的內容不能直接信', async () => {
    const { b, t, user } = await open(); const src = { tables: { ...t, transactions: [{ id: 'x', user_id: user.id, ...spend(t, 5) }] } };
    expect(cleanBackup({ tables: { ...src.tables, evil: [{ id: 1 }] } }, user.id, 'me').evil).toBeUndefined();
    const bad = (patch) => expect(() => cleanBackup({ tables: { ...src.tables, ...patch } }, user.id, 'me')).toThrow('不完整');
    bad({ accounts: [] }); bad({ transactions: 'x' }); bad({ transactions: [{ ...src.tables.transactions[0], amount: 'abc' }] }); bad({ transactions: [{ ...src.tables.transactions[0], account_id: 'no' }] });
    bad({ transactions: [{ ...src.tables.transactions[0], occurred_at: 'x' }] }); bad({ transactions: [{ ...src.tables.transactions[0], type: 'x' }] });
    expect(() => cleanBackup(null, null, 'me')).toThrow('不完整');
    await expect(b.restoreBackup({ tables: {} }, user.id)).rejects.toThrow('不完整'); expect((await b.loadAll()).accounts).toHaveLength(2);
  });
  test('別人的資料混在備份裡，只拿自己的', async () => {
    const { t, user } = await open(); const other = { ...t.accounts[0], id: 'zz', user_id: 'other' };
    expect(cleanBackup({ tables: { ...t, accounts: [...t.accounts, other] } }, user.id, 'me').accounts).toHaveLength(2);
  });
});

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const AND = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36';
describe('在哪裡打開的', () => {
  test('認得出脆、IG、LINE 裡的瀏覽器', () => {
    expect(envOf(IOS)).toEqual({ os: 'ios', inApp: null, standalone: false }); expect(envOf(AND)).toEqual({ os: 'android', inApp: null, standalone: false });
    expect(envOf(`${IOS} Barcelona 402.0`).inApp).toBe('脆'); expect(envOf(`${AND.replace('Pixel 9', 'Pixel 9; wv')} Barcelona 402`).inApp).toBe('脆');
    expect(envOf(`${IOS} Instagram 402.0`).inApp).toBe('Instagram'); expect(envOf(`${IOS} Line/15.1`).inApp).toBe('LINE'); expect(envOf(IOS, { standalone: true }).inApp).toBeNull();
    expect(envOf('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', { touch: 5 }).os).toBe('ios'); expect(envOf('Mozilla/5.0 (Windows NT 10.0)').os).toBe('other');
  });
  test('跳出去的連結', () => {
    const h = 'https://mountneyy.github.io/#home';
    expect(outsideUrl(envOf(`${IOS} Barcelona`), h)).toBe('x-safari-https://mountneyy.github.io/#install');
    expect(outsideUrl(envOf(`${AND} Barcelona`), h)).toBe('intent://mountneyy.github.io/?from=app#Intent;scheme=https;action=android.intent.action.VIEW;end');
    expect(outsideUrl(envOf(`${IOS} Line/15`), h)).toContain('openExternalBrowser=1');
  });
});

describe('首頁提醒，一次一件', () => {
  const tx = (n, days = 1) => Array.from({ length: n }, (_, i) => ({ created_at: new Date(Date.parse('2026-12-10T04:00:00Z') + (i % days) * 864e5).toISOString(), source: 'manual' }));
  const st = (settings, transactions, since = '2026-12-10T00:00:00Z') => ({ settings, transactions, since });
  const web = envOf(IOS); const app = envOf(IOS, { standalone: true }); const pc = envOf('Windows');
  test('還沒記帳不吵；記了第一筆先放到主畫面', () => {
    expect(nextCard(st({}, []), web, '2026-12-10')).toBeNull(); expect(nextCard(st({}, tx(1)), web, '2026-12-10')).toBe('install'); expect(nextCard(st({}, tx(1)), pc, '2026-12-10')).toBeNull();
    const s = snoozePatch({}, 'install', '2026-12-10'); expect(nextCard(st(s, tx(1)), web, '2026-12-12')).toBeNull(); expect(nextCard(st(s, tx(1)), web, '2026-12-13')).toBe('install');
    expect(nextCard(st({ copiedAt: '2026-12-10' }, tx(1)), web, '2026-12-10')).toBe('moved'); expect(nextCard(st({ copiedAt: '2026-12-10' }, tx(1)), app, '2026-12-10')).toBeNull();
  });
  test('記了幾筆才問有多少錢；一週沒備份才提醒；記滿 10 天才問要不要 App', () => {
    expect(nextCard(st({}, tx(2)), app, '2026-12-10')).toBeNull(); expect(nextCard(st({}, tx(3)), app, '2026-12-10')).toBe('money');
    const m = { moneyAsked: true }; expect(nextCard(st(m, tx(12, 3)), app, '2026-12-16')).toBeNull(); expect(nextCard(st(m, tx(12, 3)), app, '2026-12-17')).toBe('backup'); expect(nextCard(st(m, tx(9, 3)), app, '2026-12-17')).toBeNull();
    expect(nextCard(st({ ...m, lastBackup: { at: '2026-12-17', n: 12 } }, tx(12, 3)), app, '2026-12-30')).toBeNull();
    const b = { ...m, lastBackup: { at: '2026-12-20', n: 12 } }; expect(nextCard(st(b, tx(12, 10)), app, '2026-12-21')).toBe('want'); expect(nextCard(st({ ...b, want: 'no' }, tx(12, 10)), app, '2026-12-21')).toBeNull();
  });
  test('匿名統計只有這幾個欄位，關掉就不傳', () => {
    const p = pingOf(st({ trialId: 'id1' }, [{ created_at: '2026-12-10T04:00:00Z', amount: 99, note: '秘密', source: 'manual' }]), app, '2026-12-10');
    expect(p).toEqual({ key: '2026-12-10:1', body: { p_id: 'id1', p_rec: true, p_n: 1, p_app: true, p_os: 'ios', p_want: null } }); expect(JSON.stringify(p)).not.toMatch(/秘密|99/);
    expect(pingOf(st({ trialId: 'id1', statsOff: true }, []), app, '2026-12-10')).toBeNull(); expect(pingOf(st({}, []), app, '2026-12-10')).toBeNull();
  });
});
