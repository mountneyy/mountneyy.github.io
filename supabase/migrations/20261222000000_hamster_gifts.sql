-- 倉鼠補償／禮物：管理者用 SQL 放進去（只有道具名稱、瓜子數，不含記帳資料），app 領完自己刪掉
create table if not exists public.hamster_gifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gift jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.hamster_gifts enable row level security;
revoke all on public.hamster_gifts from anon, authenticated;
grant select, delete on public.hamster_gifts to authenticated;
create policy hamster_gifts_read on public.hamster_gifts for select to authenticated using (user_id = (select auth.uid()));
create policy hamster_gifts_take on public.hamster_gifts for delete to authenticated using (user_id = (select auth.uid()));
