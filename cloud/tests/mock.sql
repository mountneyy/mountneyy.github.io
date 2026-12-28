-- 在一般 Postgres 上模擬 Supabase（只給測試用）
create schema auth; create schema extensions; create schema vault;
create table auth.users (id uuid primary key, email text);
create table vault.decrypted_secrets (name text, decrypted_secret text, description text);
create function vault.create_secret(s text, n text, d text default '') returns uuid language sql as $$ insert into vault.decrypted_secrets values (n, s, d); select gen_random_uuid() $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
grant usage on schema extensions, public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
