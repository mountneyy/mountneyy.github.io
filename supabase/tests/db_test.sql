-- 資料庫測試：用 psql 跑，任何一項失敗最後會 raise exception
\set ON_ERROR_STOP 1
set client_min_messages = notice;
create schema t;
grant usage on schema t to anon, authenticated;

create function t.ok(cond boolean, descr text) returns void language plpgsql as $$
declare n int := coalesce(nullif(current_setting('t.n', true), ''), '0')::int + 1;
begin
  perform set_config('t.n', n::text, false);
  if cond then raise notice 'ok %  - %', n, descr;
  else
    perform set_config('t.fail', coalesce(current_setting('t.fail', true), '') || n || ',', false);
    raise notice 'NOT OK %  - %', n, descr;
  end if;
end $$;

-- 執行 sql，預期會失敗，而且錯誤訊息符合 pattern
create function t.throws(sql text, pattern text, descr text) returns void language plpgsql as $$
declare msg text := null;
begin
  begin
    execute sql;
  exception when others then msg := sqlerrm;
  end;
  perform t.ok(msg is not null and msg ~* pattern, descr || coalesce(' [' || msg || ']', ' [沒有失敗]'));
end $$;

create function t.as_user(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid::text, ''), false);
  perform set_config('role', case when uid is null then 'anon' else 'authenticated' end, false);
end $$;
grant execute on all functions in schema t to anon, authenticated;

-- 測試帳號直接塞；註冊的檢查在最後面另外測
alter table auth.users disable trigger mountney_check_signup;
insert into auth.users values
  ('aaaaaaaa-0000-0000-0000-000000000001', 'a@test'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'b@test');
insert into public.fx_rates values ('USD', '2026-11-20', 32.1);

-- 股價：記下最後寫入時間（排程 upsert 覆寫時也要更新）
insert into public.stock_prices (market, symbol, price_date, close) values ('TW', '0050', '2026-11-20', 100);
select t.ok((select updated_at from public.stock_prices where symbol = '0050') is not null, '新增股價時記下寫入時間');
alter table public.stock_prices disable trigger stock_prices_touch;  -- 先把時間改成很久以前
update public.stock_prices set updated_at = '2000-01-01' where symbol = '0050';
alter table public.stock_prices enable trigger stock_prices_touch;
insert into public.stock_prices (market, symbol, price_date, close) values ('TW', '0050', '2026-11-20', 101)
  on conflict (market, symbol, price_date) do update set close = excluded.close;
select t.ok((select updated_at > '2000-01-02' from public.stock_prices where symbol = '0050'), '覆寫同一天的股價時更新寫入時間');
delete from public.stock_prices where symbol = '0050';
insert into public.dividend_events (market, symbol, ex_date, pay_date, cash) values ('TW', '0050', '2026-11-20', '2026-12-20', 1.5);
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((select count(*) from public.dividend_events) = 1, '除息資料：登入的人讀得到');
select t.throws($q$insert into public.dividend_events (market, symbol, ex_date, cash) values ('TW', '1', '2026-01-01', 1)$q$, 'permission denied', '除息資料：使用者不能改');
reset role;
delete from public.dividend_events;

-- ================= 使用者 A =================
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');

insert into public.profiles default values;
insert into public.accounts (id, name, type, opening_balance, system_key) values
  ('a0000000-0000-0000-0000-00000000000c', '現金', 'cash', 0, null),
  ('a0000000-0000-0000-0000-00000000000f', '朋友欠我', 'friends_owe', 0, 'friends_owe'),
  ('a0000000-0000-0000-0000-0000000000a1', 'LINE Pay', 'e_payment', 1000, null),
  ('a0000000-0000-0000-0000-0000000000a2', '郵局', 'bank', 0, null),
  ('a0000000-0000-0000-0000-0000000000a3', '國泰台股', 'brokerage', 0, null),
  ('a0000000-0000-0000-0000-0000000000a4', '美金帳戶', 'bank', 0, null);
select t.ok((select count(*) from public.accounts) = 6, 'A 可以建立自己的帳戶');
update public.accounts set currency = 'USD' where name = '美金帳戶';

-- 一次 insert 多筆、父子同一個 statement（前端註冊時就是這樣建預設分類）
insert into public.categories (id, parent_id, kind, name, system_key) values
  ('c0000000-0000-0000-0000-000000000001', null, 'expense', '飲食', null),
  ('c0000000-0000-0000-0000-000000000002', 'c0000000-0000-0000-0000-000000000001', 'expense', '早餐', null),
  ('c0000000-0000-0000-0000-000000000003', null, 'expense', '年度例外', null),
  ('c0000000-0000-0000-0000-000000000004', 'c0000000-0000-0000-0000-000000000003', 'expense', '禮物', null),
  ('c0000000-0000-0000-0000-000000000005', 'c0000000-0000-0000-0000-000000000004', 'expense', '小明', null),
  ('c0000000-0000-0000-0000-000000000006', null, 'expense', '其他支出', 'other_expense'),
  ('c0000000-0000-0000-0000-000000000007', 'c0000000-0000-0000-0000-000000000006', 'expense', '手續費', 'fee'),
  ('c0000000-0000-0000-0000-000000000008', null, 'income', '投資收入', 'investment_income'),
  ('c0000000-0000-0000-0000-000000000009', 'c0000000-0000-0000-0000-000000000008', 'income', '股利', 'dividend'),
  ('c0000000-0000-0000-0000-00000000000a', null, 'income', '工作收入', null);
select t.ok((select count(*) from public.categories) = 10, '父子分類可以在同一次 insert 建立，三層可以');

select t.throws($$insert into public.categories (parent_id, kind, name) values ('c0000000-0000-0000-0000-000000000005','expense','第四層')$$,
  '最多三層', '不能超過三層');
select t.throws($$insert into public.categories (parent_id, kind, name) values ('c0000000-0000-0000-0000-000000000001','income','薪水')$$,
  '收支類型', '子分類收支類型要跟上層一樣');
select t.throws($$update public.categories set parent_id = 'c0000000-0000-0000-0000-000000000001' where name = '年度例外'$$,
  '最多三層', '搬移整棵時連子分類一起算深度');
select t.throws($$update public.categories set parent_id = 'c0000000-0000-0000-0000-000000000002' where name = '飲食'$$,
  '子分類底下', '不能掛到自己的子孫底下');
select t.throws($$update public.categories set parent_id = id where name = '飲食'$$,
  '子分類底下', '不能掛到自己底下');
update public.categories set parent_id = 'c0000000-0000-0000-0000-000000000003' where name = '早餐';
select t.ok((select parent_id from public.categories where name = '早餐') = 'c0000000-0000-0000-0000-000000000003', '可以把子分類搬到別的上層');
update public.categories set parent_id = 'c0000000-0000-0000-0000-000000000001' where name = '早餐';
select t.throws($$insert into public.categories (kind, name) values ('expense','飲食')$$,
  'duplicate|unique', '同一層分類不能重名');
select t.throws($$update public.categories set kind = 'income' where name = '飲食'$$,
  '不能改收支類型', '有子分類的分類不能改收支類型');

-- 分帳範例（規格書）：LINE Pay 1000，幫大家付 500、自己吃 70，小明還現金 215、小華轉郵局 215
insert into public.transactions (type, occurred_at, account_id, amount, category_id, group_id, source) values
  ('expense', '2026-11-10 12:00+08', 'a0000000-0000-0000-0000-0000000000a1', 70, 'c0000000-0000-0000-0000-000000000002', 'e0000000-0000-0000-0000-000000000001', 'split');
insert into public.transactions (type, occurred_at, account_id, amount, to_account_id, to_amount, to_fx_rate, group_id, source) values
  ('transfer', '2026-11-10 12:00+08', 'a0000000-0000-0000-0000-0000000000a1', 430, 'a0000000-0000-0000-0000-00000000000f', 430, 1, 'e0000000-0000-0000-0000-000000000001', 'split'),
  ('transfer', '2026-11-11 09:00+08', 'a0000000-0000-0000-0000-00000000000f', 215, 'a0000000-0000-0000-0000-00000000000c', 215, 1, null, 'manual'),
  ('transfer', '2026-11-12 09:00+08', 'a0000000-0000-0000-0000-00000000000f', 215, 'a0000000-0000-0000-0000-0000000000a2', 215, 1, null, 'manual');

create temp view bal as
  select a.name, a.opening_balance
       + coalesce((select sum(case when t.type = 'income' then t.amount else -t.amount end)
                     from public.transactions t where t.account_id = a.id), 0)
       + coalesce((select sum(t.to_amount) from public.transactions t where t.to_account_id = a.id), 0) as balance
    from public.accounts a;
grant select on bal to authenticated;
select t.ok((select string_agg(name || '=' || balance::int, ' ' order by name) from bal
             where name in ('LINE Pay','朋友欠我','現金','郵局')) = 'LINE Pay=500 朋友欠我=0 現金=215 郵局=215',
  '分帳範例：餘額 LINE Pay 500、朋友欠我 0、現金 215、郵局 215');
select t.ok((select sum(amount) from public.transactions where type = 'expense'
               and occurred_at >= '2026-11-01+08' and occurred_at < '2026-12-01+08') = 70,
  '分帳範例：本月支出 70');

select t.throws($$insert into public.transactions (type, account_id, amount, category_id) values ('expense','a0000000-0000-0000-0000-00000000000c', 10, 'c0000000-0000-0000-0000-00000000000a')$$,
  '不一致', '支出不能記在收入分類');
select t.throws($$insert into public.transactions (type, account_id, amount, to_account_id) values ('transfer','a0000000-0000-0000-0000-00000000000c', 10, 'a0000000-0000-0000-0000-0000000000a2')$$,
  'check', '轉帳一定要有轉入金額');
select t.throws($$insert into public.transactions (type, account_id, amount, to_account_id, to_amount, to_fx_rate) values ('transfer','a0000000-0000-0000-0000-00000000000c', 10, 'a0000000-0000-0000-0000-00000000000c', 10, 1)$$,
  'check', '不能轉給自己');
select t.throws($$delete from public.accounts where name = 'LINE Pay'$$,
  'foreign key', '有交易的帳戶不能刪');
select t.throws($$delete from public.categories where name = '早餐'$$,
  'foreign key', '有交易的分類不能刪');
select t.throws($$delete from public.categories where name = '年度例外'$$,
  'foreign key', '有子分類的分類不能刪');
select t.throws($$delete from public.categories where system_key = 'fee'$$,
  '系統預設', '系統分類不能刪');
delete from public.categories where name = '小明';
select t.ok(not exists (select 1 from public.categories where name = '小明'), '沒有交易的分類可以刪');

-- 轉帳手續費：拆出一筆「其他支出-手續費」，刪轉帳時一起刪
insert into public.transactions (id, type, account_id, amount, to_account_id, to_amount, to_fx_rate) values
  ('d0000000-0000-0000-0000-000000000001', 'transfer', 'a0000000-0000-0000-0000-0000000000a2', 1000, 'a0000000-0000-0000-0000-0000000000a4', 31.15, 32.1);
insert into public.transactions (type, account_id, amount, category_id, parent_id) values
  ('expense', 'a0000000-0000-0000-0000-0000000000a2', 15, 'c0000000-0000-0000-0000-000000000007', 'd0000000-0000-0000-0000-000000000001');
delete from public.transactions where id = 'd0000000-0000-0000-0000-000000000001';
select t.ok(not exists (select 1 from public.transactions where parent_id = 'd0000000-0000-0000-0000-000000000001'),
  '刪除轉帳時，拆出來的手續費一起刪');

-- 退款：記成收入、分類沿用原支出；原支出刪掉時退款一起刪
insert into public.transactions (id, type, account_id, amount, category_id) values
  ('d0000000-0000-0000-0000-000000000002', 'expense', 'a0000000-0000-0000-0000-0000000000a1', 300, 'c0000000-0000-0000-0000-000000000002');
insert into public.transactions (type, account_id, amount, category_id, refund_of) values
  ('income', 'a0000000-0000-0000-0000-00000000000c', 100, 'c0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.transactions where refund_of = 'd0000000-0000-0000-0000-000000000002') = 1, '退款可以記在原支出的分類（收入型）');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, refund_of) values ('income','a0000000-0000-0000-0000-00000000000c', 10, 'c0000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000002')$$,
  '支出分類', '退款不能記在收入分類');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, refund_of) values ('expense','a0000000-0000-0000-0000-00000000000c', 10, 'c0000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000002')$$,
  'check', '退款一定是收入型');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id) values ('income','a0000000-0000-0000-0000-00000000000c', 10, 'c0000000-0000-0000-0000-000000000002')$$,
  '不一致', '不是退款的收入還是不能記在支出分類');
delete from public.transactions where id = 'd0000000-0000-0000-0000-000000000002';
select t.ok(not exists (select 1 from public.transactions where refund_of = 'd0000000-0000-0000-0000-000000000002'), '刪除原支出時，退款一起刪');

-- 範本
select t.throws($$insert into public.templates (name, mode, type, account_id, category_id) values ('早餐','instant','expense','a0000000-0000-0000-0000-00000000000c','c0000000-0000-0000-0000-000000000002')$$,
  'check', '一鍵記帳的範本一定要有金額');
insert into public.templates (name, mode, type, account_id, category_id, amount) values
  ('早餐', 'instant', 'expense', 'a0000000-0000-0000-0000-00000000000c', 'c0000000-0000-0000-0000-000000000002', 60);
select t.ok((select count(*) from public.templates) = 1, '有金額的一鍵範本可以存');

-- 固定收支＋待確認清單
insert into public.recurring_rules (id, name, type, account_id, category_id, amount, interval_unit, start_date) values
  ('f0000000-0000-0000-0000-000000000001', '房租', 'expense', 'a0000000-0000-0000-0000-0000000000a2', 'c0000000-0000-0000-0000-000000000002', 12000, 'month', '2026-01-31');
insert into public.pending_items (id, source, recurring_id, occurrence_index, due_date) values
  ('90000000-0000-0000-0000-000000000001', 'recurring', 'f0000000-0000-0000-0000-000000000001', 0, '2026-01-31'),
  ('90000000-0000-0000-0000-000000000002', 'recurring', 'f0000000-0000-0000-0000-000000000001', 1, '2026-02-28');
select t.throws($$insert into public.pending_items (source, recurring_id, occurrence_index, due_date) values ('recurring','f0000000-0000-0000-0000-000000000001', 0, '2026-01-31')$$,
  'duplicate|unique', '同一個固定收支的同一天不會產生兩筆');
insert into public.transactions (type, account_id, amount, category_id, source, pending_item_id) values
  ('expense', 'a0000000-0000-0000-0000-0000000000a2', 12500, 'c0000000-0000-0000-0000-000000000002', 'recurring', '90000000-0000-0000-0000-000000000001');
select t.ok((select status from public.pending_items where id = '90000000-0000-0000-0000-000000000001') = 'confirmed',
  '確認時產生交易，項目自動變成已確認（可改金額）');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, pending_item_id) values ('expense','a0000000-0000-0000-0000-0000000000a2', 1, 'c0000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000001')$$,
  '處理過|duplicate|unique', '同一筆不能確認兩次');
update public.pending_items set status = 'skipped' where id = '90000000-0000-0000-0000-000000000002';
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, pending_item_id) values ('expense','a0000000-0000-0000-0000-0000000000a2', 1, 'c0000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-000000000002')$$,
  '處理過', '已跳過的項目不能再確認');
select t.throws($$update public.pending_items set status = 'pending' where id = '90000000-0000-0000-0000-000000000002'$$,
  '處理過', '已處理的項目不能改回待確認');

-- 股票
insert into public.pending_items (id, source, dedupe_key, due_date, payload) values
  ('90000000-0000-0000-0000-000000000003', 'broker', 'W0001', '2026-11-20', '{"symbol":"2330"}');
select t.throws($$insert into public.pending_items (source, dedupe_key, due_date) values ('broker','W0001','2026-11-20')$$,
  'duplicate|unique', '同一個委託書號不會重複匯入');
select t.throws($$insert into public.stock_trades (brokerage_account_id, market, symbol, side, trade_date, shares, price, currency, settlement_account_id) values ('a0000000-0000-0000-0000-0000000000a3','TW','2330','opening','2026-01-01',1000,500,'TWD','a0000000-0000-0000-0000-0000000000a2')$$,
  'check', '期初持股不產生交割');
insert into public.stock_trades (brokerage_account_id, market, symbol, side, trade_date, shares, price, currency) values
  ('a0000000-0000-0000-0000-0000000000a3', 'TW', '2330', 'opening', '2026-01-01', 1000, 500, 'TWD');
insert into public.stock_trades (brokerage_account_id, market, symbol, side, trade_date, settle_date, shares, price, fee, currency, settlement_account_id, settle_amount, order_no, pending_item_id) values
  ('a0000000-0000-0000-0000-0000000000a3', 'TW', '2330', 'buy', '2026-11-20', '2026-11-24', 100, 1000, 142, 'TWD', 'a0000000-0000-0000-0000-0000000000a2', 100142, 'W0001', '90000000-0000-0000-0000-000000000003');
select t.ok((select status from public.pending_items where id = '90000000-0000-0000-0000-000000000003') = 'confirmed',
  '確認券商成交後，項目變成已確認');
select t.throws($$insert into public.stock_trades (brokerage_account_id, market, symbol, side, trade_date, shares, price, currency, order_no) values ('a0000000-0000-0000-0000-0000000000a3','TW','2330','buy','2026-11-21',1,1,'TWD','W0001')$$,
  'duplicate|unique', '委託書號不能重複');
select t.throws($$update public.stock_trades set pnl_txn_id = (select id from public.transactions limit 1) where side = 'opening'$$,
  'check', '只有賣出才有已實現損益');
insert into public.categories (kind, name, parent_id, system_key) values ('income', '股票獲利', 'c0000000-0000-0000-0000-000000000008', 'stock_gain');
insert into public.transactions (id, type, account_id, amount, category_id, source) values
  ('d0000000-0000-0000-0000-000000000009', 'income', 'a0000000-0000-0000-0000-0000000000a3', 2725, (select id from public.categories where system_key = 'stock_gain'), 'stock');
insert into public.stock_trades (brokerage_account_id, market, symbol, side, trade_date, shares, price, currency, pnl_txn_id) values
  ('a0000000-0000-0000-0000-0000000000a3', 'TW', '2330', 'sell', '2026-11-22', 50, 1000, 'TWD', 'd0000000-0000-0000-0000-000000000009');
delete from public.transactions where id = 'd0000000-0000-0000-0000-000000000009';
select t.ok((select pnl_txn_id from public.stock_trades where trade_date = '2026-11-22') is null, '刪掉損益那筆，成交上的連結清空（成交本身保留）');
select t.throws($$insert into public.dividends (brokerage_account_id, market, symbol, pay_date, gross, withholding, currency, transaction_id) select 'a0000000-0000-0000-0000-0000000000a3','US','VOO','2026-11-01',10,20,'USD', id from public.transactions limit 1$$,
  'check', '預扣不能大於股利總額');

-- 匯率：讀得到、寫不了
select t.ok((select rate from public.fx_rates where currency = 'USD') = 32.1, '登入的人讀得到匯率');
select t.throws($$insert into public.fx_rates values ('JPY','2026-11-20',0.21)$$,
  'permission|policy|row-level', '一般使用者不能寫匯率');

-- ================= 使用者 B =================
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.accounts) = 0, 'B 看不到 A 的帳戶');
select t.ok((select count(*) from public.transactions) = 0, 'B 看不到 A 的交易');
update public.transactions set amount = 1;
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((select count(*) from public.transactions where amount = 1) = 0, 'B 改不到 A 的交易');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
delete from public.transactions;
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((select count(*) from public.transactions) > 0, 'B 刪不到 A 的交易');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');

insert into public.accounts (id, name, type) values ('b0000000-0000-0000-0000-00000000000c', '現金', 'cash');
insert into public.categories (id, kind, name) values ('cb000000-0000-0000-0000-000000000001', 'expense', '飲食');
select t.ok((select count(*) from public.accounts) = 1, 'B 可以建立同名的帳戶（各自獨立）');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id) values ('expense','a0000000-0000-0000-0000-00000000000c', 10, 'cb000000-0000-0000-0000-000000000001')$$,
  'foreign key', 'B 不能把交易掛在 A 的帳戶');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id) values ('expense','b0000000-0000-0000-0000-00000000000c', 10, 'c0000000-0000-0000-0000-000000000002')$$,
  'foreign key|找不到', 'B 不能把交易掛在 A 的分類');
select t.throws($$insert into public.transactions (type, account_id, amount, to_account_id, to_amount, to_fx_rate) values ('transfer','b0000000-0000-0000-0000-00000000000c', 10, 'a0000000-0000-0000-0000-00000000000c', 10, 1)$$,
  'foreign key', 'B 不能轉帳到 A 的帳戶');
select t.throws($$insert into public.categories (parent_id, kind, name) values ('c0000000-0000-0000-0000-000000000001','expense','偷掛')$$,
  '找不到|foreign key', 'B 不能把分類掛在 A 的分類底下');
select t.throws($$insert into public.accounts (user_id, name, type) values ('aaaaaaaa-0000-0000-0000-000000000001','偷塞','cash')$$,
  'row-level|policy', 'B 不能用 A 的 user_id 寫資料');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, pending_item_id) values ('expense','b0000000-0000-0000-0000-00000000000c', 1, 'cb000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000003')$$,
  'foreign key|duplicate|unique', 'B 不能確認 A 的待確認項目');
select t.throws($$update public.accounts set user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$$,
  'row-level|policy', 'B 不能把自己的資料改成 A 的');

-- ================= 捷徑／信箱記帳碼 =================
-- B 產生記帳碼（App 只存雜湊）
insert into public.inbox_tokens (token_hash, label) values (encode(extensions.digest('b-token-0123456789-0123456789-0123456789', 'sha256'), 'hex'), 'iPhone');
select t.ok((select count(*) from public.inbox_tokens) = 1, '記帳碼：自己看得到自己的');
insert into public.categories (kind, name) values ('income', '飲食');  -- 同名的收入分類不能被拿去記支出
select t.as_user(null);
select t.throws($$select public.inbox_add('wrong-token-0123456789-0123456789-0123', '{"amount":"100","category":"飲食"}')$$, '記帳碼不對', '捷徑：記帳碼錯的不能寫');
select t.throws($$select count(*) from public.inbox_tokens$$, 'permission', '未登入讀不到記帳碼');
select t.throws($$select public.inbox_find_category('bbbbbbbb-0000-0000-0000-000000000002', 'expense', '飲食')$$, 'permission', '未登入不能直接呼叫找分類');
select t.ok((public.inbox_add('b-token-0123456789-0123456789-0123456789', '{"amount":"NT$120","category":"飲食","account":"現金","note":"捷徑午餐"}'))->>'status' = 'recorded', '捷徑：分類、帳戶對得到 → 直接記一筆');
select t.ok((public.inbox_add('b-token-0123456789-0123456789-0123456789', '{"amount":"88","category":"不存在的分類"}'))->>'status' = 'pending', '捷徑：分類對不到 → 進待確認');
select t.ok((public.inbox_add('b-token-0123456789-0123456789-0123456789', '{"kind":"email","amount":"3,280","merchant":"全聯","message_id":"m1"}'))->>'status' = 'pending', '信箱：消費通知進待確認');
select public.inbox_add('b-token-0123456789-0123456789-0123456789', '{"kind":"email","amount":"3,280","merchant":"全聯","message_id":"m1"}');
select t.throws($$select public.inbox_add('b-token-0123456789-0123456789-0123456789', '{"amount":"0","category":"飲食"}')$$, '金額', '捷徑：金額 0 不行');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.transactions where source = 'shortcut' and amount = 120 and note = '捷徑午餐' and category_id = 'cb000000-0000-0000-0000-000000000001') = 1, '捷徑記的那筆在 B 的帳上');
select t.ok((select count(*) from public.pending_items where source = 'email') = 1, '同一封信只進一次待確認');
select t.ok((select count(*) from public.pending_items where source = 'shortcut' and (payload->>'amount')::numeric = 88) = 1, '對不到分類的捷徑在待確認');
select t.ok((select last_used_at is not null from public.inbox_tokens limit 1), '記帳碼記錄最後使用時間');
select set_config('role', 'postgres', false);
select t.ok((select count(*) from public.transactions where source = 'shortcut' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '捷徑不會寫到別人帳上');

-- ================= 刷卡自動記帳 =================
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.accounts (id, name, type, card_keys) values ('b0000000-0000-0000-0000-0000000000cc', 'B 卡', 'credit_card', '{1234,國泰 Cube}');
insert into public.transactions (type, occurred_at, account_id, amount, category_id, source) values
  ('expense', '2026-12-06 09:00+08', 'b0000000-0000-0000-0000-0000000000cc', 168, 'cb000000-0000-0000-0000-000000000001', 'manual');
insert into public.transactions (type, occurred_at, account_id, amount, category_id, counterparty) values
  ('expense', '2026-11-01 09:00+08', 'b0000000-0000-0000-0000-00000000000c', 500, 'cb000000-0000-0000-0000-000000000001', '全聯');
insert into public.profiles (settings) values ('{"bankCatMap":{"加油站":"cb000000-0000-0000-0000-000000000001"}}')
  on conflict (user_id) do update set settings = public.profiles.settings || excluded.settings;
select t.as_user(null);
select t.throws($$select public.inbox_add_card('wrong-token-0123456789-0123456789-0123', '{"amount":"1"}')$$, '記帳碼不對', '刷卡：記帳碼錯的不能寫');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"via":"applepay","amount":"NT$45","merchant":"7-ELEVEN","card":"國泰 Cube","at":"2026-12-06T12:26:00+08:00"}'))->'results'->0->>'status' = 'pending', '刷卡：Apple Pay 進待確認');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"items":[{"via":"email","amount":"45","merchant":"OP錢包統一超商","last4":"1234","mobile4":"9999","at":"2026-12-06T12:26:00+08:00","bank_category":"超市/量販","ref":"e1"}]}'))->'results'->0->>'status' = 'merged', '刷卡：同一筆的 Email 跟 Apple Pay 合併');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"items":[{"via":"email","amount":"168","last4":"1234","at":"2026-12-06T12:01:00+08:00","ref":"e2"}]}'))->'results'->0->>'status' = 'duplicate', '刷卡：當天手動記過同金額的不再進來');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"via":"sms","amount":"300","last4":"1234"}'))->'results'->0->>'status' = 'pending', '刷卡：驗證碼簡訊（只有末四碼、金額）進待確認');
select public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"items":[{"via":"email","amount":"200","last4":"1234","at":"2026-12-07T08:00:00+08:00","bank_category":"加油站","ref":"e3"},{"via":"email","amount":"350","merchant":"全 聯","last4":"1234","at":"2026-12-07T09:00:00+08:00","ref":"e4"},{"via":"email","amount":"0","ref":"e5"}]}');
select public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"items":[{"via":"email","amount":"200","last4":"1234","at":"2026-12-07T08:00:00+08:00","bank_category":"加油站","ref":"e3"}]}');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.pending_items where source = 'card') = 4, '刷卡：合併、重複、重送的不會多出來');
select t.ok((select payload->>'merchant' = '7-ELEVEN' and payload->>'bank_category' = '超市/量販' and payload->>'account_id' = 'b0000000-0000-0000-0000-0000000000cc'
               and payload->'vias' @> '["applepay","email"]' from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 45), '刷卡：合併後保留店名、補上銀行類別和帳戶');
select t.ok((select payload->>'category_id' from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 200) = 'cb000000-0000-0000-0000-000000000001', '刷卡：用銀行消費類別的對應猜分類');
select t.ok((select payload->>'category_id' from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 350) = 'cb000000-0000-0000-0000-000000000001', '刷卡：用同一家店上次的分類猜分類');
select t.ok((select payload ? 'verification' or payload::text ~ '驗證碼' from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 300) = false, '刷卡：簡訊那筆沒有存原文');
select t.ok((select count(*) from public.transactions where source = 'card') = 0, '刷卡：不會直接記帳');
insert into public.transactions (type, occurred_at, account_id, amount, category_id, source, pending_item_id) select
  'expense', (payload->>'at')::timestamptz, 'b0000000-0000-0000-0000-0000000000cc', 300, 'cb000000-0000-0000-0000-000000000001', 'card', id
  from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 300;
select t.ok((select status::text from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 300) = 'confirmed', '刷卡：確認後待確認變成已確認');
select t.ok((select public.card_parse_notice('【刷卡通知】金額NT$1,029元 卡號末四碼1234於 2026/01/02 10:17 在測試便利商店某某店刷卡，點擊查看消費明細'))
  = '{"amount":"1029","currency":"TWD","last4":"1234","at":"2026-01-02 10:17:00+08","merchant":"測試便利商店某某店"}'::jsonb, '刷卡：解析銀行推播（金額、末四碼、時間、店名）');
select t.ok(public.card_parse_notice('【權益通知】青年專屬每月10次跨轉免手續費優惠') is null, '刷卡：行銷推播不收');
select t.ok(public.card_parse_notice('【國泰世華通知】卡號末碼1234網路交易新臺幣TWD$300元，輸入驗證碼0012') is null, '刷卡：驗證碼簡訊不當成推播');
select t.as_user(null);
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"text":"【刷卡通知】金額NT$77元 卡號末四碼1234於 2026/01/03 09:00 在測試咖啡刷卡"}'))->'results'->0->>'status' = 'pending', '刷卡：推播原文送進來進待確認');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"text":"【活動】刷卡滿千送百"}'))->'results'->0->>'status' = 'ignored', '刷卡：不是刷卡通知的推播回 ignored');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"text":"【刷卡通知】金額NT$77元 卡號末四碼1234於 2026/01/03 09:05 在測試咖啡刷卡"}'))->'results'->0->>'status' = 'pending', '刷卡：同管道 15 分鐘內同金額是另一筆');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select payload->>'merchant' = '測試咖啡' and payload->>'account_id' = 'b0000000-0000-0000-0000-0000000000cc' and payload->'vias' = '["notify"]'
               from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 77 order by payload->>'at' limit 1), '刷卡：推播那筆有店名、對到帳戶');
select t.ok((select count(*) from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 77) = 2, '刷卡：同管道兩筆都留著');

select t.as_user(null);
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"via":"notify","text":"消費通知 您的信用卡（末四碼1234）於測試超市消費新臺幣351元，如有疑問請洽客服。"}'))->'results'->0->>'status' = 'pending', '刷卡：iPhone 也收別家銀行的格式');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"via":"notify","text":"網路交易NT$352元，驗證碼 123456，卡號末四碼1234"}'))->'results'->0->>'status' = 'ignored', '刷卡：別家銀行的驗證碼不收');
select t.ok((public.inbox_add_card('b-token-0123456789-0123456789-0123456789', '{"via":"notify","text":"信用卡末四碼1234退款NT$353元已完成交易"}'))->'results'->0->>'status' = 'ignored', '刷卡：別家銀行的退款不收');

select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
-- Android（MacroDroid 純文字）。除了國泰，下面都是自己編的寫法
select t.ok((public.card_parse_any('【刷卡通知】金額NT$1,029元 卡號末四碼1234於 2026/01/02 10:17 在測試便利商店某某店刷卡，點擊查看消費明細') - 'at') = '{"amount":"1029","currency":"TWD","last4":"1234","merchant":"測試便利商店某某店"}'::jsonb, 'Android：國泰格式');
select t.ok((public.card_parse_any(E'消費通知\n您的信用卡（末四碼1234）於12/20 14:30在測試超市消費新臺幣350元，如有疑問請洽客服。') - 'at') = '{"amount":"350","currency":"TWD","last4":"1234","merchant":"測試超市"}'::jsonb, 'Android：句子格式');
select t.ok((public.card_parse_any(E'信用卡消費通知\n消費金額：NT$1,280\n卡號末四碼：1234\n授權時間：2026/12/20 09:05\n商店名稱：測試書店') - 'at') = '{"amount":"1280","currency":"TWD","last4":"1234","merchant":"測試書店"}'::jsonb, 'Android：欄位格式');
select t.ok((public.card_parse_any('您尾號後4碼1234信用卡於115年12月20日14:30刷卡消費NT$99元，可用額度NT$50,000元') - 'at') = '{"amount":"99","currency":"TWD","last4":"1234"}'::jsonb, 'Android：民國年、不抓可用額度');
select t.ok((public.card_parse_any('交易通知：卡號****-1234 於測試加油站消費 $1,500') - 'at') = '{"amount":"1500","currency":"TWD","last4":"1234","merchant":"測試加油站"}'::jsonb, 'Android：星號卡號');
select t.ok((public.card_parse_any('刷卡通知 您的卡片末四碼1234 於 TEST STORE 消費 USD 12.50，實際金額以帳單為準') - 'at') = '{"amount":"12.50","currency":"USD","last4":"1234","merchant":"TEST STORE"}'::jsonb, 'Android：外幣');
select t.ok((public.card_parse_any('【消費通知】卡片末四碼1234於測試活動中心刷卡200元') - 'at') = '{"amount":"200","currency":"TWD","last4":"1234","merchant":"測試活動中心"}'::jsonb, 'Android：店名有「活動」');
select t.ok(public.card_parse_any('刷卡滿NT$3,000享優惠，立即登錄') is null, 'Android：不收行銷');
select t.ok(public.card_parse_any('網路交易NT$300元，驗證碼 123456，卡號末四碼1234') is null, 'Android：不收驗證碼');
select t.ok(public.card_parse_any('信用卡末四碼1234退款NT$300元已完成交易') is null, 'Android：不收退款');
select t.ok(public.card_parse_any('卡號末四碼1234刷卡消費NT$300元交易失敗') is null, 'Android：不收失敗');
select t.ok(public.card_parse_any('信用卡本期應繳金額NT$5,000元 末四碼1234 消費明細') is null, 'Android：不收帳單');
select t.ok(public.card_parse_any('轉帳交易通知：轉出NT$1,000元') is null, 'Android：不收轉帳');
select t.ok(public.card_parse_any('您的包裹已送達') is null, 'Android：不收無關的通知');
select t.ok(public.card_parse_any('【刷卡通知】末四碼1234 於 測試店 消費NT$50元 ' || to_char(now() at time zone 'Asia/Taipei', 'MM/DD') || ' 00:00')->>'at' = to_char(now() at time zone 'Asia/Taipei', 'YYYY-MM-DD') || ' 00:00:00+08', 'Android：只有月日時補今年');
select t.as_user(null);
set role anon;
select t.throws($$select public.card_parse_any('x')$$, 'permission', 'Android：未登入不能直接叫解析');
select t.throws($$select public.inbox_add_text(E'wrong-token-0123456789-0123456789-0123\n【刷卡通知】末四碼1234 消費NT$88元')$$, '記帳碼', 'Android：記帳碼錯了會擋');
select t.throws($$select public.inbox_add_text(E'wrong-token-0123456789-0123456789-0123\n')$$, '記帳碼', 'Android：記帳碼錯了連測試也會擋');
select t.ok(public.inbox_add_text(E'b-token-0123456789-0123456789-0123456789\n{not_title}\n{notification}\n{not_text_big}')->>'summary' = '連線成功', 'Android：按測試動作（沒有通知內容）回連線成功');
select t.ok(public.inbox_add_text(E'b-token-0123456789-0123456789-0123456789\n消費"通知"\n卡片末四碼1234\n於測試"小店"消費NT$88元\n{not_text_big}')->'results'->0->>'status' = 'pending', 'Android：有引號和換行也收得到');
select public.inbox_add_text(E'b-token-0123456789-0123456789-0123456789\r\n【刷卡通知】金額NT$89元 卡號末四碼1234於 2026/01/03 09:00 在測試咖啡刷卡');
select public.inbox_add_text(E'b-token-0123456789-0123456789-0123456789\n【刷卡通知】金額NT$89元 卡號末四碼1234於 2026/01/03 09:00 在測試咖啡刷卡');
select t.ok(public.inbox_add_text(E'b-token-0123456789-0123456789-0123456789\n您的包裹已送達')->>'summary' = 'ignored', 'Android：無關的通知略過');
reset role;
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 89) = 1, 'Android：同一則通知重送只有一筆');
select t.ok((select payload->>'account_id' = 'b0000000-0000-0000-0000-0000000000cc' and payload->>'merchant' = '測試"小店"' from public.pending_items where source = 'card' and (payload->>'amount')::numeric = 88), 'Android：對到帳戶和店名');
select set_config('role', 'postgres', false);
select set_config('role', 'postgres', false);

-- ================= 固定收支分帳、平攤、訂閱 =================
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.throws($$insert into public.transactions (type, account_id, to_account_id, amount, to_amount, spread_months) values ('transfer','b0000000-0000-0000-0000-00000000000c','b0000000-0000-0000-0000-00000000000c',1,1,3)$$,
  'check|spread', '轉帳不能平攤');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, spread_months) values ('expense','b0000000-0000-0000-0000-00000000000c',100,'cb000000-0000-0000-0000-000000000001',1)$$,
  'check|spread', '平攤至少 2 個月');
insert into public.transactions (type, account_id, amount, category_id, spread_months) values ('expense','b0000000-0000-0000-0000-00000000000c',3000,'cb000000-0000-0000-0000-000000000001',6);
select t.ok((select count(*) from public.transactions where spread_months = 6) = 1, '平攤：記 6 個月');
insert into public.transactions (type, account_id, amount, category_id, spread_months, spread_from) values ('expense','b0000000-0000-0000-0000-00000000000c',777,'cb000000-0000-0000-0000-000000000001',1,'2027-02-01'), ('expense','b0000000-0000-0000-0000-00000000000c',778,'cb000000-0000-0000-0000-000000000001',6,'2027-02-01');
select t.ok((select count(*) from public.transactions where spread_from = '2027-02-01') = 2, '平攤：選起始月，可以只拆 1 個月');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, spread_months, spread_from) values ('expense','b0000000-0000-0000-0000-00000000000c',1,'cb000000-0000-0000-0000-000000000001',2,'2027-02-15')$$, 'check|spread', '起始月要是 1 號');
update public.transactions set spread_months = null where amount = 778;
select t.ok((select spread_from is not null from public.transactions where amount = 778), '舊版 app 取消平攤不會被擋');
delete from public.transactions where amount in (777, 778);
select t.throws($$insert into public.recurring_rules (name, type, account_id, category_id, amount, interval_unit, start_date, split) select 'x','income','b0000000-0000-0000-0000-00000000000c',id,1,'month','2026-01-01','{"mode":"equal","people":2}'::jsonb from public.categories where kind = 'income' limit 1$$,
  'check|split', '固定收支分帳只能用在支出');
insert into public.recurring_rules (id, name, type, account_id, category_id, amount, interval_unit, start_date, split)
values ('ab000000-0000-0000-0000-000000000001', 'Netflix', 'expense', 'b0000000-0000-0000-0000-00000000000c', 'cb000000-0000-0000-0000-000000000001', 390, 'month', '2026-12-01', '{"mode":"equal","people":4,"who":"室友"}');
insert into public.subscriptions (name, billing, amount, account_id, category_id, recurring_id, start_date)
values ('Netflix', 'monthly', 390, 'b0000000-0000-0000-0000-00000000000c', 'cb000000-0000-0000-0000-000000000001', 'ab000000-0000-0000-0000-000000000001', '2026-12-01');
insert into public.subscriptions (name, billing, amount, period_months, account_id, category_id, start_date, end_date)
values ('Spotify', 'prepaid', 745, 5, 'b0000000-0000-0000-0000-00000000000c', 'cb000000-0000-0000-0000-000000000001', '2026-12-01', '2027-04-30');
delete from public.recurring_rules where id = 'ab000000-0000-0000-0000-000000000001';
select t.ok((select recurring_id is null from public.subscriptions where name = 'Netflix'), '刪掉固定收支 → 訂閱留著，連結清空');
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((select count(*) from public.subscriptions) = 0, '訂閱：看不到別人的');
select t.as_user(null);
select t.throws($$select count(*) from public.subscriptions$$, 'permission', '訂閱：未登入讀不到');

-- ================= 自動查帳機器人送券商成交 =================
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
insert into public.accounts (id, name, type) values ('b0000000-0000-0000-0000-0000000000b1', 'B 台股證券', 'brokerage'), ('b0000000-0000-0000-0000-0000000000b2', 'B 交割戶', 'bank');
insert into public.stock_trades (brokerage_account_id, market, symbol, name, side, trade_date, shares, price, currency, settlement_account_id, order_no)
values ('b0000000-0000-0000-0000-0000000000b1', 'TW', '00830', '國泰費城半導體', 'buy', '2026-10-19', 200, 82.5, 'TWD', 'b0000000-0000-0000-0000-0000000000b2', '20261019-k0AmE');
select t.as_user(null);
select t.throws($$select public.inbox_add_trades('wrong-token-0123456789-0123456789-0123', '[]')$$, '記帳碼不對', '機器人：記帳碼錯的不能寫');
create temp table t_bot as select public.inbox_add_trades('b-token-0123456789-0123456789-0123456789', $j$[
  {"market":"TW","name":"國泰費城半導體","side":"buy","trade_date":"2026-10-19","shares":200,"price":82.5,"fee":6,"order_no":"20261019-k0AmE"},
  {"market":"TW","name":"國泰費城半導體","side":"buy","trade_date":"2026-11-20","settle_date":"2026-11-24","shares":100,"price":90,"fee":3,"settle_amount":9003,"order_no":"20261120-k1111"},
  {"market":"TW","name":"神秘股","side":"sell","trade_date":"2026-11-20","shares":10,"price":50,"order_no":"20261120-k2222"},
  {"market":"US","symbol":"QQQM","side":"buy","trade_date":"2026-11-20","shares":0.97194,"price":308.66,"fee":0.1,"settle_amount":9527,"order_no":"US-70066837"},
  {"market":"TW","name":"國泰費城半導體","side":"buy","trade_date":"2026-11-20","shares":0,"price":90,"order_no":"20261120-k3333"},
  {"market":"TW","name":"國泰費城半導體","side":"buy","trade_date":"2026-11-20","shares":100,"price":90,"order_no":"20261120-k1111"}
]$j$) as r;
select t.ok((select array_agg(e->>'status' order by n) from t_bot, jsonb_array_elements(r->'items') with ordinality as x(e, n))
  = array['duplicate','queued','pending','pending','invalid','duplicate'], '機器人：已記過的跳過、資料齊全的自動入帳、對不到的進待確認、錯的拒收');
select t.ok((select r->'items'->1->>'symbol' from t_bot) = '00830', '機器人：只有名稱也找得到代號');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select count(*) from public.pending_items where source = 'broker') = 3, '機器人：B 有 3 筆券商待確認');
select t.ok((select (payload->>'auto')::boolean and payload->>'brokerage_account_id' = 'b0000000-0000-0000-0000-0000000000b1'
               and payload->>'settlement_account_id' = 'b0000000-0000-0000-0000-0000000000b2'
             from public.pending_items where dedupe_key = 'trade:20261120-k1111'), '機器人：自動帶入證券戶和交割戶');
select t.ok((select not (payload->>'auto')::boolean from public.pending_items where dedupe_key = 'trade:US-70066837'), '機器人：沒有美股證券戶 → 留在待確認');
select set_config('role', 'postgres', false);
select t.ok((select count(*) from public.pending_items where dedupe_key like 'trade:%' and user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0, '機器人：不會寫到別人帳上');
select t.as_user(null);
create temp table t_div as select public.inbox_add_trades('b-token-0123456789-0123456789-0123456789', $j$[
  {"market":"TW","symbol":"00830","side":"dividend","trade_date":"2026-09-22","gross":"120","net":"110","currency":"TWD","order_no":"DIV-1"},
  {"market":"TW","symbol":"00830","side":"dividend","trade_date":"2026-09-22","gross":"120","net":"110","currency":"TWD","order_no":"DIV-1"},
  {"market":"TW","symbol":"00830","side":"dividend","trade_date":"2026-09-23","gross":"5","net":"9","currency":"TWD"},
  {"market":"TW","symbol":"","side":"dividend","trade_date":"2026-09-23","gross":"5","net":"4","currency":"TWD"}
]$j$) as r;
select t.ok((select array_agg(e->>'status' order by n) from t_div, jsonb_array_elements(r->'items') with ordinality as x(e, n))
  = array['queued','duplicate','invalid','invalid'], '機器人股息：資料齊全自動入帳、重送不重複、實拿大於總額或沒代號的拒收');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok((select payload->>'kind' = 'dividend' and (payload->>'gross')::numeric = 120 and (payload->>'net')::numeric = 110
               and payload->>'settlement_account_id' = 'b0000000-0000-0000-0000-0000000000b2'
             from public.pending_items where dedupe_key like 'div:%'), '機器人股息：記下總額、實拿、交割戶');
select set_config('role', 'postgres', false);
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
-- 朋友欠款：交易可以記「誰」
insert into public.transactions (type, account_id, amount, category_id, counterparty) values ('expense','b0000000-0000-0000-0000-00000000000c', 10, 'cb000000-0000-0000-0000-000000000001', '小明');
select t.ok((select count(*) from public.transactions where counterparty = '小明') = 1, '交易可以記對象');
-- 外幣刷卡：原幣金額跟幣別要一起給
insert into public.transactions (type, account_id, amount, category_id, orig_currency, orig_amount) values ('expense','b0000000-0000-0000-0000-00000000000c', 715, 'cb000000-0000-0000-0000-000000000001', 'JPY', 3280);
select t.ok((select count(*) from public.transactions where orig_currency = 'JPY' and orig_amount = 3280) = 1, '交易可以記原本的外幣金額');
select t.throws($$insert into public.transactions (type, account_id, amount, category_id, orig_currency) values ('expense','b0000000-0000-0000-0000-00000000000c', 1, 'cb000000-0000-0000-0000-000000000001', 'JPY')$$, 'orig_check', '只有幣別沒有外幣金額不行');

-- ================= 未登入 =================
select t.as_user(null);
select t.throws($$select count(*) from public.accounts$$, 'permission', '未登入不能讀帳戶');
select t.throws($$select public.delete_my_account()$$, 'permission', '未登入不能呼叫刪帳號');

-- ================= 備份與還原 =================
select set_config('role', 'postgres', false);
create temp table t_backup as select backup.user_checksum('aaaaaaaa-0000-0000-0000-000000000001') as sum_a;
select backup.take_snapshot('manual');
select t.ok((select checksum = md5(data::text) and (counts->>'transactions')::int > 0 from backup.snapshots order by id desc limit 1), '快照：存下全部資料，校驗碼對得上');
select t.throws($$select backup.restore((select data from backup.snapshots order by id desc limit 1), 'aaaaaaaa-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001')$$,
  '已經有交易', '帳號已經有資料時，不加 force 不會覆蓋');
-- 模擬誤刪：交易全刪、帳戶改名
delete from public.transactions where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
update public.accounts set name = name || '（改壞了）' where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.ok(backup.user_checksum('aaaaaaaa-0000-0000-0000-000000000001') <> (select sum_a from t_backup), '誤刪之後資料不一樣了');
select backup.restore_snapshot((select max(id) from backup.snapshots where reason = 'manual'), 'aaaaaaaa-0000-0000-0000-000000000001');
select t.ok(backup.user_checksum('aaaaaaaa-0000-0000-0000-000000000001') = (select sum_a from t_backup), '用快照還原後，資料跟原本完全一樣');
select t.ok((select count(*) from backup.snapshots where reason = 'before_restore') = 1, '覆蓋前自動再存一份快照（還原本身也能復原）');
select t.ok((select count(*) from pg_trigger where tgrelid = 'public.transactions'::regclass and not tgisinternal and tgenabled = 'D') = 0, '還原完觸發器都恢復');
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.ok((public.backup_status()->>'snapshot_at') is not null, '登入的人看得到上次備份時間');
select t.throws($$select count(*) from backup.snapshots$$, 'permission', '一般使用者讀不到快照內容');
select t.throws($$select public.backup_latest()$$, 'permission', '一般使用者不能匯出備份');
select t.throws($$select public.backup_mark_offsite(true, 'x')$$, 'permission', '一般使用者不能改備份紀錄');
select t.as_user(null);
select t.throws($$select public.backup_status()$$, 'permission', '未登入看不到備份狀態');
select t.throws($$select public.restore_my_backup('{}'::jsonb)$$, 'permission', '未登入不能還原');
-- app 內「從備份檔還原」：先改壞，再用備份檔還原自己的帳號
select set_config('role', 'postgres', false);
create temp table t_file as select data from backup.snapshots where reason = 'manual' order by id desc limit 1;
grant select on t_file to authenticated;
delete from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001' and system_key is null and id not in (select category_id from public.transactions where category_id is not null) and id not in (select parent_id from public.categories where parent_id is not null);
update public.transactions set amount = amount + 1 where user_id = 'aaaaaaaa-0000-0000-0000-000000000001';
select t.ok(backup.user_checksum('aaaaaaaa-0000-0000-0000-000000000001') <> (select sum_a from t_backup), 'app 內還原前：資料被改壞了');
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select t.throws($$select public.restore_my_backup('{"tables": {}}'::jsonb)$$, '不是 Mountney', '不是備份檔就拒絕');
select public.restore_my_backup((select data from t_file));
select set_config('role', 'postgres', false);
select t.ok(backup.user_checksum('aaaaaaaa-0000-0000-0000-000000000001') = (select sum_a from t_backup), 'app 內還原：資料跟備份完全一樣');

-- ================= 刪除帳號 =================
select t.as_user('aaaaaaaa-0000-0000-0000-000000000001');
select public.delete_my_account();
select set_config('role', 'postgres', false);
select t.ok(not exists (select 1 from auth.users where id = 'aaaaaaaa-0000-0000-0000-000000000001'), '刪帳號：使用者被刪除');
select t.ok((select count(*) from public.transactions where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
        and (select count(*) from public.accounts where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
        and (select count(*) from public.categories where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
        and (select count(*) from public.stock_trades where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0
        and (select count(*) from public.pending_items where user_id = 'aaaaaaaa-0000-0000-0000-000000000001') = 0,
  '刪帳號：所有資料一起刪掉（含系統帳戶、系統分類）');
select t.ok((select count(*) from public.accounts where user_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 4, '刪帳號不影響其他人');


-- ================= 異地還原：帳號刪掉後，用快照還原到一個新帳號（模擬新的 Supabase 專案重新註冊） =================
insert into auth.users values ('cccccccc-0000-0000-0000-000000000003', 'c@test');
select t.throws($$select backup.restore((select data from backup.snapshots where reason = 'manual' order by id desc limit 1), 'dddddddd-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000003')$$,
  '沒有使用者', '備份裡沒有的使用者不能還原');
select backup.restore((select data from backup.snapshots where reason = 'manual' order by id desc limit 1),
  'aaaaaaaa-0000-0000-0000-000000000001', 'cccccccc-0000-0000-0000-000000000003');
select t.ok(backup.user_checksum('cccccccc-0000-0000-0000-000000000003') = (select sum_a from t_backup), '還原到新帳號：每張表的筆數和內容都跟原本一樣');

-- ================= 端對端加密 =================
-- b 設定鑰匙 → 加密帳號；明文寫入會被擋
select t.ok(public.e2ee_mode('bbbbbbbb-0000-0000-0000-000000000002') = 'unset', '加密：還沒用過新版是 unset');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
create temp table t_k (k text);
grant all on t_k to authenticated;
insert into t_k select public.e2ee_key()->>'key';
select t.ok((public.e2ee_key()->>'legacy')::int > 0, '加密：還沒轉換的舊資料數得出來');
select t.ok(length(decode((select k from t_k), 'base64')) = 32, '加密：拿到 32 bytes 的鑰匙');
select t.ok((public.e2ee_key()->>'key') = (select k from t_k), '加密：同一個人每次拿到一樣的鑰匙');
select t.ok(public.e2ee_mode('bbbbbbbb-0000-0000-0000-000000000002') = 'encrypted', '加密：拿過鑰匙就是 encrypted');
select t.throws($$insert into public.e2ee_exempt (user_id) values ('bbbbbbbb-0000-0000-0000-000000000002')$$, 'permission|policy|denied', '加密：使用者不能把自己加進不加密名單');
select t.throws($$insert into public.transactions (type, account_id, category_id, amount, fx_rate, note)
  select 'expense', a.id, c.id, 120, 1, '午餐' from public.accounts a, public.categories c
   where a.user_id = auth.uid() and a.type = 'cash' and c.user_id = auth.uid() and c.kind = 'expense' limit 1$$, '要先加密', '加密：明文交易被擋');
insert into public.transactions (type, account_id, category_id, amount, fx_rate, note, enc)
  select 'expense', a.id, c.id, 0, 1, '', 'v1.xxx' from public.accounts a, public.categories c
   where a.user_id = auth.uid() and a.type = 'cash' and c.user_id = auth.uid() and c.kind = 'expense' limit 1;
select t.ok((select count(*) from public.transactions where enc = 'v1.xxx') = 1, '加密：佔位值＋enc 可以寫入');
select t.throws($$update public.transactions set note = '偷看' where enc = 'v1.xxx'$$, '要先加密', '加密：改成明文被擋');
select t.throws($$insert into public.accounts (name, type, currency, enc) values ('玉山', 'bank', 'TWD', 'v1.x')$$, '要先加密', '加密：帳戶名稱明文被擋');
select t.throws($$insert into public.accounts (name, type, currency, opening_balance, icon, enc) values ('~abcdefghik', 'bank', 'TWD', 0, 'bus', 'v1.x')$$, '要先加密', '加密：圖示明文被擋');
insert into public.accounts (name, type, currency, opening_balance, enc) values ('~abcdefghij', 'bank', 'TWD', 0, 'v1.x');
select t.ok(exists (select 1 from public.accounts where name = '~abcdefghij'), '加密：帳戶佔位名稱可以寫入');
select t.throws($$update public.profiles set settings = '{"theme":"girly"}' where user_id = auth.uid()$$, '要先加密', '加密：明文設定被擋');
update public.profiles set settings = '{}', enc = 'v1.s' where user_id = auth.uid();
select t.ok((select enc from public.profiles where user_id = auth.uid()) = 'v1.s', '加密：設定加密後可以寫入');
select set_config('role', 'postgres', false);
-- a 看不到 b 的鑰匙
insert into auth.users values ('eeeeeeee-0000-0000-0000-000000000005', 'e@test');
select t.as_user('eeeeeeee-0000-0000-0000-000000000005');
select t.ok((public.e2ee_key()->>'key') <> (select k from t_k), '加密：每個人的鑰匙不一樣');
select t.ok((select count(*) from public.e2ee_users) = 1, '加密：只看得到自己是不是加密帳號');
select t.ok(public.track_symbols('[{"market":"TW","symbol":"0050"},{"market":"XX","symbol":"A"}]') = 1, '加密：回報要抓股價的代號（不合法的略過）');
select set_config('role', 'postgres', false);
select t.ok(exists (select 1 from public.tracked_symbols where market = 'TW' and symbol = '0050'), '加密：tracked_symbols 有寫進去');

-- 捷徑記帳和刷卡推播：加密帳號一律進待確認，處理完原文清掉
insert into public.inbox_tokens (user_id, token_hash, label) values ('bbbbbbbb-0000-0000-0000-000000000002', encode(extensions.digest('e2ee-token-0123456789-0123456789-xx', 'sha256'), 'hex'), 't');
select set_config('role', 'anon', false);
select t.ok((public.inbox_add('e2ee-token-0123456789-0123456789-xx', '{"amount":"88","category":"飲食","note":"便當"}'))->>'status' = 'pending', '加密：捷徑記帳進待確認，不直接寫交易');
select set_config('role', 'postgres', false);
select t.ok(not exists (select 1 from public.transactions where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and note = '便當'), '加密：伺服器沒有寫明文交易');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
update public.pending_items set status = 'skipped' where source = 'shortcut' and payload->>'note' = '便當';
select set_config('role', 'postgres', false);
select t.ok((select payload from public.pending_items where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and source = 'shortcut' order by created_at desc limit 1) = '{}'::jsonb, '加密：待確認處理完原文清掉');
insert into public.recurring_rules (user_id, name, type, account_id, category_id, amount, note, interval_unit, start_date, enc)
  select 'bbbbbbbb-0000-0000-0000-000000000002', '~recurrin01', 'expense', a.id, c.id, 0, '', 'month', '2026-01-01', 'v1.r'
    from public.accounts a, public.categories c
   where a.user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and a.type = 'cash' and c.user_id = a.user_id and c.kind = 'expense' limit 1;
select t.throws($$insert into public.pending_items (user_id, source, recurring_id, occurrence_index, due_date, payload)
  select 'bbbbbbbb-0000-0000-0000-000000000002', 'recurring', r.id, 99, '2027-01-01', '{"amount":1}' from public.recurring_rules r where r.name = '~recurrin01'$$, '要先加密', '加密：app 產生的待確認要加密');
insert into public.pending_items (user_id, source, recurring_id, occurrence_index, due_date, payload, enc)
  select 'bbbbbbbb-0000-0000-0000-000000000002', 'recurring', r.id, 99, '2027-01-01', '{}', 'v1.p' from public.recurring_rules r where r.name = '~recurrin01';
select t.ok(exists (select 1 from public.pending_items where enc = 'v1.p'), '加密：加密的待確認可以寫入');

-- 放著不處理的待確認：30 天後自動略過、清掉原文
insert into public.pending_items (user_id, source, due_date, dedupe_key, payload, created_at)
values ('bbbbbbbb-0000-0000-0000-000000000002', 'card', '2026-01-01', 'card:old-test', '{"amount":5,"merchant":"舊店"}', now() - interval '40 days');
select t.ok(public.e2ee_purge_pending() >= 1, '加密：清掉 30 天前的待確認');
select t.ok((select status::text || payload::text from public.pending_items where dedupe_key = 'card:old-test') = 'skipped{}', '加密：過期待確認改成略過、原文清空');

-- 不加密名單：有鑰匙也照樣可以寫明文
insert into public.e2ee_exempt (user_id) values ('eeeeeeee-0000-0000-0000-000000000005');
select t.ok(public.e2ee_mode('eeeeeeee-0000-0000-0000-000000000005') = 'exempt', '加密：不加密名單優先');
select t.as_user('eeeeeeee-0000-0000-0000-000000000005');
select t.ok((public.e2ee_key()->>'exempt')::boolean and public.e2ee_key()->>'key' is null, '加密：不加密的帳號拿不到鑰匙');
insert into public.accounts (name, type, currency) values ('現金', 'cash', 'TWD');
select t.ok(exists (select 1 from public.accounts where name = '現金' and user_id = auth.uid()), '加密：不加密的帳號照常寫明文');
select set_config('role', 'postgres', false);

-- 備份帶走鑰匙
select backup.take_snapshot('manual');
select t.ok((select jsonb_array_length(data->'tables'->'e2ee_users') from backup.snapshots order by id desc limit 1) >= 1, '加密：快照裡有 e2ee_users');
select t.ok(length(decode(public.backup_latest()->'data'->>'e2ee_master', 'base64')) = 32, '加密：異地備份帶著總鑰匙');
delete from public.e2ee_users where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
select t.ok(public.e2ee_mode('bbbbbbbb-0000-0000-0000-000000000002') = 'unset', '加密：標記被刪掉');
select backup.restore((select data from backup.snapshots where reason = 'manual' order by id desc limit 1), 'bbbbbbbb-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000002', true);
select t.ok(public.e2ee_mode('bbbbbbbb-0000-0000-0000-000000000002') = 'encrypted'
        and (select count(*) from public.transactions where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and enc = 'v1.xxx') = 1, '加密：從快照還原後加密標記和資料都在');

-- 共用分帳本
select t.as_user(null);
select t.throws($q$select public.split_create(repeat('a', 64), 'v1.book')$q$, 'permission|登入', '分帳本：訪客不能建新帳本');
select t.throws($q$select * from public.split_rows$q$, 'permission', '分帳本：不能直接讀資料表');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select public.split_create(repeat('a', 64), 'v1.book');
select t.throws($q$select public.split_create('abc', 'v1.x')$q$, 'check', '分帳本：lookup 格式不對擋掉');
select t.as_user(null);
select public.split_put(repeat('a', 64), '11111111-1111-1111-1111-111111111111', 'person', 'v1.p1');
select public.split_put(repeat('a', 64), '22222222-2222-2222-2222-222222222222', 'item', 'v1.i1');
select t.ok(jsonb_array_length(public.split_get(repeat('a', 64))->'rows') = 2, '分帳本：訪客知道連結就能記、能讀');
select t.ok(public.split_get(repeat('b', 64)) is null, '分帳本：不知道連結讀不到');
select t.throws($q$select public.split_put(repeat('b', 64), gen_random_uuid(), 'item', 'v1.x')$q$, '找不到', '分帳本：不存在的帳本不能寫');
select t.throws($q$select public.split_put(repeat('a', 64), '11111111-1111-1111-1111-111111111111', 'item', 'v1.x')$q$, '類型', '分帳本：不能把人改成花費');
select public.split_put(repeat('a', 64), '22222222-2222-2222-2222-222222222222', 'item', 'v1.i2', true);
select t.ok((select (r->>'deleted')::boolean from jsonb_array_elements(public.split_get(repeat('a', 64))->'rows') r where r->>'id' = '22222222-2222-2222-2222-222222222222'), '分帳本：刪除是標記');
select t.ok(jsonb_array_length(public.split_get(repeat('a', 64), now() - interval '1 hour')->'rows') = 2
        and jsonb_array_length(public.split_get(repeat('a', 64), now() + interval '1 hour')->'rows') = 0, '分帳本：只拿之後改過的');
select public.split_rename(repeat('a', 64), 'v1.book2');
select t.ok(public.split_get(repeat('a', 64))->>'enc' = 'v1.book2', '分帳本：改名');
select t.ok(public.split_rate('usd', '2026-12-01') = 32.1, '分帳本：訪客查得到匯率');
select set_config('role', 'postgres', false);

-- ================= 備份與資安（2026-12-22） =================
select t.ok((select count(*) from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public') = 0, '資安：未登入對任何資料表都沒有權限');
select t.ok((select count(*) from information_schema.role_table_grants where grantee = 'authenticated' and table_schema = 'public' and privilege_type = 'TRUNCATE') = 0, '資安：使用者不能清空資料表');
create table public.zz_new (a int); 
select t.ok(not has_table_privilege('anon', 'public.zz_new', 'select') and not has_table_privilege('authenticated', 'public.zz_new', 'select'), '資安：新的資料表預設不開放');
drop table public.zz_new;
select t.ok((select passphrase ~ '^([0-9A-F]{4}-){7}[0-9A-F]{4}$' and saved_at is null from private.backup_secret), '備份：密碼自動產生');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.ok(public.my_backup_secret() is null, '備份：一般使用者拿不到備份密碼');
select t.throws($$select public.my_backup_secret_saved('0000')$$, '沒有權限', '備份：一般使用者不能標記抄好了');
select t.throws($$select public.backup_secret()$$, 'permission', '備份：一般使用者不能直接讀');
select t.ok(not (public.backup_status() ? 'offsite_last'), '備份：一般使用者看不到異地備份的路徑和錯誤');
select t.as_user('eeeeeeee-0000-0000-0000-000000000005');
select t.ok(length(public.my_backup_secret()->>'pass') = 39 and (public.backup_status()->>'admin')::boolean, '備份：管理者看得到密碼');
select t.throws($$select public.my_backup_secret_saved('zzzz')$$, '最後一組不對', '備份：最後一組打錯不算抄好');
select public.my_backup_secret_saved(right(public.my_backup_secret()->>'pass', 4));
select t.ok((public.my_backup_secret()->>'saved')::boolean, '備份：打對就標記抄好了');

select set_config('role', 'postgres', false);
select backup.run_forget();
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select public.e2ee_key();
select set_config('role', 'postgres', false);
select backup.take_snapshot('daily');
select t.ok((select jsonb_array_length(data->'users') from backup.snapshots order by id desc limit 1) >= 3, '備份：整份快照帶著 id 和 Email（重建帳號用）');

-- 還原：只存自己的快照、一天 5 次、加密帳號不收原文
select t.ok((select count(*) from backup.snapshots s where s.reason = 'before_restore' and exists (select 1 from jsonb_array_elements(s.data->'tables'->'accounts') e where e->>'user_id' <> s.user_id::text)) = 0, '還原前的快照只有自己的資料');
create temp table t_plain as select jsonb_build_object('tables', jsonb_build_object('transactions', '[]'::jsonb, 'accounts', jsonb_build_array(jsonb_build_object('user_id', 'bbbbbbbb-0000-0000-0000-000000000002', 'name', '明文')))) d;
grant select on t_plain to authenticated;
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.throws($$select public.restore_my_backup((select d from t_plain), 'bbbbbbbb-0000-0000-0000-000000000002')$$, '先更新 app', '還原：加密帳號的原文不會進資料庫');
select set_config('role', 'postgres', false);
insert into backup.snapshots (reason, counts, checksum, data, user_id) select 'before_restore', '{}', '', '{}', 'bbbbbbbb-0000-0000-0000-000000000002' from generate_series(1, 5);
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');
select t.throws($$select public.restore_my_backup((select d from t_plain))$$, '太多次', '還原：一天最多 5 次');

-- 手機只抓有變動的：核對碼只算自己的，跟自己加總一致
select t.ok((public.txn_stamp()->>'n')::int = (select count(*) from public.transactions)
        and public.txn_stamp()->>'s' = (select coalesce(sum((extract(epoch from updated_at) * 1000000)::bigint), 0)::text from public.transactions), '同步：核對碼');
select set_config('role', 'postgres', false);
select t.ok(not has_function_privilege('anon', 'public.txn_stamp()', 'execute'), '同步：沒登入不能用');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');

-- ================= 手機通知、錯誤回報（2026-12-24） =================
select t.ok(public.push_get()->>'key' is null and (public.push_get()->>'daily')::boolean, '通知：還沒開也讀得到預設值');
select t.throws($$select public.push_on('https://evil.example.com/x', repeat('a', 87), repeat('b', 22))$$, 'check', '通知：不收奇怪的網址');
select t.throws($$select public.push_on('https://web.push.apple.com.evil.example/x', repeat('a', 87), repeat('b', 22))$$, 'check', '通知：假的蘋果網址也不收');
select public.push_on('https://web.push.apple.com/abc', repeat('a', 87), repeat('b', 22));
select t.throws($$select * from public.push_subs$$, 'permission', '通知：資料表不能直接讀');
select t.throws($$select public.push_take()$$, 'permission', '通知：使用者不能叫出名單');
select t.throws($$select public.push_keys()$$, 'permission', '通知：使用者拿不到鑰匙');
select t.throws($$select public.call_push()$$, 'permission', '通知：使用者不能自己亂發');
select public.push_sync(jsonb_build_object('bill_days', jsonb_build_array('2031-01-05'), 'books', jsonb_build_array(repeat('a', 64), 'bad'), 'daily', false));
select set_config('role', 'postgres', false);
select t.ok((select cardinality(books) = 1 and not daily and bills from public.push_prefs where user_id = 'bbbbbbbb-0000-0000-0000-000000000002'), '通知：設定存進去，沒給的不動');
select t.ok(public.push_take('2031-01-04') = '[]', '通知：沒事不吵');
select t.ok((public.push_take('2031-01-05')->0->'msg') = '{"bill":true,"d":"2031-01-05"}', '通知：帳單只說有，沒有名稱');
select t.ok(public.push_take('2031-01-05') = '[]', '通知：一天最多一則');
insert into public.split_books (lookup, enc) values (repeat('a', 64), 'x') on conflict do nothing;
insert into public.split_rows (lookup, id, kind, enc, created_at) values (repeat('a', 64), gen_random_uuid(), 'item', 'x', now() + interval '1 minute'), (repeat('a', 64), gen_random_uuid(), 'person', 'x', now() + interval '1 minute'), (repeat('a', 64), gen_random_uuid(), 'item', 'x', now() - interval '1 day');
select t.ok(public.push_take('2031-01-06')->0->'msg'->'trips' = jsonb_build_object(repeat('a', 64), 1), '通知：分帳只算上次打開之後新的');
delete from public.split_books where lookup = repeat('a', 64);
update public.push_prefs set daily = true, bill_days = '{}' where user_id = 'bbbbbbbb-0000-0000-0000-000000000002';
create temp table t_last as select (max(created_at) at time zone 'Asia/Taipei')::date d from public.transactions where user_id = 'bbbbbbbb-0000-0000-0000-000000000002' and source not in ('recurring', 'dividend');
select t.ok((select case when d is null then public.push_take('2031-01-07') = '[]' else public.push_take(d) = '[]' and (public.push_take(d + 1)->0->'msg'->>'none')::boolean and public.push_take(d + 4) = '[]' end from t_last), '通知：今天沒記才提醒，三天沒記就停');
select t.as_user('eeeeeeee-0000-0000-0000-000000000005');
select public.push_off('https://web.push.apple.com/abc');
select set_config('role', 'postgres', false);
select t.ok((select count(*) from public.push_subs) = 1, '通知：不能關別人的');
select t.as_user('eeeeeeee-0000-0000-0000-000000000005');
select public.push_on('https://web.push.apple.com/abc', repeat('a', 87), repeat('b', 22));
select set_config('role', 'postgres', false);
select t.ok((select user_id = 'eeeeeeee-0000-0000-0000-000000000005' from public.push_subs), '通知：同一台換人登入，只通知新的人');
select t.ok(has_function_privilege('anon', 'public.report_error(text,text,text,text)', 'execute') and not has_function_privilege('anon', 'public.push_get()', 'execute'), '通知：沒登入只能回報錯誤');
select public.report_error('bills', 'TypeError', 'main-abc.js:1:2', 'iOS 26.4'); select public.report_error('bills', 'TypeError', 'main-abc.js:1:2', 'iOS 26.4');
select public.report_error('bills', '午餐 120', '', ''); select public.report_error('bills', 'Error', '午餐 120 元', '');
select t.ok((select count(*) = 1 and max(n) = 2 from private.client_errors), '錯誤回報：同一種只加次數，有中文內容的不收');
select t.ok((public.push_take('2031-02-01')->0->'msg'->>'err')::int = 1, '錯誤回報：管理者會收到');
select t.ok((public.push_keys('p1', 's1')->>'pub') = 'p1' and (public.push_keys('p2', 's2')->>'pub') = 'p1', '通知：鑰匙只存第一次');
select t.as_user('bbbbbbbb-0000-0000-0000-000000000002');

-- 刪帳號：快照裡也清掉，別人的不動
select public.delete_my_account();
select set_config('role', 'postgres', false);
create temp table t_other as select count(*) n from backup.snapshots s, jsonb_array_elements(s.data->'tables'->'transactions') e where e->>'user_id' <> 'bbbbbbbb-0000-0000-0000-000000000002';
select t.ok(backup.run_forget() = 1, '刪帳號：排程會處理');
select t.ok(not exists (select 1 from backup.snapshots where data::text like '%bbbbbbbb-0000-0000-0000-000000000002%'), '刪帳號：快照裡完全找不到這個人');
select t.ok((select bool_and(checksum = md5(data::text)) from backup.snapshots where checksum <> ''), '清過的快照校驗碼有更新');
select t.ok((select count(*) from backup.snapshots s, jsonb_array_elements(s.data->'tables'->'transactions') e) = (select n from t_other), '刪帳號：別人的備份沒被動到');

-- ================= 公開試用 =================
-- 註冊：沒有邀請碼進不來；邀請碼不會留在帳號裡；滿了、關了都進不來
alter table auth.users enable trigger mountney_check_signup;
create temp table t_code as select code from private.signup; grant select on t_code to anon, authenticated;
select t.throws($$insert into auth.users (id, email) values ('dddddddd-0000-0000-0000-000000000011', 'x@test')$$, 'signup_closed', '註冊：沒有邀請碼不行');
select t.throws($$insert into auth.users (id, email, raw_user_meta_data) values ('dddddddd-0000-0000-0000-000000000011', 'x@test', '{"invite":"wrong"}')$$, 'signup_closed', '註冊：亂猜邀請碼不行');
select t.throws($$insert into auth.users (id, email, raw_user_meta_data) values ('dddddddd-0000-0000-0000-000000000011', 'x@test', null)$$, 'signup_closed', '註冊：沒有附資料也不行');
insert into auth.users (id, email, raw_user_meta_data) select 'dddddddd-0000-0000-0000-000000000012', 'y@test', jsonb_build_object('invite', code, 'x', 1) from t_code;
select t.ok((select raw_user_meta_data from auth.users where email = 'y@test') = '{"x":1}', '註冊：有邀請碼可以，用完不留著');
select t.as_user(null);
select t.ok((select public.signup_ok(code) from t_code) and not public.signup_ok('wrong') and not coalesce(public.signup_ok(null), false), '邀請碼：先查能不能用');
select t.throws($$select public.signup_code()$$, 'permission denied', '邀請碼：沒登入拿不到');
select t.throws($$select * from private.trial$$, 'permission denied', '統計：讀不到');
select t.throws($$select * from private.feedback$$, 'permission denied', '意見：讀不到');
select public.trial_ping('11111111-0000-4000-8000-000000000001', false, 0, false, 'ios');
select public.trial_ping('11111111-0000-4000-8000-000000000001', true, 3, true, '<script>', true);
select public.trial_ping('11111111-0000-4000-8000-000000000002', true, -5, null, 'android');
select public.trial_ping(null, true, 1, true, 'ios');
select public.send_feedback('  倉鼠很可愛  ', 'v1 ios');
select t.throws($$select public.send_feedback(repeat('a', 2001))$$, '太短或太長', '意見：太長不收');
select t.throws($$select public.send_feedback(' ')$$, '太短或太長', '意見：空的不收');
select t.ok((select count(*) from public.fx_latest()) <= 40 and has_function_privilege('anon', 'public.fx_latest()', 'execute') and not has_table_privilege('anon', 'public.fx_rates', 'select'), '匯率：沒登入只拿得到最新的');
select t.as_user('dddddddd-0000-0000-0000-000000000012');
select t.ok(public.signup_code() is null, '邀請碼：一般使用者拿不到');
select t.throws($$select public.signup_code_renew()$$, '沒有權限', '邀請碼：一般使用者不能換');
select set_config('role', 'postgres', false);
select t.ok((select count(*) = 2 from private.trial) and (select rec_days = 1 and open_days = 1 and app and want and n = 3 and os = 'ios' from private.trial where id = '11111111-0000-4000-8000-000000000001')
  and (select n = 0 and os = 'android' from private.trial where id = '11111111-0000-4000-8000-000000000002'), '統計：一支手機一列，怪的值會修正');
update private.trial set first_day = first_day - 22, rec_days = 1 where id = '11111111-0000-4000-8000-000000000001';
select t.as_user(null);
select public.trial_ping('11111111-0000-4000-8000-000000000001', true, 9, false, 'ios');
select set_config('role', 'postgres', false);
select t.ok((select sum(week4) = 1 and sum(people) = 2 and sum(want_app) = 0 from private.trial_weeks), '統計：第 4 週還在記的算得出來');
update private.trial set first_day = first_day - 100 where id = '11111111-0000-4000-8000-000000000001';
select t.as_user(null);
select public.trial_ping('11111111-0000-4000-8000-000000000001', true, 9, false, 'ios');
select set_config('role', 'postgres', false);
select t.ok((select last_day - first_day > 100 from private.trial where id = '11111111-0000-4000-8000-000000000001'), '統計：超過 62 天不會出錯');
insert into private.trial (id, first_day, last_day) select gen_random_uuid(), current_date, current_date from generate_series(1, 4998);
select t.as_user(null);
select public.trial_ping('11111111-0000-4000-8000-000000000003', true, 1, true, 'ios');
select set_config('role', 'postgres', false);
select t.ok((select count(*) = 5000 from private.trial), '統計：塞滿就不再收新的');
insert into private.feedback (body) select 'spam' from generate_series(1, 200);
select t.throws($$select public.send_feedback('再一個')$$, '太多意見', '意見：一天有上限');
update private.signup set max_users = (select count(*) from auth.users);
select t.throws($$insert into auth.users (id, email, raw_user_meta_data) select 'dddddddd-0000-0000-0000-000000000013', 'z@test', jsonb_build_object('invite', code) from t_code$$, 'signup_closed', '註冊：滿了進不來');
update private.signup set max_users = 30, open = false;
select t.throws($$insert into auth.users (id, email, raw_user_meta_data) select 'dddddddd-0000-0000-0000-000000000013', 'z@test', jsonb_build_object('invite', code) from t_code$$, 'signup_closed', '註冊：關掉進不來');
update auth.users set email = 'y2@test' where email = 'y@test';
select t.ok((select count(*) = 1 from auth.users where email = 'y2@test'), '註冊：關掉不影響已經有帳號的人');

do $$ begin
  if coalesce(current_setting('t.fail', true), '') <> '' then
    raise exception '失敗的測試：%', current_setting('t.fail');
  end if;
  raise notice '全部 % 項通過', current_setting('t.n');
end $$;
