import { readFileSync } from 'node:fs'

import { asOwner, asUser, rpc, type PGlite } from '@kit/testing'

export type Issue = { code: string; message: string; path?: (string | number)[] }
export type Refusal = { issues: Issue[] }
export type Ledger = { id: string; name: string; currency: string; time_zone: string }

/** Runs a command as `user`, in its own transaction, like one request. */
export const call = <T = Refusal>(pg: PGlite, user: string, fn: string, args: Record<string, unknown> = {}): Promise<T> =>
  asUser(pg, user, (tx) => rpc<T>(tx, `budget.${fn}`, args))

/** Reads as `user`, the way the app does. */
export const read = async <T = Record<string, unknown>>(pg: PGlite, user: string, sql: string, params: unknown[] = []): Promise<T[]> =>
  asUser(pg, user, async (tx) => (await tx.query<T>(sql, params)).rows)

export async function ensureLedger(pg: PGlite, user: string, timeZone = 'UTC'): Promise<Ledger> {
  return (await call<{ ledger: Ledger }>(pg, user, 'ensure_ledger', { time_zone: timeZone })).ledger
}

export const newId = (): string => crypto.randomUUID()

/** Every row of every table in `budget`, plus profiles, as JSON: for checking that nothing changed. */
export async function everyRow(pg: PGlite): Promise<Record<string, unknown[]>> {
  const { rows: tables } = await pg.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'budget' or (schemaname, tablename) = ('public', 'profile') order by 1`,
  )
  const all: Record<string, unknown[]> = {}
  for (const { name } of tables) {
    all[name] = (await pg.query<{ row: unknown }>(`select to_jsonb(t) as row from ${name} t order by to_jsonb(t)::text`)).rows.map((r) => r.row)
  }
  return all
}

/** The SQL the live app's setup guide tells people to run, taken from the guide itself. */
const userSnapshotsSetup = (): string => {
  const guide = readFileSync(new URL('../../docs/supabase-sync-setup.md', import.meta.url), 'utf8')
  const sql = /```sql\r?\n([\s\S]*?create table if not exists public\.user_snapshots[\s\S]*?)```/.exec(guide)?.[1]
  if (!sql) throw new Error('docs/supabase-sync-setup.md no longer holds the user_snapshots setup')
  return sql
}

/** What the project holds today: the current app's table, and Supabase's automatic-RLS trigger. */
export async function currentProject(pg: PGlite): Promise<void> {
  await asOwner(
    pg,
    `
    create function public.rls_auto_enable() returns event_trigger language plpgsql security definer set search_path = 'pg_catalog' as $$
    begin
      raise log 'stands in for the one Supabase makes';
    end $$;
  `,
  )
  // Supabase lets postgres make event triggers; plain Postgres wants a superuser.
  await pg.exec(`create event trigger ensure_rls on ddl_command_end when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO') execute function public.rls_auto_enable()`)
  await asOwner(pg, userSnapshotsSetup())
}
