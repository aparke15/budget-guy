import { vi } from 'vitest'
import { addUser, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  Account,
  Actual,
  Balance,
  Category,
  Ledger,
  Occurrence,
  OccurrenceSkip,
  PlannedAmount,
  Projection,
  RecurringRule,
  Rows,
} from './rows.ts'
import { LATEST_READ, OCCURRENCES_READ, REGISTER_PAGE, registerRows, transactionOf, Trouble, type Server, type TxnWithLines } from './server.ts'

export interface TestServer extends Server {
  /** `down`: no request gets there. `deaf`: it gets there and is done, but the answer is lost. */
  fault: 'down' | 'deaf' | 'signed-out' | null
  /** Every command that reached the database, in order. */
  ran: { name: string; command_id: string }[]
  /** Runs before each command, once it's on its way. */
  beforeCommand: ((name: string) => Promise<void> | void) | null
}

// Starting Postgres takes about two seconds, but much longer on a busy machine or a small CI runner.
vi.setConfig({ hookTimeout: 60_000, testTimeout: 60_000 })

/** A database with the real migrations. In tests with a DOM, Vite hides the folder from @kit/testing. */
export const startBudgetDatabase = (): Promise<PGlite> =>
  startDatabase({ migrations: pathToFileURL(`${resolve(import.meta.dirname, '../../../../supabase/migrations')}/`) })

/** The database, answering as one signed-in person. */
export function testServer(pg: PGlite, userId: string): TestServer {
  const request = async <T>(work: Parameters<typeof asUser<T>>[2]): Promise<T> => {
    if (server.fault === 'down') throw new Trouble('unreachable', 'down')
    if (server.fault === 'signed-out') throw new Trouble('signed-out', 'signed out')
    let answer: T
    try {
      // Through JSON, like a real answer.
      answer = JSON.parse(JSON.stringify((await asUser(pg, userId, work)) ?? null)) as T
    } catch (error) {
      throw new Trouble('broken', String(error), { cause: error })
    }
    if (server.fault === 'deaf') throw new Trouble('unreachable', 'deaf')
    return answer
  }
  const select = <T>(sql: string, params: unknown[]) =>
    // As JSON, because PGlite would make Date objects out of dates.
    request<T[]>(async (tx) => (await tx.query<{ row: T }>(`select to_jsonb(r) as row from (${sql}) r`, params)).rows.map((r) => r.row))

  const withLines = 'select t.*, (select jsonb_agg(l) from budget.txn_line l where l.txn_id = t.id) as txn_line from budget.txn t'

  const server: TestServer = {
    fault: null,
    ran: [],
    beforeCommand: null,
    async command(name, args) {
      await server.beforeCommand?.(name)
      return request<Rows>(async (tx) => {
        server.ran.push({ name, command_id: args['command_id'] as string })
        const sent = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, Array.isArray(value) ? JSON.stringify(value) : value]))
        return rpc<Rows>(tx, `budget.${name}`, sent)
      })
    },
    ledger: async (time_zone) => (await request<{ ledger: Ledger }>((tx) => rpc(tx, 'budget.ensure_ledger', { time_zone }))).ledger,
    accounts: (id) => select<Account>('select * from budget.account where ledger_id = $1 order by sort, id', [id]),
    categories: (id) => select<Category>('select * from budget.category where ledger_id = $1 order by name', [id]),
    balances: (id) => select<Balance>('select account_id, current_cents, cleared_cents from budget.account_balance where ledger_id = $1', [id]),
    rules: (id) => select<RecurringRule>('select * from budget.recurring_rule where ledger_id = $1 and removed_at is null order by name, id', [id]),
    pending: (id, through) =>
      select<Occurrence>(
        `select * from budget.pending_occurrences('-infinity', $2) where ledger_id = $1 order by occurrence_date desc limit ${OCCURRENCES_READ}`,
        [id, through],
      ),
    skips: (id) =>
      select<OccurrenceSkip>(
        `select rule_id, occurrence_date from budget.occurrence_skip where ledger_id = $1 order by occurrence_date desc limit ${OCCURRENCES_READ}`,
        [id],
      ),
    projections: (id) => select<Projection>('select * from budget.account_projection(30) where ledger_id = $1', [id]),
    plan: (id, month) => select<PlannedAmount>('select * from budget.plan where ledger_id = $1 and month = $2', [id, month]),
    actuals: (id, month) => select<Actual>('select * from budget.plan_vs_actual($2) where ledger_id = $1', [id, month]),
    latest: async (id, through) =>
      (
        await select<TxnWithLines>(
          `${withLines} where t.ledger_id = $1 and t.deleted_at is null and t.date <= $2 order by t.date desc, t.id desc limit ${LATEST_READ}`,
          [id, through],
        )
      ).map(transactionOf),
    async register(accountId, below) {
      const rows = await select<Parameters<typeof registerRows>[0][number]>(
        `select txn_id, amount_cents, balance_cents, position from budget.account_register
         where account_id = $1 and ($2::bigint is null or position < $2) order by position desc limit ${REGISTER_PAGE}`,
        [accountId, below],
      )
      const txns = await select<TxnWithLines>(`${withLines} where t.id = any($1::uuid[])`, [rows.map((row) => row.txn_id)])
      return registerRows(rows, txns)
    },
    lastBackup: async () =>
      (await select<{ stored_at: string | null }>('select stored_at from budget.export_log order by stored_at desc nulls last limit 1', []))[0]?.stored_at ?? null,
    version: async (table, id) => (await select<{ version: number }>(`select version from budget.${table} where id = $1`, [id]))[0]?.version ?? null,
  }
  return server
}

/** Someone new, with a ledger. */
export async function newPerson(pg: PGlite) {
  const userId = await addUser(pg)
  const server = testServer(pg, userId)
  return { userId, server, ledgerId: (await server.ledger('UTC')).id }
}

/** Waits until something is true, for work that nobody waits for. */
export async function until(check: () => boolean | Promise<boolean>, what = String(check)): Promise<void> {
  for (let i = 0; i < 1500; i++) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error(`never happened: ${what}`)
}
