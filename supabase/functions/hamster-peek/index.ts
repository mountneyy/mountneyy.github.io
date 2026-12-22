// 桌面小工具用：給一個隨機代號，回倉鼠的樣子和接下來 24 小時的飽足、水、便便。
// 只回下面 pick() 列的這幾項，不含任何帳務、帳號資料；只讀不寫。代號存在 hamster_peek，刪掉就停用。
// 數字和 src/lib/hamster.js 一致，那邊改了這裡也要改。
const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const HOUR = 3600e3;
const FOODS: Record<string, [number, string?]> = { seed: [10], carrot: [20, 'veg'], apple: [18, 'veg'], corn: [30, 'veg'], mealworm: [40, 'meat'], oat: [12], peanut: [15], cucumber: [14, 'veg'], broccoli: [18, 'veg'], blueberry: [18, 'veg'], pear: [20, 'veg'], strawberry: [22, 'veg'], pumpkin: [25, 'veg'], walnut: [30], egg: [36, 'meat'], shrimp: [40, 'meat'], chicken: [45, 'meat'] };
const get = async (q: string) => {
  const r = await fetch(`${URL_}/rest/v1/${q}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};
const clamp = (n: number) => Math.max(0, Math.min(100, n));

// deno-lint-ignore no-explicit-any
function pick(h: any, now: number) {
  const step = 0.1 * HOUR;
  const lv = (slot: string) => Math.max(1, Math.min(3, Number(h.owned?.[slot]) || 1)) - 1;
  const eatH = 0.14 * [1, 1.15, 1.3][lv('house')]; const drinkH = 0.24 * [1, 1.5, 2][lv('bottle')]; // 小屋、水瓶升級後掉得慢
  let t = Number(h.fullAt) || now; let full = Number(h.full ?? 100); let slow = Number(h.slowUntil) || 0;
  let water = clamp(Number(h.water ?? 100) - (t - (Number(h.waterAt) || t)) / (drinkH * HOUR));
  const bowl: string[] = h.placed?.bowl && Array.isArray(h.bowl) ? h.bowl.filter((k: string) => FOODS[k]) : [];
  const bowlAt = Number(h.bowlAt) || 0; const poopsAt = Number(h.poopsAt) || now;
  if (now - t > 60 * 24 * HOUR) { t = now; full = 0; water = 0; }
  const points: number[][] = []; let next = now;
  while (points.length <= 24) {
    if (t >= next) { points.push([Math.round(full), Math.round(water), Math.max(0, Math.min(5, Math.floor((t - poopsAt) / (100 * 60e3))))]); next += HOUR; }
    if (full <= 40 && bowl.length && t >= bowlAt) {
      do { const [f, kind] = FOODS[bowl.shift()!]; full = clamp(full + f); if (kind === 'meat') slow = t + 4 * HOUR; if (kind === 'veg') water = clamp(water + Math.round(f * 0.8)); } while (bowl.length && full < 70);
    }
    const d = Math.min(step, Math.max(1, next - t));
    full = clamp(full - (d * (t < slow ? 0.5 : 1)) / (eatH * HOUR)); water = clamp(water - d / (drinkH * HOUR)); t += d;
  }
  const slug = (v: unknown) => (/^[a-z0-9_]{1,16}$/i.test(String(v ?? '')) ? String(v) : null);
  return { name: String(h.name ?? '').slice(0, 12), fur: slug(h.fur), house: slug(h.placed?.house), at: now, points };
}

Deno.serve(async (req) => {
  const out = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' } });
  try {
    const id = new URL(req.url).searchParams.get('pet') ?? '';
    if (!/^[0-9a-f-]{36}$/.test(id)) return out({ error: 'not found' }, 404);
    const [row] = await get(`hamster_peek?id=eq.${id}&select=user_id`);
    if (!row) return out({ error: 'not found' }, 404);
    const [p] = await get(`profiles?user_id=eq.${row.user_id}&select=h:settings->hamster`);
    if (!p?.h || typeof p.h !== 'object') return out({ error: 'not found' }, 404);
    return out(pick(p.h, Date.now()));
  } catch { return out({ error: 'unavailable' }, 500); }
});
