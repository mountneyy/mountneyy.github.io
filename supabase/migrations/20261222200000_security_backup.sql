-- 2026-12-22 備份與資安：
--   1. 異地備份一律加密：密碼由資料庫自己產生（API 讀不到），只有管理者能在 app 裡看一次抄起來
--   2. 刪除帳號時，資料庫快照裡的資料也清掉（排隊，由排程處理）
--   3. 還原前的快照只存自己的，一天最多 5 次
--   4. 收掉多給的資料表權限

-- ---------- 4. 權限 ----------
revoke all on public.e2ee_users, public.e2ee_exempt, public.tracked_symbols from anon, authenticated;
grant select on public.e2ee_users, public.e2ee_exempt to authenticated;
do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' loop
    execute format('revoke truncate, trigger, references on public.%I from anon, authenticated', t);
  end loop;
end $$;
-- 以後新建的資料表、函式預設不開放，要用的自己 grant
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
alter default privileges revoke execute on functions from public;
revoke all on function public.e2ee_guard() from public, anon, authenticated;
revoke all on function public.split_create(text, text) from anon;

-- 是不是管理者（不加密名單＝開發者本人）
create or replace function private.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.e2ee_exempt e where e.user_id = auth.uid());
$$;
revoke all on function private.is_admin() from public, anon, authenticated;

-- ---------- 1. 備份密碼 ----------
create table if not exists private.backup_secret (
  id int primary key check (id = 1),
  passphrase text not null check (length(passphrase) >= 24),
  created_at timestamptz not null default now(),
  saved_at timestamptz            -- 管理者確認抄好了；有值之後才會清掉 GitHub 上沒加密的舊檔
);
insert into private.backup_secret (id, passphrase)
  select 1, rtrim(regexp_replace(upper(encode(extensions.gen_random_bytes(16), 'hex')), '(.{4})', '\1-', 'g'), '-')
  on conflict (id) do nothing;

create or replace function public.backup_secret() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('pass', passphrase, 'saved', saved_at is not null) from private.backup_secret where id = 1;
$$;
revoke all on function public.backup_secret() from public, anon, authenticated;
grant execute on function public.backup_secret() to service_role;

create or replace function public.my_backup_secret() returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_admin() then return null; end if;
  return (select jsonb_build_object('pass', passphrase, 'saved', saved_at is not null) from private.backup_secret where id = 1);
end $$;
revoke all on function public.my_backup_secret() from public, anon;
grant execute on function public.my_backup_secret() to authenticated;

-- 要輸入最後一組才算抄好
create or replace function public.my_backup_secret_saved(p_tail text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception '沒有權限' using errcode = 'insufficient_privilege'; end if;
  update private.backup_secret set saved_at = coalesce(saved_at, now()) where id = 1 and right(passphrase, 4) = upper(btrim(p_tail));
  if not found then raise exception '最後一組不對，請看著你抄的那份再輸入一次'; end if;
end $$;
revoke all on function public.my_backup_secret_saved(text) from public, anon;
grant execute on function public.my_backup_secret_saved(text) to authenticated;

-- ---------- 3. 快照：可以只存一個人；整份的另外帶共用分帳本 ----------
alter table backup.snapshots add column if not exists user_id uuid;   -- null＝整份
create or replace function backup.tables() returns text[] language sql immutable set search_path = '' as $$
  select array['e2ee_users', 'profiles', 'accounts', 'categories', 'recurring_rules', 'pending_items', 'transactions',
               'stock_trades', 'dividends', 'templates', 'subscriptions', 'manual_prices', 'inbox_tokens'];
$$;

drop function if exists backup.take_snapshot(text);
create or replace function backup.take_snapshot(p_reason text default 'daily', p_uid uuid default null)
returns bigint language plpgsql set search_path = '' as $$
declare t text; rows jsonb; tbls jsonb := '{}'; counts jsonb := '{}'; d jsonb; new_id bigint;
begin
  foreach t in array backup.tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x where $1 is null or x.user_id = $1', t) into rows using p_uid;
    tbls := tbls || jsonb_build_object(t, rows);
    counts := counts || jsonb_build_object(t, jsonb_array_length(rows));
  end loop;
  d := jsonb_build_object('version', 1, 'taken_at', now(), 'tables', tbls);
  if p_uid is null then
    -- users：整個專案不見時，要用原本的 id 和 Email 重建帳號，加密的資料才解得開
    d := d || jsonb_build_object('users', (select coalesce(jsonb_agg(jsonb_build_object('user_id', u.id, 'email', u.email)), '[]'::jsonb) from auth.users u),
      'shared', jsonb_build_object(
      'split_books', (select coalesce(jsonb_agg(to_jsonb(b) - 'created_by'), '[]'::jsonb) from public.split_books b),
      'split_rows', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.split_rows r)));
  end if;
  insert into backup.snapshots (reason, counts, checksum, data, user_id) values (p_reason, counts, md5(d::text), d, p_uid)
    returning id into new_id;
  if p_uid is null then insert into backup.log (kind, ok, detail) values ('snapshot', true, p_reason || ' #' || new_id); end if;

  -- 每天的留 30 天，每月第一份留 1 年，還原前的留 14 天
  delete from backup.snapshots s
  where (s.reason in ('daily', 'manual') and s.taken_at < now() - interval '30 days'
         and not (s.id in (select min(id) from backup.snapshots where reason in ('daily', 'manual') group by date_trunc('month', taken_at))
                  and s.taken_at > now() - interval '1 year'))
     or (s.reason = 'before_restore' and s.taken_at < now() - interval '14 days');
  delete from backup.log where at < now() - interval '1 year';
  return new_id;
end $$;

create or replace function backup.restore(p_data jsonb, p_from_user uuid, p_to_user uuid, p_force boolean default false)
returns jsonb language plpgsql set search_path = '' as $$
declare
  t text; cols text; rows jsonb; n bigint; counts jsonb := '{}';
  tbls text[] := backup.tables();
begin
  if p_data->'tables' is null then raise exception '不是備份資料（找不到 tables）'; end if;
  if not exists (select 1 from auth.users where id = p_to_user) then raise exception '找不到要還原到的帳號 %', p_to_user; end if;
  if not exists (select 1 from jsonb_array_elements(p_data->'tables'->'accounts') e where e->>'user_id' = p_from_user::text) then
    raise exception '備份裡沒有使用者 % 的資料', p_from_user;
  end if;
  if exists (select 1 from public.transactions where user_id = p_to_user) and not p_force then
    raise exception '這個帳號已經有交易，要覆蓋請加 p_force => true';
  end if;
  if exists (select 1 from public.accounts where user_id = p_to_user) or exists (select 1 from public.profiles where user_id = p_to_user) then
    perform backup.take_snapshot('before_restore', p_to_user);
  end if;

  foreach t in array tbls loop execute format('alter table public.%I disable trigger user', t); end loop;

  for i in reverse array_length(tbls, 1)..1 loop
    -- 加密狀態、記帳碼不動：備份檔裡沒有這張表就保留現在的
    continue when tbls[i] in ('e2ee_users', 'inbox_tokens') and p_data->'tables'->tbls[i] is null;
    continue when tbls[i] = 'e2ee_users' and exists (select 1 from public.e2ee_users where user_id = p_to_user);
    execute format('delete from public.%I where user_id = $1', tbls[i]) using p_to_user;
  end loop;

  foreach t in array tbls loop
    continue when t = 'e2ee_users' and exists (select 1 from public.e2ee_users where user_id = p_to_user);
    select coalesce(jsonb_agg(e || jsonb_build_object('user_id', p_to_user)), '[]')
      into rows from jsonb_array_elements(coalesce(p_data->'tables'->t, '[]'::jsonb)) e where e->>'user_id' = p_from_user::text;
    select string_agg(quote_ident(a.attname), ', ' order by a.attnum) into cols
      from pg_attribute a
      where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped
        and exists (select 1 from jsonb_array_elements(rows) e where e ? a.attname);
    if jsonb_array_length(rows) > 0 then
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, cols)
        using rows;
    end if;
    get diagnostics n = row_count;
    counts := counts || jsonb_build_object(t, case when jsonb_array_length(rows) > 0 then n else 0 end);
  end loop;

  foreach t in array tbls loop execute format('alter table public.%I enable trigger user', t); end loop;
  insert into backup.log (kind, ok, detail) values ('restore', true, counts::text);
  return counts;
end $$;

create or replace function public.restore_my_backup(p_data jsonb, p_from_user uuid default null)
returns jsonb language plpgsql security definer set search_path = '' set statement_timeout = '120s' as $$
declare uid uuid := auth.uid(); src uuid := p_from_user;
begin
  if uid is null then raise exception '請先登入'; end if;
  if p_data->'tables'->'transactions' is null then raise exception '這不是 Mountney 的備份檔'; end if;
  if (select count(*) from backup.snapshots s where s.user_id = uid and s.reason = 'before_restore' and s.taken_at > now() - interval '1 day') >= 5 then
    raise exception '今天還原太多次了，明天再試';
  end if;
  if src is null then
    if exists (select 1 from jsonb_array_elements(p_data->'tables'->'accounts') e where e->>'user_id' = uid::text) then
      src := uid;
    else
      select (e->>'user_id')::uuid into src from jsonb_array_elements(p_data->'tables'->'transactions') e
        group by 1 order by count(*) desc limit 1;
    end if;
  end if;
  if src is null then raise exception '備份檔裡沒有任何交易'; end if;
  -- 加密帳號：原文不能進資料庫，要先在手機上加密
  if public.e2ee_mode(uid) = 'encrypted' and exists (
    select 1 from unnest(array['accounts', 'categories', 'transactions', 'templates', 'recurring_rules', 'subscriptions', 'stock_trades', 'dividends', 'manual_prices']) t,
      lateral jsonb_array_elements(coalesce(p_data->'tables'->t, '[]'::jsonb)) e
     where e->>'user_id' = src::text and e->>'enc' is null) then
    raise exception '請先更新 app 再還原';
  end if;
  return backup.restore(p_data - 'shared' - 'users', src, uid, true);
end $$;
revoke all on function public.restore_my_backup(jsonb, uuid) from public, anon;
grant execute on function public.restore_my_backup(jsonb, uuid) to authenticated;

create or replace function public.backup_latest()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', s.id, 'taken_at', s.taken_at, 'checksum', s.checksum, 'counts', s.counts,
    'data', s.data || jsonb_build_object('e2ee_master', (select encode(m.secret, 'base64') from private.e2ee_master m where m.id = 1)))
  from backup.snapshots s where s.user_id is null and s.reason in ('daily', 'manual') order by s.id desc limit 1;
$$;
revoke all on function public.backup_latest() from public, anon, authenticated;
grant execute on function public.backup_latest() to service_role;

-- 一般使用者只看得到時間；路徑和錯誤原因只給管理者
create or replace function public.backup_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'admin', private.is_admin(),
    'snapshot_at', (select max(at) from backup.log where kind = 'snapshot' and ok),
    'offsite_at',  (select max(at) from backup.log where kind = 'offsite' and ok))
  || case when private.is_admin() then jsonb_build_object(
    'secret_saved', (select saved_at is not null from private.backup_secret where id = 1),
    'offsite_last', (select jsonb_build_object('at', at, 'ok', ok, 'detail', left(detail, 200))
                       from backup.log where kind = 'offsite' order by at desc limit 1)) else '{}'::jsonb end;
$$;
revoke all on function public.backup_status() from public, anon;
grant execute on function public.backup_status() to authenticated;

-- ---------- 2. 從快照裡清掉一個人 ----------
create table if not exists private.forget_queue (
  user_id uuid primary key, at timestamptz not null default now()
);
create or replace function backup.forget(p_uid uuid) returns int
language plpgsql set search_path = '' as $$
declare s record; t text; d jsonb; c jsonb; rows jsonb; n int := 0;
begin
  delete from backup.snapshots where user_id = p_uid;
  for s in select id, data from backup.snapshots x where x.user_id is null
            and exists (select 1 from jsonb_array_elements(x.data->'tables'->'profiles') e where e->>'user_id' = p_uid::text) loop
    d := s.data; c := '{}';
    for t in select jsonb_object_keys(s.data->'tables') loop
      select coalesce(jsonb_agg(e), '[]'::jsonb) into rows from jsonb_array_elements(s.data->'tables'->t) e where e->>'user_id' is distinct from p_uid::text;
      d := jsonb_set(d, array['tables', t], rows);
      c := c || jsonb_build_object(t, jsonb_array_length(rows));
    end loop;
    if d ? 'users' then
      select coalesce(jsonb_agg(e), '[]'::jsonb) into rows from jsonb_array_elements(d->'users') e where e->>'user_id' is distinct from p_uid::text;
      d := jsonb_set(d, '{users}', rows);
    end if;
    update backup.snapshots set data = d, counts = c, checksum = md5(d::text) where id = s.id;
    n := n + 1;
  end loop;
  return n;
end $$;

-- 排程：把刪掉帳號的人從快照裡清掉
create or replace function backup.run_forget() returns int language plpgsql set search_path = '' as $$
declare q record; n int := 0;
begin
  for q in select * from private.forget_queue for update skip locked loop
    perform backup.forget(q.user_id);
    delete from private.forget_queue f where f.user_id = q.user_id;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on all functions in schema backup from public, anon, authenticated;
revoke all on all tables in schema private from public, anon, authenticated;

create or replace function public.delete_my_account() returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception '請先登入' using errcode = 'insufficient_privilege'; end if;
  insert into private.forget_queue (user_id) values (uid) on conflict do nothing;
  delete from auth.users where id = uid;
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('backup-forget') where exists (select 1 from cron.job where jobname = 'backup-forget');
    perform cron.schedule('backup-forget', '*/15 * * * *', 'select backup.run_forget()');
  end if;
end $$;
