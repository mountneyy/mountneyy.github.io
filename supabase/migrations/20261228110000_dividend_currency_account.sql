-- 券商寄來的外幣股利：交割戶幣別不同時，改進同幣別的銀行帳戶（沒有就照舊換算進交割戶）
do $do$
declare
  v_def text := pg_get_functiondef('public.inbox_add_trades(text,jsonb)'::regprocedure);
  v_old text := $a$      end if;
      v_auto := v_brk is not null and v_settle is not null;
$a$;
  v_new text := $b$      end if;
      -- 外幣股利：交割戶幣別不同時，改進同幣別的銀行帳戶（沒有就照舊換算進交割戶）
      if v_cur <> 'TWD' and not exists (select 1 from public.accounts a where a.id = v_settle and a.user_id = uid and a.currency = v_cur) then
        v_settle := coalesce((select a.id from public.accounts a
          where a.user_id = uid and a.type = 'bank' and not a.hidden and a.currency = v_cur
          order by a.sort_order, a.created_at limit 1), v_settle);
      end if;
      v_auto := v_brk is not null and v_settle is not null;
$b$;
begin
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then raise exception '找不到要改的地方'; end if;
  execute replace(v_def, v_old, v_new);
end $do$;
