// 讀寫一個共用群組（登入的人和拿連結進來的訪客共用）
import { useCallback, useEffect, useRef, useState } from 'react';
import { bookKeys, linkOf, newPerson, newToken, openBook, openRow, sealBook, sealRow } from '../lib/splitbook.js';

export const CURRENCIES = ['TWD', 'JPY', 'KRW', 'USD', 'EUR', 'THB', 'HKD', 'CNY', 'SGD', 'GBP', 'AUD', 'VND', 'MYR', 'PHP'];
export const CATS = [['food', '餐飲'], ['coffee', '飲料'], ['bag', '購物'], ['shirt', '服飾'], ['home', '住宿'], ['bus', '交通'], ['plane', '機票'], ['film', '娛樂'], ['receipt', '其他']];
export const uuid = () => crypto.randomUUID();
export const num = (s) => { const n = Number(String(s ?? '').replace(/,/g, '')); return Number.isFinite(n) && String(s ?? '').trim() !== '' ? n : null; };

/** 讀寫一個群組：先全部拿，之後每 15 秒拿有變動的 */
export function useBook(api, token) {
  const [st, setSt] = useState({ status: 'loading' });
  const ref = useRef({ keys: null, since: null, rows: new Map() });
  const publish = useCallback((book) => {
    const rows = [...ref.current.rows.values()];
    setSt((s) => ({
      status: 'ok', book: book ?? s.book,
      people: rows.filter((r) => r.rk === 'person' && !r.deleted).sort((a, b) => a.at.localeCompare(b.at)),
      items: rows.filter((r) => r.rk === 'item' && !r.deleted).sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at)),
    }));
  }, []);
  const pull = useCallback(async (full) => {
    const c = ref.current;
    if (!c.keys) c.keys = await bookKeys(token);
    const { lookup, key } = c.keys;
    const r = await api.get(lookup, full ? null : c.since);
    if (!r) { setSt({ status: 'missing' }); return; }
    const book = await openBook(key, lookup, r.enc);
    for (const row of r.rows) {
      if (row.deleted) { c.rows.set(row.id, { id: row.id, rk: row.kind, deleted: true, at: row.updated_at }); continue; }
      try {
        const v = await openRow(key, lookup, row.id, row.kind, row.enc);
        const prev = c.rows.get(row.id);
        c.rows.set(row.id, { ...v, id: row.id, rk: row.kind, at: prev?.at ?? row.updated_at });
      } catch { /* 解不開的列略過 */ }
    }
    c.since = new Date(Date.parse(r.now) - 10000).toISOString();
    publish(book);
    return [...c.rows.values()].filter((x) => x.rk === 'person' && !x.deleted).length;
  }, [api, token, publish]);

  useEffect(() => {
    let alive = true;
    pull(true).catch((e) => alive && setSt({ status: 'error', error: e }));
    const tick = () => { if (document.visibilityState === 'visible') pull(false).catch(() => {}); };
    const t = setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [pull]);

  const put = useCallback(async (kind, id, obj, deleted = false) => {
    const { lookup, key } = ref.current.keys;
    const enc = await sealRow(key, lookup, id, kind, deleted ? {} : obj);
    const at = await api.put(lookup, id, kind, enc, deleted);
    const prev = ref.current.rows.get(id);
    ref.current.rows.set(id, deleted ? { id, rk: kind, deleted: true, at } : { ...obj, id, rk: kind, at: prev?.at ?? at });
    publish();
  }, [api, publish]);
  /** 只剩我一個人的分帳本：雲端上的內容也清掉 */
  const wipe = useCallback(async () => {
    for (const r of [...ref.current.rows.values()].filter((x) => !x.deleted)) await put(r.rk, r.id, null, true);
  }, [put]);
  const rename = useCallback(async (book) => {
    const { lookup, key } = ref.current.keys;
    await api.rename(lookup, await sealBook(key, lookup, book));
    publish(book);
  }, [api, publish]);
  return { ...st, put, wipe, rename, reload: () => pull(true) };
}

/** 邀請：手機跳分享，不行就複製連結 */
export async function shareBook(token, name, toast, text = `加入「${name}」一起分帳，不用下載也不用註冊`, done = '已複製邀請連結') {
  const url = linkOf(token);
  if (navigator.share) try { await navigator.share({ title: name, text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${text}\n${url}`); toast(done); } catch { toast(url); }
}

/** 建一個新的群組（要登入）：回傳 { token, me }。mates＝先幫朋友加好的名字，info＝類型和日期 */
export async function createBook(api, { name, currency = 'TWD', me, mates = [], ...info }) {
  const token = newToken();
  const { lookup, key } = await bookKeys(token);
  await api.create(lookup, await sealBook(key, lookup, { name, currency, by: me, ...info }));
  const put = async (obj) => { const id = uuid(); await api.put(lookup, id, 'person', await sealRow(key, lookup, id, 'person', obj)); return id; };
  const people = [newPerson([], me, { on: true })];
  for (const m of mates) people.push(newPerson(people, m));
  const mine = await put(people[0]); for (const p of people.slice(1)) await put(p);
  return { token, me: mine };
}
