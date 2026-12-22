-- 手機只抓有變動的交易：用「筆數＋更新時間加總」核對手機那份跟資料庫一不一樣，不一樣才整份重抓。
create or replace function public.txn_stamp() returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('n', count(*), 's', coalesce(sum((extract(epoch from updated_at) * 1000000)::bigint), 0)::text)
  from public.transactions where user_id = (select auth.uid());
$$;
revoke all on function public.txn_stamp() from public, anon;
grant execute on function public.txn_stamp() to authenticated;

create index if not exists transactions_user_updated on public.transactions (user_id, updated_at);

-- 刪除交易時資料庫要檢查有沒有別的列指著它；沒有索引的話每刪一筆就掃一次整張表（還原備份、刪帳號時會很慢）
create index if not exists transactions_pending on public.transactions (pending_item_id) where pending_item_id is not null;
create index if not exists stock_trades_settle_txn on public.stock_trades (settlement_txn_id) where settlement_txn_id is not null;
create index if not exists stock_trades_pnl_txn on public.stock_trades (pnl_txn_id) where pnl_txn_id is not null;
create index if not exists stock_trades_pending on public.stock_trades (pending_item_id) where pending_item_id is not null;
create index if not exists dividends_txn on public.dividends (transaction_id);
create index if not exists pending_items_recurring on public.pending_items (recurring_id) where recurring_id is not null;
create index if not exists categories_parent on public.categories (parent_id) where parent_id is not null;
