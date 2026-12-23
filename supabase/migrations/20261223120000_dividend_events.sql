-- 台股除息資料（公開資料，跟股價一樣）：每日更新時抓，app 用除息前一天的股數自己算股利
create table if not exists public.dividend_events (
  market     public.market not null,
  symbol     text not null,
  ex_date    date not null,                                   -- 除息交易日
  pay_date   date,                                            -- 現金股利發放日（還沒公告是 null）
  cash       numeric(18,8) not null default 0 check (cash >= 0),  -- 每股現金股利（元）
  stock      numeric(18,8) not null default 0 check (stock >= 0), -- 股票股利（元，1 元＝每千股配 100 股）
  updated_at timestamptz not null default now(),
  primary key (market, symbol, ex_date)
);
alter table public.dividend_events enable row level security;
create policy read_all on public.dividend_events for select to authenticated using (true);
revoke all on public.dividend_events from anon, authenticated;
grant select on public.dividend_events to authenticated;
grant select, insert, update on public.dividend_events to service_role;
