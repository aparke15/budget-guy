/*
 * What Supabase puts around a project's own schema, small enough to read: its roles, its default
 * grants and auth.users. Tests run the real migrations on top of this.
 *
 * The role layout matters. On Supabase the superuser is `supabase_admin`, and `postgres`, which
 * runs migrations, isn't one. PGlite starts with `postgres` as its superuser, so the first script
 * renames it and makes a lesser `postgres`. A migration that needs more than Supabase allows then
 * fails here too.
 */

/** Run one at a time: each `set session authorization` has to take effect before the next line. */
export const ROLE_LAYOUT = [
  `create role setup_admin superuser login`,
  `set session authorization setup_admin`,
  `alter role postgres rename to supabase_admin`,
  `create role postgres login createdb createrole bypassrls replication`,
  `set session authorization supabase_admin`,
  `drop role setup_admin`,
]

export const SUPABASE_STAND_IN = `
  do $$ begin execute format('alter database %I owner to postgres', current_database()); end $$;

  create role anon nologin noinherit;
  create role authenticated nologin noinherit;
  create role service_role nologin noinherit bypassrls;
  create role supabase_auth_admin nologin noinherit;
  grant anon, authenticated, service_role to postgres with admin option;

  -- Supabase's default grants: everything made in public is open to the API's roles, and
  -- row-level security is the only thing in the way.
  grant usage on schema public to postgres, anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on tables to postgres, anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on sequences to postgres, anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on functions to postgres, anon, authenticated, service_role;

  create schema auth;
  grant usage on schema auth to postgres, anon, authenticated, service_role, supabase_auth_admin;
  create table auth.users (
    id uuid primary key default gen_random_uuid(),
    email text unique,
    created_at timestamptz not null default now()
  );
  alter table auth.users owner to supabase_auth_admin;
  grant all on auth.users to postgres;
  create function auth.uid() returns uuid language sql stable as $$
    select coalesce(
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
    )::uuid
  $$;
`
