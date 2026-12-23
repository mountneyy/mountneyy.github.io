-- 公開試用：
--   1. 註冊要有邀請碼（公開貼文帶來的人用「資料存在自己手機」的版本，不會進這個資料庫）
--   2. 匿名統計：一支手機一列，只有哪幾天打開、哪幾天有記帳、總共幾筆
--   3. 意見回饋、給沒登入的人看的最新匯率

-- ---------- 1. 邀請碼 ----------
create table if not exists private.signup (
  one boolean primary key default true check (one),
  code text not null check (length(code) >= 12),
  open boolean not null default true,
  max_users int not null default 30
);
alter table private.signup enable row level security;
revoke all on private.signup from public, anon, authenticated;
insert into private.signup (code) values (left(replace(gen_random_uuid()::text, '-', ''), 16)) on conflict do nothing;

create or replace function private.check_signup() returns trigger language plpgsql security definer set search_path = '' as $$
declare s private.signup;
begin
  select * into s from private.signup;
  if s.code is null or not s.open or coalesce(new.raw_user_meta_data->>'invite', '') <> s.code
     or (select count(*) from auth.users) >= s.max_users then
    raise exception 'signup_closed';
  end if;
  new.raw_user_meta_data := new.raw_user_meta_data - 'invite'; -- 邀請碼用完就好，不留在帳號裡
  return new;
end $$;
revoke all on function private.check_signup() from public, anon, authenticated;
drop trigger if exists mountney_check_signup on auth.users;
create trigger mountney_check_signup before insert on auth.users for each row execute function private.check_signup();

create or replace function public.signup_ok(p_code text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.signup s where s.open and s.code = p_code and (select count(*) from auth.users) < s.max_users);
$$;
revoke all on function public.signup_ok(text) from public;
grant execute on function public.signup_ok(text) to anon, authenticated;

create or replace function public.signup_code() returns text language sql stable security definer set search_path = '' as $$
  select s.code from private.signup s where private.is_admin();
$$;
revoke all on function public.signup_code() from public, anon;
grant execute on function public.signup_code() to authenticated;

create or replace function public.signup_code_renew() returns text language plpgsql security definer set search_path = '' as $$
declare c text;
begin
  if not private.is_admin() then raise exception '沒有權限' using errcode = 'insufficient_privilege'; end if;
  update private.signup set code = left(replace(gen_random_uuid()::text, '-', ''), 16) where one returning code into c;
  return c;
end $$;
revoke all on function public.signup_code_renew() from public, anon;
grant execute on function public.signup_code_renew() to authenticated;

-- ---------- 2. 匿名統計 ----------
create table if not exists private.trial (
  id uuid primary key,
  first_day date not null,
  last_day date not null,
  open_days bigint not null default 0,  -- 第 n 個位元＝開始後第 n 天有打開（最多 62 天）
  rec_days bigint not null default 0,   -- 同上，有記帳
  n int not null default 0,
  app boolean not null default false,   -- 有沒有放到主畫面
  os text not null default 'other',
  want boolean                          -- 想不想要正式 App
);
alter table private.trial enable row level security;
revoke all on private.trial from public, anon, authenticated;

create or replace function public.trial_ping(p_id uuid, p_rec boolean, p_n int, p_app boolean, p_os text, p_want boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Taipei')::date;
  t private.trial;
  b bigint; o bigint; r bigint;
begin
  if p_id is null then return; end if;
  select * into t from private.trial where id = p_id for update;
  if not found then
    if (select count(*) from private.trial) >= 5000 then return; end if; -- 一直亂塞也只會到這裡
    insert into private.trial (id, first_day, last_day, open_days, rec_days, n, app, os, want)
    values (p_id, today, today, 1, case when p_rec then 1 else 0 end, least(greatest(coalesce(p_n, 0), 0), 1000000), coalesce(p_app, false),
            case when p_os in ('ios', 'android') then p_os else 'other' end, p_want)
    on conflict do nothing;
    return;
  end if;
  b := case when today - t.first_day between 0 and 61 then 1::bigint << (today - t.first_day) else 0 end;
  o := t.open_days | b; r := case when p_rec then t.rec_days | b else t.rec_days end;
  if o = t.open_days and r = t.rec_days and t.last_day = today and p_want is not distinct from t.want then return; end if; -- 沒變就不寫
  update private.trial set last_day = today, open_days = o, rec_days = r, n = least(greatest(coalesce(p_n, 0), 0), 1000000),
    app = t.app or coalesce(p_app, false), want = p_want where id = p_id;
end $$;
revoke all on function public.trial_ping(uuid, boolean, int, boolean, text, boolean) from public;
grant execute on function public.trial_ping(uuid, boolean, int, boolean, text, boolean) to anon, authenticated;

-- 看結果用：每一週開始的人，後面幾週還在記的有幾個
create or replace view private.trial_weeks with (security_invoker = true) as
select date_trunc('week', first_day)::date as week, count(*) as people,
  count(*) filter (where rec_days > 0) as recorded,
  count(*) filter (where (rec_days >> 7) & 127 > 0) as week2,
  count(*) filter (where (rec_days >> 14) & 127 > 0) as week3,
  count(*) filter (where (rec_days >> 21) & 127 > 0) as week4,
  count(*) filter (where app) as on_home, count(*) filter (where want) as want_app
from private.trial group by 1 order by 1;
revoke all on private.trial_weeks from public, anon, authenticated;

-- ---------- 3. 意見回饋、匯率 ----------
create table if not exists private.feedback (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  body text not null check (length(body) between 2 and 2000),
  info text not null default '' check (length(info) <= 120)
);
alter table private.feedback enable row level security;
revoke all on private.feedback from public, anon, authenticated;

create or replace function public.send_feedback(p_text text, p_info text default '') returns void language plpgsql security definer set search_path = '' as $$
begin
  if length(btrim(coalesce(p_text, ''))) not between 2 and 2000 then raise exception '內容太短或太長'; end if;
  if (select count(*) from private.feedback where at > now() - interval '1 day') >= 200 or (select count(*) from private.feedback) >= 5000 then
    raise exception '今天收到太多意見了，請明天再傳';
  end if;
  insert into private.feedback (body, info) values (btrim(p_text), left(coalesce(p_info, ''), 120));
end $$;
revoke all on function public.send_feedback(text, text) from public;
grant execute on function public.send_feedback(text, text) to anon, authenticated;

create or replace function public.fx_latest() returns table (currency char(3), rate_date date, rate numeric) language sql stable security definer set search_path = '' as $$
  select distinct on (f.currency) f.currency, f.rate_date, f.rate from public.fx_rates f
  where f.rate_date > current_date - 30 order by f.currency, f.rate_date desc;
$$;
revoke all on function public.fx_latest() from public;
grant execute on function public.fx_latest() to anon, authenticated;
