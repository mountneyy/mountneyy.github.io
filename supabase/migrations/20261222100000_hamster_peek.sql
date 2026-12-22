-- 桌面小工具看倉鼠狀態用的隨機代號。只有 Edge Function（service role）讀得到；刪掉那一列就停用。
create table if not exists public.hamster_peek (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.hamster_peek enable row level security;
revoke all on public.hamster_peek from anon, authenticated;
