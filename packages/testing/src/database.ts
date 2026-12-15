/*
 * A database for tests: the real migrations, in PGlite (Postgres compiled to run in this process),
 * on a stand-in for Supabase.
 *
 * PGlite is pinned to 0.4, the last version on Postgres 17, because that's what Supabase runs.
 * Newer ones would let a migration use something the real database doesn't have.
 *
 * Nothing here needs a build step, so a script run with plain `node` can import it too.
 */
import { PGlite, type Transaction } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'

import { ROLE_LAYOUT, SUPABASE_STAND_IN } from './supabase-stand-in.ts'

export type { PGlite, Transaction }

const REPO_MIGRATIONS = new URL('../../../supabase/migrations/', import.meta.url)

export type StartOptions = {
  /** A folder of `<timestamp>_<name>.sql` files, run in name order. The repo's own by default. */
  migrations?: URL
  /** Sets up what the database already holds before the first migration. Runs as the superuser. */
  before?: (pg: PGlite) => Promise<void>
}

/** A fresh database with every migration applied. The connection is left as the superuser. */
export async function startDatabase({ migrations = REPO_MIGRATIONS, before }: StartOptions = {}): Promise<PGlite> {
  const pg = new PGlite()
  for (const statement of ROLE_LAYOUT) await pg.exec(statement)
  await pg.exec(SUPABASE_STAND_IN)
  await before?.(pg)
  await migrate(pg, migrations)
  return pg
}

/** Applies every migration in the folder, as the role Supabase runs them with. */
export async function migrate(pg: PGlite, migrations: URL = REPO_MIGRATIONS): Promise<void> {
  const files = readdirSync(migrations)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  for (const file of files) {
    try {
      await asOwner(pg, readFileSync(new URL(file, migrations), 'utf8'))
    } catch (error) {
      throw new Error(`migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    }
  }
}

/** Runs SQL as `postgres`: the role that applies migrations and owns what they make. */
export async function asOwner(pg: PGlite, sql: string): Promise<void> {
  await pg.exec('set role postgres')
  try {
    await pg.exec(sql)
  } finally {
    await pg.exec('reset role')
  }
}

type Role = 'anon' | 'authenticated' | 'service_role'

/** Runs `fn` in one transaction as an API role, the way PostgREST runs a request. */
function asRole<T>(pg: PGlite, role: Role, userId: string | undefined, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  return pg.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ role, sub: userId })])
    await tx.exec(`set local role ${role}`)
    return fn(tx)
  })
}

/** A request from someone who is signed in. */
export const asUser = <T>(pg: PGlite, userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> => asRole(pg, 'authenticated', userId, fn)

/** A request with only the public key: nobody is signed in. */
export const asAnon = <T>(pg: PGlite, fn: (tx: Transaction) => Promise<T>): Promise<T> => asRole(pg, 'anon', undefined, fn)

/** A request with the secret key, which only servers and scheduled jobs have. */
export const asService = <T>(pg: PGlite, fn: (tx: Transaction) => Promise<T>): Promise<T> => asRole(pg, 'service_role', undefined, fn)

/** Adds a login and returns its id. */
export async function addUser(pg: PGlite, id: string = crypto.randomUUID()): Promise<string> {
  await pg.query('insert into auth.users (id, email) values ($1, $2)', [id, `${id}@example.test`])
  return id
}

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/

/** Calls a function with named arguments, like `supabase.schema('budget').rpc('today', { ledger })`. */
export async function rpc<T>(tx: Pick<Transaction, 'query'>, fn: `${string}.${string}`, args: Record<string, unknown> = {}): Promise<T> {
  const names = Object.keys(args).filter((name) => args[name] !== undefined)
  for (const name of [...fn.split('.'), ...names]) {
    if (!IDENTIFIER.test(name)) throw new Error(`"${name}" isn't a plain identifier`)
  }
  const list = names.map((name, i) => `${name} => $${i + 1}`).join(', ')
  const { rows } = await tx.query<{ result: T }>(
    `select ${fn}(${list}) as result`,
    names.map((name) => args[name]),
  )
  return rows[0]!.result
}
