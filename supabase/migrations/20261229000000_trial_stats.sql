-- 公開試用的匿名統計：一支手機一列，只有哪幾天打開、哪幾天有記帳、總共幾筆。正式環境還沒套用（發公開貼文前再決定）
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
