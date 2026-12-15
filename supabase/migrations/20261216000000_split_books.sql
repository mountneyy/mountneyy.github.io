-- 共用分帳本（像 Lightsplit）：拿到邀請連結的人都能看、能記，不用註冊也可以。
--   - 連結裡的邀請碼只在手機上：資料庫存的是 lookup＝SHA-256(邀請碼) 的雜湊，內容用邀請碼導出的鑰匙加密。
--     所以打開資料庫看不到帳本裡寫什麼，也沒辦法從 lookup 反推連結。
--   - 每個人、每筆花費各是一列（kind = person / item），改一筆只動那一列，兩個人同時記不會互蓋。
--   - 不開放直接讀寫資料表，全部走下面的函式；訪客（anon）也能用，但一定要知道 lookup。
--   - 建新帳本要登入（避免任何人無限建）。

create table if not exists public.split_books (
  lookup     text primary key check (lookup ~ '^[0-9a-f]{64}$'),
  enc        text not null check (length(enc) <= 4000),
  created_by uuid references auth.users on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.split_rows (
  lookup     text not null references public.split_books on delete cascade,
  id         uuid not null,
  kind       text not null check (kind in ('person', 'item')),
  enc        text not null check (length(enc) <= 8000),
  deleted    boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (lookup, id)
);
create index if not exists split_rows_updated on public.split_rows (lookup, updated_at);
alter table public.split_books enable row level security;
alter table public.split_rows enable row level security;
revoke all on public.split_books, public.split_rows from anon, authenticated;

-- 讀整本（p_since 有值就只拿之後改過的列）
create or replace function public.split_get(p_lookup text, p_since timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare b public.split_books;
begin
  select * into b from public.split_books where lookup = p_lookup;
  if not found then return null; end if;
  return jsonb_build_object(
    'enc', b.enc, 'updated_at', b.updated_at, 'now', now(),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', r.kind, 'enc', r.enc, 'deleted', r.deleted, 'updated_at', r.updated_at) order by r.updated_at)
                      from public.split_rows r where r.lookup = p_lookup and (p_since is null or r.updated_at > p_since)), '[]'::jsonb));
end $$;

-- 新增帳本（要登入，一個人最多 100 本）
create or replace function public.split_create(p_lookup text, p_enc text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception '要登入才能建立分帳本'; end if;
  if (select count(*) from public.split_books where created_by = auth.uid()) >= 100 then raise exception '分帳本太多了'; end if;
  insert into public.split_books (lookup, enc, created_by) values (p_lookup, p_enc, auth.uid());
end $$;

-- 改帳本名稱、幣別
create or replace function public.split_rename(p_lookup text, p_enc text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.split_books set enc = p_enc, updated_at = now() where lookup = p_lookup;
  if not found then raise exception '找不到這個分帳本'; end if;
end $$;

-- 新增或修改一列（人或花費）；刪除＝deleted true（其他人手機上才知道要拿掉）
create or replace function public.split_put(p_lookup text, p_id uuid, p_kind text, p_enc text, p_deleted boolean default false)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare t timestamptz := clock_timestamp();
begin
  if not exists (select 1 from public.split_books where lookup = p_lookup) then raise exception '找不到這個分帳本'; end if;
  if not exists (select 1 from public.split_rows where lookup = p_lookup and id = p_id)
     and (select count(*) from public.split_rows where lookup = p_lookup) >= 5000 then
    raise exception '這本分帳本的資料太多了';
  end if;
  insert into public.split_rows (lookup, id, kind, enc, deleted, updated_at) values (p_lookup, p_id, p_kind, p_enc, coalesce(p_deleted, false), t)
  on conflict (lookup, id) do update set enc = excluded.enc, deleted = excluded.deleted, updated_at = t
    where public.split_rows.kind = excluded.kind;
  if not found then raise exception '資料類型不對'; end if;
  update public.split_books set updated_at = t where lookup = p_lookup;
  return t;
end $$;

-- 匯率（訪客沒登入讀不到 fx_rates）：1 單位外幣 = ? 台幣，取那天或之前最近的一筆
create or replace function public.split_rate(p_currency text, p_date date default current_date)
returns numeric language sql stable security definer set search_path = '' as $$
  select rate from public.fx_rates where currency = upper(p_currency) and rate_date <= coalesce(p_date, current_date)
  order by rate_date desc limit 1;
$$;

revoke all on function public.split_get(text, timestamptz), public.split_create(text, text), public.split_rename(text, text),
  public.split_put(text, uuid, text, text, boolean), public.split_rate(text, date) from public;
grant execute on function public.split_get(text, timestamptz), public.split_rename(text, text),
  public.split_put(text, uuid, text, text, boolean), public.split_rate(text, date) to anon, authenticated;
grant execute on function public.split_create(text, text) to authenticated;
