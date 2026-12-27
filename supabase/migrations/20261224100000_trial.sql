-- 公開試用：
--   1. 註冊要有邀請碼（公開貼文帶來的人用「資料存在自己手機」的版本，不會進這個資料庫）
--   2. 意見回饋、給沒登入的人看的最新匯率
-- 匿名統計另外放在 20261229000000_trial_stats.sql，正式環境還沒套用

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

-- ---------- 2. 意見回饋、匯率 ----------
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
