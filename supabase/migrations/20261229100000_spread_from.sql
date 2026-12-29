-- 平攤可以選從哪個月開始算（先付之後才用到的錢：1 月付 2–7 月房租、12 月買 2 月的票）。
-- spread_from：開始計入的那個月 1 號；null＝付款當月。只影響統計，帳戶餘額照付款日。
-- 有選起始月時可以只拆 1 個月（整筆改算在那個月）。
-- spread_from 有值但 spread_months 是 null 時不起作用：手機上還沒更新的舊版 app 取消平攤時不會清這一欄
alter table public.transactions add column if not exists spread_from date;
alter table public.transactions drop constraint if exists transactions_spread_months;
alter table public.transactions add constraint transactions_spread_months check (
  spread_months is null or (spread_months between case when spread_from is null then 2 else 1 end and 60 and type <> 'transfer'));
alter table public.transactions drop constraint if exists transactions_spread_from;
alter table public.transactions add constraint transactions_spread_from check (
  spread_from is null or (type <> 'transfer' and extract(day from spread_from) = 1));
