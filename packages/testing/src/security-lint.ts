import type { PGlite } from '@electric-sql/pglite'

export type SecurityRule =
  /** A table in an exposed schema without row-level security: every signed-in person sees every row. */
  | 'rls-disabled'
  /** A view that reads as its owner, so row-level security on the tables under it doesn't apply. */
  | 'view-bypasses-rls'
  /** Something in an app schema that `anon` can use, directly or through a grant to everyone. */
  | 'granted-to-anon'
  /** A table in an app schema that signed-in people can write to without going through a command. */
  | 'direct-write'
  /** A function that runs as its owner but looks names up on the caller's search path. */
  | 'unpinned-search-path'

export type SecurityFinding = { rule: SecurityRule; object: string }

export type SecurityLintOptions = {
  /** Schemas the API serves. */
  exposed: string[]
  /** Schemas that belong to one app. Nothing in them is for `anon`, and writes go through commands. */
  apps: string[]
}

const FINDINGS = `
  with relation as (
    select c.oid, c.relkind, c.relrowsecurity, c.relnamespace::regnamespace::text as schema,
      format('%I.%I', c.relnamespace::regnamespace::text, c.relname) as object,
      coalesce(c.reloptions && array['security_invoker=true', 'security_invoker=on', 'security_invoker=1'], false) as invoker
    from pg_class c
    where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
  ), routine as (
    select p.oid, p.prosecdef, p.pronamespace::regnamespace::text as schema,
      format('%I.%I(%s)', p.pronamespace::regnamespace::text, p.proname, pg_get_function_identity_arguments(p.oid)) as object,
      exists (select from unnest(p.proconfig) setting where setting like 'search_path=%') as pinned
    from pg_proc p
  )
  select 'rls-disabled' as rule, object from relation
    where schema = any ($1) and relkind in ('r', 'p') and not relrowsecurity
  union all
  -- Materialized views and foreign tables can't have row-level security at all.
  select 'view-bypasses-rls', object from relation
    where schema = any ($1) and (relkind in ('m', 'f') or relkind = 'v' and not invoker)
  union all
  -- has_*_privilege also counts what is granted to everyone (public).
  select 'granted-to-anon', 'schema ' || nspname from pg_namespace
    where nspname = any ($2) and has_schema_privilege('anon', oid, 'usage, create')
  union all
  select 'granted-to-anon', object from relation
    where schema = any ($2) and case
      when relkind = 'S' then has_sequence_privilege('anon', oid, 'usage, select, update')
      else has_table_privilege('anon', oid, 'select, insert, update, delete, truncate, references, trigger')
        or has_any_column_privilege('anon', oid, 'select, insert, update, references')
      end
  union all
  select 'granted-to-anon', object from routine
    where schema = any ($2) and has_function_privilege('anon', oid, 'execute')
  union all
  select 'direct-write', object from relation
    where schema = any ($2) and relkind <> 'S' and (
      has_table_privilege('authenticated', oid, 'insert, update, delete, truncate')
      or has_any_column_privilege('authenticated', oid, 'insert, update'))
  union all
  select 'unpinned-search-path', object from routine
    where schema = any ($1) and prosecdef and not pinned
  order by 1, 2
`

/** Everything in the database that breaks a security rule. A healthy one returns an empty list. */
export async function securityLint(pg: PGlite, { exposed, apps }: SecurityLintOptions): Promise<SecurityFinding[]> {
  return (await pg.query<SecurityFinding>(FINDINGS, [exposed, apps])).rows
}
