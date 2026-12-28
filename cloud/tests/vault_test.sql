\set ON_ERROR_STOP 1
create temp table t_n (n int); insert into t_n values (0); grant all on t_n to anon, service_role;
create function pg_temp.ok(c boolean, m text) returns void language plpgsql as $$ begin update t_n set n = n + 1; if c is not true then raise exception '沒過：%', m; end if; raise notice 'ok %  - %', (select n from t_n), m; end $$;
create function pg_temp.err(q text, want text, m text) returns void language plpgsql as $$ declare e text; begin begin execute q; exception when others then e := sqlerrm; end; perform pg_temp.ok(e is not null and e ~ want, m || ' [' || coalesce(e, '沒有錯誤') || ']'); end $$;
\set A '''0123456789abcdef0123456789abcdef'''
\set AK '''1111111111111111111111111111111111111111111111111111111111111111'''
\set B '''ffffffffffffffffffffffffffffffff'''
\set BK '''2222222222222222222222222222222222222222222222222222222222222222'''
\set S '''abababababababababababababababababababababababababababababababab'''
select set_config('request.headers', '{"cf-connecting-ip":"1.2.3.4"}', false);
set role anon;
select pg_temp.ok(public.vault_put(:A, :AK, 0, 'aGVsbG8=') = '{"rev":1}', '第一次存');
select pg_temp.ok(public.vault_get(:A, :AK, 0) = '{"rev":1,"data":"aGVsbG8="}', '拿得回來');
select pg_temp.ok(public.vault_get(:A, :AK, 1) = '{"rev":1}', '版本一樣就不傳內容');
select pg_temp.ok(public.vault_get(:A, :BK, 0) = '{"gone":true}' and public.vault_info(:A, :BK) = '{"gone":true}' and public.vault_get(:B, :AK, 0) = '{"gone":true}', '鑰匙不對看不到，也分不出有沒有這份');
select pg_temp.err(format('select public.vault_put(%L, %L, 1, %L)', :A, :BK, 'eA=='), '沒有權限', '鑰匙不對不能改');
select pg_temp.ok(public.vault_put(:A, :AK, 1, 'd29ybGQ=') = '{"rev":2}', '更新');
select pg_temp.ok(public.vault_put(:A, :AK, 1, 'eA==') = '{"conflict":true,"rev":2}', '別台先存過：回衝突，不會蓋掉');
select pg_temp.ok(public.vault_get(:A, :AK, 0)->>'data' = 'd29ybGQ=', '衝突那次沒有改到');
select pg_temp.ok(public.vault_put(:A, :AK, 0, 'eA==')->>'conflict' = 'true', '已經有了又當第一次存：衝突');
select pg_temp.ok(public.vault_put(:B, :BK, 5, 'eA==') = '{"gone":true}', '別台刪掉了：不會自己長回來');
select pg_temp.err(format('select public.vault_put(%L, %L, 2, %L)', :A, :AK, repeat('A', 4000104)), '過大', '太大');
select pg_temp.err(format('select public.vault_put(%L, %L, 2, %L)', :A, :AK, '***'), '格式', '內容格式不對');
select pg_temp.err(format('select public.vault_put(%L, %L, 0, %L)', 'x''; drop', :AK, 'eA=='), '格式', 'id 格式不對');
select pg_temp.err('select * from private.vaults', 'permission denied', '碰不到資料表');
select pg_temp.err('select private.secret()', 'permission denied', '碰不到總鑰匙');
select pg_temp.err('select public.mail_new(''a@b.co'', ''1'')', 'permission denied', '一般人不能產生驗證碼');
reset role;
-- 每天留一份
do $$ begin
  for i in reverse 6..1 loop
    update private.vaults set updated_at = now() - make_interval(days => i) where id = '0123456789abcdef0123456789abcdef';
    perform public.vault_put('0123456789abcdef0123456789abcdef', repeat('1', 64), (select rev from private.vaults where id = '0123456789abcdef0123456789abcdef'), encode(convert_to('v' || i, 'UTF8'), 'base64'));
  end loop;
end $$;
set role anon;
select pg_temp.ok(jsonb_array_length(public.vault_info(:A, :AK)->'days') = 3, '之前的版本最多留 3 天');
select pg_temp.ok(convert_from(decode(public.vault_day(:A, :AK, private_day), 'base64'), 'UTF8') = 'v2', '拿得到昨天的版本') from (select (now() at time zone 'Asia/Taipei')::date - 1 private_day) x;
select pg_temp.ok(public.vault_day(:A, :BK, current_date - 1) is null, '別人拿不到之前的版本');
reset role;
-- Email
create temp table t_c (c text); grant all on t_c to anon, service_role;
set role service_role;
insert into t_c select public.mail_new(' Me@Example.com ', '9.9.9.9')->>'code';
select pg_temp.ok((select c ~ '^\d{6}$' from t_c), '驗證碼是 6 位數');
select pg_temp.ok(public.mail_new('me@example.com', '9.9.9.9')->>'error' ~ '稍候', '一分鐘內不能一直寄');
select pg_temp.ok(public.mail_new('not-an-email', '9')->>'error' ~ '格式' and public.mail_new('a@b.co,c@d.co', '9')->>'error' ~ '格式', 'Email 格式');
reset role; set role anon;
select pg_temp.ok(public.mail_open('me@example.com', (select c from t_c)) = '{"none":true}', '沒連過的 Email：對了但沒有帳本');
select pg_temp.ok(public.mail_link('me@example.com', '000000x', :A, :AK, :S) = '{"wrong":true}', '驗證碼不對');
select pg_temp.ok(public.mail_link('me@example.com', (select c from t_c), :A, :BK, :S) = '{"gone":true}', '不是自己的帳本不能連');
select pg_temp.ok(public.mail_link('ME@example.com', (select c from t_c), :A, :AK, :S) = '{"ok":true}', '連結 Email');
select pg_temp.ok((public.vault_info(:A, :AK)->>'mail')::boolean, '帳號頁看得到有連結');
select pg_temp.ok(public.mail_open('me@example.com', (select c from t_c)) = '{"wrong":true}', '驗證碼只能用一次');
reset role;
select pg_temp.ok((select key::text !~ 'abababab' and mail::text !~ 'example' from private.mail_keys), 'Email 和鑰匙都不是明文');
update private.mail_codes set at = now() - interval '1 hour'; truncate t_c;
insert into t_c select public.mail_new('me@example.com', '9.9.9.9')->>'code';
set role anon;
select pg_temp.ok(public.mail_open('me@example.com', (select c from t_c))->>'key' = :S, '用 Email 登入拿回鑰匙');
select public.vault_put(:B, :BK, 0, 'eA==');
reset role; update private.mail_codes set at = now() - interval '1 hour'; truncate t_c; insert into t_c select public.mail_new('me@example.com', '9.9.9.9')->>'code'; set role anon;
select pg_temp.ok(public.mail_link('me@example.com', (select c from t_c), :B, :BK, :S) = '{"taken":true}', '這個 Email 已經有另一份帳本');
select pg_temp.ok(public.mail_open('me@example.com', (select c from t_c))->>'key' = :S, '同一個驗證碼可以改成登入那一份');
reset role; update private.mail_codes set at = now() - interval '1 hour'; truncate t_c; insert into t_c select public.mail_new('me@example.com', '9.9.9.9')->>'code'; set role anon;
do $$ begin for i in 1..5 loop perform public.mail_open('me@example.com', 'bad'); end loop; end $$;
select pg_temp.ok(public.mail_open('me@example.com', (select c from t_c)) = '{"wrong":true}', '錯 5 次就作廢');
reset role; insert into t_c select public.mail_new('late@example.com', '9')->>'code'; update private.mail_codes set at = now() - interval '11 minutes'; set role anon;
select pg_temp.ok(public.mail_open('late@example.com', (select max(c) from t_c)) = '{"wrong":true}', '10 分鐘後失效');
select public.mail_unlink(:A, :BK); select pg_temp.ok((public.vault_info(:A, :AK)->>'mail')::boolean, '別人不能解除連結');
select public.mail_unlink(:A, :AK); select pg_temp.ok(not (public.vault_info(:A, :AK)->>'mail')::boolean, '解除連結');
reset role;
do $$ begin for i in 1..12 loop update private.mail_codes set at = now() - interval '1 hour'; perform public.mail_new('spam@example.com', '8'); end loop; end $$;
update private.mail_codes set at = now() - interval '1 hour';
select pg_temp.ok(public.mail_new('spam@example.com', '8')->>'error' ~ '次數過多', '同一個 Email 一天有上限');
-- 新帳本的限制
update private.limits set per_ip_day = 3; set role anon;
select pg_temp.ok(public.vault_put(repeat('a', 32), :AK, 0, 'eA==') = '{"rev":1}', '同一個 IP 第三份');
select pg_temp.err(format('select public.vault_put(%L, %L, 0, %L)', repeat('b', 32), :AK, 'eA=='), '次數過多', '同一個 IP 一天有上限');
select pg_temp.ok(public.vault_put(:B, :BK, 1, 'eQ==') = '{"rev":2}', '已經有的照常能存');
reset role; update private.limits set per_ip_day = 100, max_vaults = 3; set role anon;
select pg_temp.err(format('select public.vault_put(%L, %L, 0, %L)', repeat('b', 32), :AK, 'eA=='), '名額已滿', '滿了不收新的');
reset role; update private.limits set max_vaults = 100, open = false; set role anon;
select pg_temp.err(format('select public.vault_put(%L, %L, 0, %L)', repeat('b', 32), :AK, 'eA=='), '名額已滿', '關掉不收新的'); select pg_temp.ok(public.vault_put(:B, :BK, 2, 'eA==') = '{"rev":3}', '關掉之後舊的照常');
select public.vault_delete(:A, :BK); select pg_temp.ok(public.vault_get(:A, :AK, 0) ? 'rev', '別人刪不掉');
select public.vault_delete(:A, :AK); select pg_temp.ok(public.vault_get(:A, :AK, 0) = '{"gone":true}', '刪除');
reset role;
select pg_temp.ok((select count(*) from private.vault_days) = 0, '之前的版本一起刪');
select pg_temp.err('insert into auth.users values (gen_random_uuid(), ''x@y.z'')', 'signup_closed', '帳號系統關閉');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.vault_put(text,text,int,text)', 'execute') and has_function_privilege('anon', 'public.ping()', 'execute'), '權限');
do $$ begin raise notice '全部 % 項通過', (select n from t_n); end $$;
