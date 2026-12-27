-- 異地備份要讀整份快照（5 MB 以上），原本吃到 authenticator 的 8 秒上限，會時好時壞。
-- service_role 只有伺服器端的程式在用，單獨放寬到 60 秒；一般使用者的上限不變
alter role service_role set statement_timeout = '60s';
notify pgrst, 'reload config';
