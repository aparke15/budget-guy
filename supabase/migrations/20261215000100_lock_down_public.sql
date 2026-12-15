-- Supabase opens everything new in `public` to the API's roles. From here on, what `postgres`
-- makes is closed until a migration grants it. Grants that already exist aren't touched, so
-- public.user_snapshots, which the live app uses, keeps working.

alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;

-- Postgres lets everyone run a new function. That default belongs to the role and not to a schema,
-- so revoking it "in schema public" would do nothing. This covers every schema.
alter default privileges revoke execute on functions from public;

-- Supabase's "enable RLS automatically" option: an event trigger that calls this function. It only
-- covers `public`, and it hides a migration that forgot row-level security. The security lint in
-- @kit/testing reports one instead.
drop function if exists public.rls_auto_enable() cascade;
