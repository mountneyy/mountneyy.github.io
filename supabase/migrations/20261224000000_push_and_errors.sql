-- 手機通知＋錯誤回報
-- 通知：一天最多一則（台灣時間晚上 8:35），內容合在一起。
--   - 帳單的名稱、金額不會上傳：手機只給「哪幾天要提醒」，名稱由手機自己的通知程式補上。
--   - 旅行分帳：只數「上次打開 app 之後新增了幾筆」，內容本來就是加密的。
-- 錯誤回報：只有頁面、錯誤類型、程式位置，不記是誰、不含帳務內容。

-- ---------- 推播 ----------
create table if not exists private.push_keys (one boolean primary key default true check (one), pub text not null, priv text not null, created_at timestamptz not null default now());
create table if not exists public.push_subs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users on delete cascade,
  -- 只收瀏覽器廠商的推播網址，伺服器才不會被騙去連別的地方
  endpoint   text not null unique check (length(endpoint) <= 1000 and endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|[a-z0-9.-]+\.push\.apple\.com)/'),
  p256dh     text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth       text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  created_at timestamptz not null default now()
);
create index if not exists push_subs_user on public.push_subs (user_id);
create table if not exists public.push_prefs (
  user_id    uuid primary key references auth.users on delete cascade,
  bills      boolean not null default true,
  trips      boolean not null default true,
  daily      boolean not null default true,
  bill_days  date[] not null default '{}' check (cardinality(bill_days) <= 200),
  books      text[] not null default '{}' check (cardinality(books) <= 50),
  seen_at    timestamptz not null default now(),
  last_sent  date,
  tested_at  timestamptz
);
alter table public.push_subs enable row level security;
alter table public.push_prefs enable row level security;
revoke all on public.push_subs, public.push_prefs from anon, authenticated;
revoke all on private.push_keys from public, anon, authenticated;

-- 分帳本：什麼時候新增的（改舊的不算新的一筆）
alter table public.split_rows add column if not exists created_at timestamptz default now();
update public.split_rows set created_at = updated_at;

-- 自己在分帳本記的不用通知自己（跟原本一樣，只多最後一段）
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
  if auth.uid() is not null then update public.push_prefs set seen_at = t where user_id = auth.uid(); end if;
  return t;
end $$;

-- 這個帳號的通知設定；key 是公開的那把（瀏覽器訂閱要用）
create or replace function public.push_get() returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('key', (select pub from private.push_keys),
    'bills', coalesce(p.bills, true), 'trips', coalesce(p.trips, true), 'daily', coalesce(p.daily, true))
  from (select 1) x left join public.push_prefs p on p.user_id = auth.uid();
$$;

-- 這台裝置要收通知。同一台換人登入就改成新的人
create or replace function public.push_on(p_endpoint text, p_p256dh text, p_auth text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception '要先登入'; end if;
  insert into public.push_prefs (user_id) values (auth.uid()) on conflict do nothing;
  insert into public.push_subs (user_id, endpoint, p256dh, auth) values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
  -- 一個人最多 10 台，舊的先拿掉
  delete from public.push_subs where user_id = auth.uid() and id not in (select id from public.push_subs where user_id = auth.uid() order by (endpoint = p_endpoint) desc, created_at desc limit 10);
end $$;

create or replace function public.push_off(p_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_subs where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- 打開 app 或資料有變時更新：要提醒的日期、分帳本、開關；沒給的不動
create or replace function public.push_sync(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception '要先登入'; end if;
  update public.push_prefs set
    bills = coalesce((p->>'bills')::boolean, bills), trips = coalesce((p->>'trips')::boolean, trips), daily = coalesce((p->>'daily')::boolean, daily),
    bill_days = case when p ? 'bill_days' then array(select jsonb_array_elements_text(p->'bill_days')::date) else bill_days end,
    books = case when p ? 'books' then array(select x from jsonb_array_elements_text(p->'books') x where x ~ '^[0-9a-f]{64}$') else books end,
    seen_at = now()
  where user_id = auth.uid();
end $$;

-- 今天要通知誰、講什麼（只給排程用）。拿了就算今天通知過，重跑也不會再發
create or replace function public.push_take(p_today date default (now() at time zone 'Asia/Taipei')::date) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r record; msg jsonb; out jsonb := '[]'; n_books jsonb; last_rec timestamptz; errs int;
begin
  for r in select p.* from public.push_prefs p where p.last_sent is distinct from p_today and exists (select 1 from public.push_subs s where s.user_id = p.user_id) for update skip locked loop
    msg := '{}';
    if r.bills and p_today = any (r.bill_days) then msg := msg || '{"bill":true}'; end if;
    if r.trips and cardinality(r.books) > 0 then
      select jsonb_object_agg(lookup, n) into n_books from (select lookup, count(*) n from public.split_rows
        where lookup = any (r.books) and kind = 'item' and not deleted and created_at > r.seen_at group by lookup) q;
      if n_books is not null then msg := msg || jsonb_build_object('trips', n_books); end if;
    end if;
    if r.daily then
      -- 今天還沒自己記過；超過三天沒記就不再提醒
      select max(created_at) into last_rec from public.transactions where user_id = r.user_id and source not in ('recurring', 'dividend');
      if last_rec is not null and (last_rec at time zone 'Asia/Taipei')::date < p_today and (last_rec at time zone 'Asia/Taipei')::date >= p_today - 3 then msg := msg || '{"none":true}'; end if;
    end if;
    if exists (select 1 from public.e2ee_exempt e where e.user_id = r.user_id) then
      select count(*) into errs from private.client_errors where last_at > now() - interval '24 hours';
      if errs > 0 then msg := msg || jsonb_build_object('err', errs); end if;
    end if;
    if msg <> '{}' then
      update public.push_prefs set last_sent = p_today where user_id = r.user_id;
      out := out || jsonb_build_object('msg', msg || jsonb_build_object('d', p_today),
        'subs', (select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)) from public.push_subs s where s.user_id = r.user_id));
    end if;
  end loop;
  return out;
end $$;

create or replace function public.push_subs_of(p_user uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]') from public.push_subs s where s.user_id = p_user;
$$;
create or replace function public.push_gone(p_ids uuid[]) returns void language sql security definer set search_path = '' as $$ delete from public.push_subs where id = any (p_ids); $$;

-- 推播鑰匙：由伺服器自己產生，只存一次，之後只有發通知的函式讀得到
create or replace function public.push_keys(p_pub text default null, p_priv text default null) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_pub is not null then insert into private.push_keys (pub, priv) values (p_pub, p_priv) on conflict do nothing; end if;
  return (select jsonb_build_object('pub', pub, 'priv', priv) from private.push_keys);
end $$;

create or replace function public.call_push(p_body jsonb default '{}') returns bigint language plpgsql security definer set search_path = '' as $$
begin
  return net.http_post(
    url := 'https://qopkoivdrildkdihnyto.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'market_cron_secret')),
    body := p_body, timeout_milliseconds := 60000);
end $$;

-- 開通知之後傳一則確認（每分鐘最多一次）
create or replace function public.push_test() returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.push_prefs set tested_at = now() where user_id = auth.uid() and (tested_at is null or tested_at < now() - interval '1 minute')
    and exists (select 1 from public.push_subs s where s.user_id = auth.uid());
  if not found then raise exception '測試通知已傳送，請稍後再試'; end if;
  perform public.call_push(jsonb_build_object('test', auth.uid()));
end $$;

-- ---------- 錯誤回報 ----------
create table if not exists private.client_errors (
  id bigint generated always as identity primary key,
  page text not null, kind text not null, at text not null, device text not null,
  n int not null default 1, first_at timestamptz not null default now(), last_at timestamptz not null default now(),
  unique (page, kind, at, device)
);
revoke all on private.client_errors from public, anon, authenticated;

-- 沒登入也能送（登入頁也可能壞）。同一種只加次數；最多留 300 種、30 天
create or replace function public.report_error(p_page text, p_kind text, p_at text, p_device text default '') returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_page !~ '^[a-z]{1,20}$' or p_kind !~ '^[A-Za-z ]{1,40}$' or length(coalesce(p_at, '')) > 300 or coalesce(p_at, '') !~ '^[A-Za-z0-9_.: >-]*$' or coalesce(p_device, '') !~ '^[A-Za-z0-9. ]{0,30}$' then return; end if;
  update private.client_errors set n = least(n + 1, 1000000), last_at = now() where page = p_page and kind = p_kind and at = coalesce(p_at, '') and device = coalesce(p_device, '');
  if found then return; end if;
  delete from private.client_errors where last_at < now() - interval '30 days';
  if (select count(*) from private.client_errors) >= 300 then return; end if;
  insert into private.client_errors (page, kind, at, device) values (p_page, p_kind, coalesce(p_at, ''), coalesce(p_device, '')) on conflict do nothing;
end $$;

revoke all on function public.push_get(), public.push_on(text, text, text), public.push_off(text), public.push_sync(jsonb), public.push_take(date), public.push_subs_of(uuid),
  public.push_gone(uuid[]), public.push_keys(text, text), public.call_push(jsonb), public.push_test(), public.report_error(text, text, text, text) from public, anon, authenticated;
grant execute on function public.push_get(), public.push_on(text, text, text), public.push_off(text), public.push_sync(jsonb), public.push_test() to authenticated;
grant execute on function public.push_take(date), public.push_subs_of(uuid), public.push_gone(uuid[]), public.push_keys(text, text) to service_role;
grant execute on function public.report_error(text, text, text, text) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'push-daily';
    perform cron.schedule('push-daily', '35 12 * * *', 'select public.call_push()');
  end if;
end $$;
