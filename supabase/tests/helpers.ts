import { readFileSync } from 'node:fs'

import { addUser, asOwner, asUser, rpc, type PGlite } from '@kit/testing'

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

let lastId = 0

/** A UUIDv7, like the app makes: ids sort in the order they were made. */
export function newId(): string {
  lastId = Math.max(Date.now(), lastId + 1)
  const time = lastId.toString(16).padStart(12, '0')
  return `${time.slice(0, 8)}-${time.slice(8)}-7${crypto.randomUUID().slice(15)}`
}

/** A date some days from now, in UTC. */
export const day = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

export type Account = { id: string; name: string; type: string; credit_limit_cents: number | null; sort: number; archived_at: string | null; version: number }
export type Category = { id: string; name: string; kind: string; group_name: string | null; color: string | null; archived_at: string | null; version: number }
export type Txn = { id: string; kind: string; date: string; payee: string | null; memo: string | null; cleared: boolean; deleted_at: string | null; version: number }
export type Line = { id: string; txn_id: string; account_id: string; category_id: string | null; amount_cents: number; memo: string | null }
export type SavedTxn = { txn: Txn; txn_line: Line[] }

/** Someone with a ledger, two accounts and two categories, and short ways to add transactions. */
export async function openBudget(pg: PGlite, timeZone = 'UTC') {
  const user = await addUser(pg)
  const ledger = (await ensureLedger(pg, user, timeZone)).id
  const account = async (name: string, type = 'checking') => {
    const id = newId()
    await call(pg, user, 'save_account', { command_id: newId(), ledger_id: ledger, id, name, type })
    return id
  }
  const category = async (name: string, kind = 'expense') => {
    const id = newId()
    await call(pg, user, 'save_category', { command_id: newId(), ledger_id: ledger, id, name, kind })
    return id
  }
  const checking = await account('checking')
  const savings = await account('savings', 'savings')
  const food = await category('food')
  const home = await category('home')

  const line = (account_id: string, amount_cents: number, category_id: string | null = null) => ({ id: newId(), account_id, category_id, amount_cents })

  /** The arguments of a save_transaction: food for $10 from checking, today, unless told otherwise. */
  const txnArgs = (over: Record<string, unknown> = {}): Record<string, unknown> & { command_id: string; id: string } => ({
    command_id: newId(),
    ledger_id: ledger,
    id: newId(),
    kind: 'standard',
    date: day(0),
    lines: [line(checking, -1000, food)],
    cleared: false,
    ...over,
  })
  const save = <T = SavedTxn>(over: Record<string, unknown> = {}) => call<T>(pg, user, 'save_transaction', txnArgs(over))

  /** { account name: [current balance, cleared balance] } */
  const balances = async () =>
    Object.fromEntries(
      (
        await read<{ name: string; current_cents: number; cleared_cents: number }>(
          pg,
          user,
          'select a.name, b.current_cents, b.cleared_cents from budget.account_balance b join budget.account a on a.id = b.account_id order by a.sort',
        )
      ).map((r) => [r.name, [r.current_cents, r.cleared_cents]]),
    )

  return { user, ledger, checking, savings, food, home, account, category, line, txnArgs, save, balances }
}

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
