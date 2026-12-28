-- Mountney Cloud：不註冊的人的雲端同步（另一個 Supabase 專案，跟受邀帳號的資料庫完全分開）
--
-- 一份帳本就是一包密文。手機有一把 32 bytes 的鑰匙 S（放在 Passkey 裡，跟著 iCloud／Google 走），由它算出三樣東西：
--   id（找哪一份）、auth（證明是本人，這裡只存雜湊）、加密用的鑰匙（從來不傳上來）
-- 所以這裡的資料，沒有 S 誰都解不開。
-- 例外：有連結 Email 的人，S 會用 Vault 裡的總鑰匙加密後放在 private.mail_keys，忘記或換手機時才拿得回來（隱私權政策有寫）。
--
-- 資料表都在 private（API 看不到），只能透過下面的函式。沒有使用帳號系統（auth.users 一律擋掉）。

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
create extension if not exists pgcrypto with schema extensions;

create table private.vaults (
  id         text primary key check (id ~ '^[0-9a-f]{32}$'),
  auth       bytea not null,
  rev        int not null default 1,
  data       bytea not null check (octet_length(data) between 1 and 3000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  day_n      int not null default 1       -- 今天存了幾次
);
alter table private.vaults alter column data set storage external; -- 已經壓縮加密過，不用再壓
-- 每天留一份前一天的，最多 3 份：誤刪、同步出錯時可以退回去
create table private.vault_days (
  vault text not null references private.vaults on delete cascade,
  day   date not null,
  data  bytea not null,
  primary key (vault, day)
);
alter table private.vault_days alter column data set storage external;
create table private.mail_keys (
  mail       bytea primary key,           -- Email 的雜湊，不存 Email 本身
  vault      text not null unique references private.vaults on delete cascade,
  key        bytea not null,              -- S，用總鑰匙加密
  created_at timestamptz not null default now()
);
create table private.mail_codes (
  mail  bytea primary key,
  code  bytea not null,
  at    timestamptz not null default now(),
  tries int not null default 0
);
-- 次數限制用的計數（IP 只存雜湊，三天後刪）
create table private.hits (k bytea not null, day date not null default current_date, n int not null default 0, primary key (k, day));
create table private.limits (
  one        boolean primary key default true check (one),
  open       boolean not null default true,     -- 關掉就不收新的，已經有的照常用
  max_vaults int not null default 3000,
  max_bytes  bigint not null default 400000000, -- 免費方案 500 MB，留一點空間
  per_ip_day int not null default 40            -- 學校、公司很多人共用同一個 IP，不能太小
);
insert into private.limits default values;
alter table private.vaults enable row level security; alter table private.vault_days enable row level security; alter table private.mail_keys enable row level security;
alter table private.mail_codes enable row level security; alter table private.hits enable row level security; alter table private.limits enable row level security;
revoke all on all tables in schema private from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'mountney_mail_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'mountney_mail_key', 'Email 找回用的總鑰匙');
  end if;
end $$;

create or replace function private.secret() returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'mountney_mail_key';
$$;
create or replace function private.mac(p_kind text, p_text text) returns bytea language sql stable security definer set search_path = '' as $$
  select extensions.hmac(convert_to(p_kind || ':' || p_text, 'UTF8'), convert_to(private.secret(), 'UTF8'), 'sha256');
$$;
create or replace function private.tw_day(t timestamptz) returns date language sql immutable set search_path = '' as $$ select (t at time zone 'Asia/Taipei')::date $$;
create or replace function private.b64(d bytea) returns text language sql immutable set search_path = '' as $$ select translate(encode(d, 'base64'), E'\n', '') $$;
/** 加一次；超過上限回 false */
create or replace function private.hit(p_kind text, p_text text, p_max int) returns boolean language plpgsql security definer set search_path = '' as $$
declare c int;
begin
  insert into private.hits (k, n) values (private.mac(p_kind, p_text), 1) on conflict (k, day) do update set n = private.hits.n + 1 returning n into c;
  return c <= p_max;
end $$;
create or replace function private.client_ip() returns text language sql stable set search_path = '' as $$
  select coalesce(h->>'cf-connecting-ip', split_part(h->>'x-forwarded-for', ',', 1), '?') from (select nullif(current_setting('request.headers', true), '')::json h) x;
$$;
/** 對得上就回那一列；沒有這份、或 auth 不對，一樣回空的 */
create or replace function private.own(p_id text, p_auth text) returns private.vaults language sql stable security definer set search_path = '' as $$
  select v from private.vaults v where v.id = p_id and p_auth ~ '^[0-9a-f]{64}$' and v.auth = extensions.digest(decode(p_auth, 'hex'), 'sha256');
$$;

/** 存。p_rev 是手機上次同步到的版本；別台先存過了就回 conflict，手機合併完再存一次。p_rev = 0 是第一次 */
create or replace function public.vault_put(p_id text, p_auth text, p_rev int, p_data text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v private.vaults; d bytea; l private.limits; today date := private.tw_day(now()); was date;
begin
  if coalesce(p_id, '') !~ '^[0-9a-f]{32}$' or coalesce(p_auth, '') !~ '^[0-9a-f]{64}$' or p_rev is null or p_rev < 0 or p_data is null then raise exception '格式不正確'; end if;
  if length(p_data) > 4000100 then raise exception '帳本過大，無法同步'; end if;
  begin d := decode(p_data, 'base64'); exception when others then raise exception '格式不正確'; end;
  if octet_length(d) not between 1 and 3000000 then raise exception '帳本過大，無法同步'; end if;
  select * into v from private.vaults where id = p_id for update;
  if not found then
    if p_rev <> 0 then return '{"gone":true}'; end if;
    select * into l from private.limits;
    if not private.hit('new', private.client_ip(), l.per_ip_day) then raise exception '嘗試次數過多，請明天再試'; end if;
    if not l.open or (select count(*) from private.vaults) >= l.max_vaults or pg_database_size(current_database()) > l.max_bytes then raise exception '雲端同步名額已滿，請稍後再試'; end if;
    insert into private.vaults (id, auth, data) values (p_id, extensions.digest(decode(p_auth, 'hex'), 'sha256'), d) on conflict do nothing;
    if not found then return '{"conflict":true}'; end if;
    return '{"rev":1}';
  end if;
  if v.auth <> extensions.digest(decode(p_auth, 'hex'), 'sha256') then raise exception '沒有權限' using errcode = 'insufficient_privilege'; end if;
  if v.rev <> p_rev then return jsonb_build_object('conflict', true, 'rev', v.rev); end if;
  was := private.tw_day(v.updated_at);
  if was = today and v.day_n >= 3000 then raise exception '今天同步次數過多，請明天再試'; end if;
  if was < today then
    insert into private.vault_days (vault, day, data) values (p_id, was, v.data) on conflict do nothing;
    delete from private.vault_days where vault = p_id and day not in (select x.day from private.vault_days x where x.vault = p_id order by x.day desc limit 3);
  end if;
  update private.vaults set data = d, rev = rev + 1, updated_at = now(), day_n = case when was = today then day_n + 1 else 1 end where id = p_id;
  return jsonb_build_object('rev', v.rev + 1);
end $$;

/** 拿。版本跟手機的一樣就不傳內容（省流量） */
create or replace function public.vault_get(p_id text, p_auth text, p_rev int default 0) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v private.vaults;
begin
  v := private.own(p_id, p_auth);
  if v.id is null then return '{"gone":true}'; end if;
  if v.rev = p_rev then return jsonb_build_object('rev', v.rev); end if;
  return jsonb_build_object('rev', v.rev, 'data', private.b64(v.data));
end $$;

/** 帳號頁要看的：有沒有連結 Email、有哪幾天可以還原 */
create or replace function public.vault_info(p_id text, p_auth text) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v private.vaults;
begin
  v := private.own(p_id, p_auth);
  if v.id is null then return '{"gone":true}'; end if;
  return jsonb_build_object('at', v.updated_at, 'mail', exists (select 1 from private.mail_keys m where m.vault = v.id),
    'days', coalesce((select jsonb_agg(x.day order by x.day desc) from private.vault_days x where x.vault = v.id), '[]'));
end $$;
create or replace function public.vault_day(p_id text, p_auth text, p_day date) returns text language plpgsql stable security definer set search_path = '' as $$
declare v private.vaults;
begin
  v := private.own(p_id, p_auth);
  if v.id is null then return null; end if;
  return (select private.b64(x.data) from private.vault_days x where x.vault = v.id and x.day = p_day);
end $$;

/** 刪掉雲端的全部（之前的版本、Email 連結一起刪） */
create or replace function public.vault_delete(p_id text, p_auth text) returns void language plpgsql security definer set search_path = '' as $$
declare v private.vaults;
begin
  v := private.own(p_id, p_auth);
  if v.id is not null then delete from private.vaults where id = v.id; end if;
end $$;

-- ---------- Email（備用的登入方式） ----------
create or replace function private.norm_mail(p text) returns text language sql immutable set search_path = '' as $$
  select case when length(btrim(coalesce(p, ''))) <= 200 and btrim(coalesce(p, '')) ~ '^[^@\s<>,;:"]+@[^@\s<>,;:"]+\.[^@\s<>,;:"]+$' then lower(btrim(p)) end;
$$;
/** 產生 6 位數驗證碼，10 分鐘有效。只有寄信的 Edge Function 能叫 */
create or replace function public.mail_new(p_mail text, p_ip text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare m text := private.norm_mail(p_mail); k bytea; c text;
begin
  if m is null then return '{"error":"Email 格式不正確"}'; end if;
  k := private.mac('mail', m);
  if exists (select 1 from private.mail_codes where mail = k and at > now() - interval '50 seconds') then return '{"error":"驗證碼已寄出，請稍候再重新寄送"}'; end if;
  if not private.hit('mail-to', m, 8) or not private.hit('mail-ip', coalesce(p_ip, '?'), 60) or not private.hit('mail-all', '', 400) then return '{"error":"寄送次數過多，請明天再試"}'; end if;
  c := lpad((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint % 1000000)::text, 6, '0');
  insert into private.mail_codes (mail, code) values (k, private.mac('code', m || ':' || c)) on conflict (mail) do update set code = excluded.code, at = now(), tries = 0;
  return jsonb_build_object('code', c, 'to', m);
end $$;
/** 對驗證碼。錯 5 次就作廢 */
create or replace function private.mail_check(p_mail text, p_code text) returns bytea language plpgsql security definer set search_path = '' as $$
declare m text := private.norm_mail(p_mail); k bytea := private.mac('mail', m); r private.mail_codes;
begin
  if m is null then return null; end if;
  select * into r from private.mail_codes where mail = k for update;
  if not found or r.at < now() - interval '10 minutes' or r.tries >= 5 then return null; end if;
  if r.code <> private.mac('code', m || ':' || regexp_replace(coalesce(p_code, ''), '\D', '', 'g')) then
    update private.mail_codes set tries = tries + 1 where mail = k;
    return null;
  end if;
  return k;
end $$;
/** 把 Email 連到這份帳本。這個 Email 已經連了別份就回 taken（驗證碼還能拿去登入那一份） */
create or replace function public.mail_link(p_mail text, p_code text, p_id text, p_auth text, p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare v private.vaults; k bytea;
begin
  v := private.own(p_id, p_auth);
  if v.id is null then return '{"gone":true}'; end if;
  if coalesce(p_key, '') !~ '^[0-9a-f]{64}$' then raise exception '格式不正確'; end if;
  k := private.mail_check(p_mail, p_code);
  if k is null then return '{"wrong":true}'; end if;
  if exists (select 1 from private.mail_keys where mail = k and vault <> v.id) then return '{"taken":true}'; end if;
  delete from private.mail_keys where vault = v.id;
  insert into private.mail_keys (mail, vault, key) values (k, v.id, extensions.pgp_sym_encrypt_bytea(decode(p_key, 'hex'), private.secret(), 'cipher-algo=aes256'));
  delete from private.mail_codes where mail = k;
  return '{"ok":true}';
end $$;
/** 用 Email 登入：驗證碼對了就把鑰匙還給他 */
create or replace function public.mail_open(p_mail text, p_code text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare k bytea; r private.mail_keys;
begin
  k := private.mail_check(p_mail, p_code);
  if k is null then return '{"wrong":true}'; end if;
  select * into r from private.mail_keys where mail = k;
  if not found then return '{"none":true}'; end if;
  delete from private.mail_codes where mail = k;
  return jsonb_build_object('key', encode(extensions.pgp_sym_decrypt_bytea(r.key, private.secret()), 'hex'));
end $$;
create or replace function public.mail_unlink(p_id text, p_auth text) returns void language plpgsql security definer set search_path = '' as $$
declare v private.vaults;
begin
  v := private.own(p_id, p_auth);
  if v.id is not null then delete from private.mail_keys where vault = v.id; end if;
end $$;

/** GitHub Actions 每天叫一次：免費專案太久沒人用會被暫停 */
create or replace function public.ping() returns int language sql stable security definer set search_path = '' as $$ select count(*)::int from private.limits $$;

revoke all on all functions in schema private from public, anon, authenticated;
revoke all on function public.vault_put(text, text, int, text), public.vault_get(text, text, int), public.vault_info(text, text), public.vault_day(text, text, date), public.vault_delete(text, text),
  public.mail_new(text, text), public.mail_link(text, text, text, text, text), public.mail_open(text, text), public.mail_unlink(text, text), public.ping() from public, anon, authenticated;
grant execute on function public.vault_put(text, text, int, text), public.vault_get(text, text, int), public.vault_info(text, text), public.vault_day(text, text, date), public.vault_delete(text, text),
  public.mail_link(text, text, text, text, text), public.mail_open(text, text), public.mail_unlink(text, text), public.ping() to anon;
grant execute on function public.mail_new(text, text) to service_role;

-- 這個專案不用帳號系統：擋掉直接呼叫註冊 API 的人
create or replace function private.no_users() returns trigger language plpgsql set search_path = '' as $$ begin raise exception 'signup_closed'; end $$;
create or replace trigger mountney_no_users before insert on auth.users for each row execute function private.no_users();

-- 每天清掉過期的驗證碼、三天前的次數紀錄
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('cleanup', '17 19 * * *', $c$ delete from private.mail_codes where at < now() - interval '1 day'; delete from private.hits where day < current_date - 3; $c$);
  end if;
end $$;
