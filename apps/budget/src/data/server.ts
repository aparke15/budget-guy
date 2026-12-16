import type { SupabaseClient } from '@supabase/supabase-js'
import type { RecordTable } from './commands.ts'
import type {
  Account,
  Actual,
  Balance,
  Category,
  Issue,
  Ledger,
  Line,
  Occurrence,
  OccurrenceSkip,
  PlannedAmount,
  Projection,
  RecurringRule,
  RegisterRow,
  Rows,
  Transaction,
  Txn,
} from './rows.ts'

/** The most register rows read at a time. Their transactions are then asked for by id, in the URL. */
export const REGISTER_PAGE = 100
/** The most pending or skipped occurrences read, the latest first. A weekly rule takes ten years to miss as many. */
export const OCCURRENCES_READ = 500
/** The most transactions read for the dashboard. It shows the last few, and any dated in the next 30 days. */
export const LATEST_READ = 50

const TIMEOUT_MS = 15_000

/** What the data layer needs from the server. Tests run it on the real SQL without a network. */
export interface Server {
  /** Runs a command. Sending the same `command_id` again returns the first answer. */
  command(name: string, args: Record<string, unknown>): Promise<Rows | { issues: Issue[] }>
  /** The person's ledger, made the first time. */
  ledger(timeZone: string): Promise<Ledger>
  accounts(ledgerId: string): Promise<Account[]>
  categories(ledgerId: string): Promise<Category[]>
  balances(ledgerId: string): Promise<Balance[]>
  /** Every recurring rule that wasn't removed. */
  rules(ledgerId: string): Promise<RecurringRule[]>
  /** What is pending up to a date, the overdue ones included, latest first. */
  pending(ledgerId: string, through: string): Promise<Occurrence[]>
  /** What was skipped, latest first. */
  skips(ledgerId: string): Promise<OccurrenceSkip[]>
  /** Each account's next 30 days. */
  projections(ledgerId: string): Promise<Projection[]>
  /** A month's planned amounts. The month is its first day. */
  plan(ledgerId: string, month: string): Promise<PlannedAmount[]>
  /** What happened in a month, for each category that has a planned amount or a transaction in it. */
  actuals(ledgerId: string, month: string): Promise<Actual[]>
  /** The latest transactions of every account, up to a date, newest first. */
  latest(ledgerId: string, through: string): Promise<Transaction[]>
  /** An account's newest transactions first, from below a position. */
  register(accountId: string, below: number | null): Promise<RegisterRow[]>
  /** When everyone's budgets were last backed up, or null if they never were. */
  lastBackup(): Promise<string | null>
  /** A record's version now, or null if it's gone. */
  version(table: RecordTable, id: string): Promise<number | null>
}

/**
 * Why a request got no answer.
 * - unreachable: no connection, or the server is having trouble. Worth trying again as it is.
 * - signed-out: the server doesn't accept this person's session. Worth trying after signing in.
 * - broken: the server won't ever take this request.
 */
export type TroubleKind = 'unreachable' | 'signed-out' | 'broken'

export class Trouble extends Error {
  readonly kind: TroubleKind
  constructor(kind: TroubleKind, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'Trouble'
    this.kind = kind
  }
}

interface Answer {
  data: unknown
  error: { message: string; code?: string } | null
  status: number
}

// The database doesn't have what was asked for yet: an app that is newer than the migrations.
const NOT_THERE_YET = ['PGRST106', 'PGRST202', 'PGRST205']

function troubleKind({ status, error }: Answer): TroubleKind {
  if (status === 401 || status === 403) return 'signed-out'
  if (status === 0 || status === 408 || status === 429 || status >= 500) return 'unreachable'
  return error?.code && NOT_THERE_YET.includes(error.code) ? 'unreachable' : 'broken'
}

export function supabaseServer(client: SupabaseClient, userId: string): Server {
  /*
   * Sends a request as this person and nobody else. Every tab shares one session, so after someone
   * else signs in in another tab, the client would send this person's changes as theirs. And with no
   * session it would send them as nobody. Naming the token on the request rules out both.
   */
  async function ask<T>(
    request: (db: ReturnType<typeof client.schema>) => {
      setHeader(name: string, value: string): { abortSignal(signal: AbortSignal): PromiseLike<Answer> }
    },
  ): Promise<T> {
    const signal = AbortSignal.timeout(TIMEOUT_MS)
    const timedOut = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(new Trouble('unreachable', 'the server took too long to answer.')))
    })
    const answered = (async () => {
      const { data, error } = await client.auth.getSession()
      if (signal.aborted) throw new Trouble('unreachable', 'the server took too long to answer.')
      // Offline with an expired token. The person is still signed in.
      if (error?.name === 'AuthRetryableFetchError') throw new Trouble('unreachable', error.message, { cause: error })
      if (data.session?.user.id !== userId) throw new Trouble('signed-out', 'this person is not signed in.')

      const answer = await request(client.schema('budget'))
        .setHeader('Authorization', `Bearer ${data.session.access_token}`)
        .abortSignal(signal)
      if (answer.error) throw new Trouble(troubleKind(answer), answer.error.message, { cause: answer.error })
      return answer.data as T
    })()
    return Promise.race([answered, timedOut])
  }

  return {
    command: (name, args) => ask((db) => db.rpc(name, args)),
    ledger: async (time_zone) => {
      const answer = await ask<{ ledger: Ledger } | { issues: Issue[] }>((db) => db.rpc('ensure_ledger', { time_zone }))
      if ('issues' in answer) throw new Trouble('broken', answer.issues[0]?.message ?? 'no ledger')
      return answer.ledger
    },
    accounts: (ledgerId) => ask((db) => db.from('account').select('*').eq('ledger_id', ledgerId).order('sort').order('id')),
    categories: (ledgerId) => ask((db) => db.from('category').select('*').eq('ledger_id', ledgerId).order('name')),
    balances: (ledgerId) =>
      ask((db) => db.from('account_balance').select('account_id, current_cents, cleared_cents').eq('ledger_id', ledgerId)),
    rules: (ledgerId) =>
      ask((db) => db.from('recurring_rule').select('*').eq('ledger_id', ledgerId).is('removed_at', null).order('name').order('id')),
    pending: (ledgerId, to_date) =>
      ask((db) =>
        db
          .rpc('pending_occurrences', { from_date: '-infinity', to_date })
          .eq('ledger_id', ledgerId)
          .order('occurrence_date', { ascending: false })
          .limit(OCCURRENCES_READ),
      ),
    skips: (ledgerId) =>
      ask((db) =>
        db
          .from('occurrence_skip')
          .select('rule_id, occurrence_date')
          .eq('ledger_id', ledgerId)
          .order('occurrence_date', { ascending: false })
          .limit(OCCURRENCES_READ),
      ),
    projections: (ledgerId) => ask((db) => db.rpc('account_projection', { days: 30 }).eq('ledger_id', ledgerId)),
    plan: (ledgerId, month) => ask((db) => db.from('plan').select('*').eq('ledger_id', ledgerId).eq('month', month)),
    actuals: (ledgerId, month) => ask((db) => db.rpc('plan_vs_actual', { month }).eq('ledger_id', ledgerId)),
    latest: async (ledgerId, through) => {
      const txns = await ask<TxnWithLines[]>((db) =>
        db
          .from('txn')
          .select('*, txn_line(*)')
          .eq('ledger_id', ledgerId)
          .is('deleted_at', null)
          .lte('date', through)
          .order('date', { ascending: false })
          .order('id', { ascending: false })
          .limit(LATEST_READ),
      )
      return txns.map(transactionOf)
    },
    register: async (accountId, below) => {
      const rows = await ask<{ txn_id: string; amount_cents: number; balance_cents: number; position: number }[]>((db) => {
        const all = db.from('account_register').select('txn_id, amount_cents, balance_cents, position').eq('account_id', accountId)
        return (below === null ? all : all.lt('position', below)).order('position', { ascending: false }).limit(REGISTER_PAGE)
      })
      if (rows.length === 0) return []
      const txns = await ask<TxnWithLines[]>((db) =>
        db
          .from('txn')
          .select('*, txn_line(*)')
          .in(
            'id',
            rows.map((row) => row.txn_id),
          ),
      )
      return registerRows(rows, txns)
    },
    lastBackup: async () => {
      // An export that isn't known to be stored has no stored_at.
      const rows = await ask<{ stored_at: string | null }[]>((db) =>
        db.from('export_log').select('stored_at').order('stored_at', { ascending: false, nullsFirst: false }).limit(1),
      )
      return rows[0]?.stored_at ?? null
    },
    version: async (table, id) => {
      const rows = await ask<{ version: number }[]>((db) => db.from(table).select('version').eq('id', id))
      return rows[0]?.version ?? null
    },
  }
}

/** A transaction as it's read, with its lines under the name of their table. */
export type TxnWithLines = Txn & { txn_line: Line[] }

export const transactionOf = ({ txn_line, ...txn }: TxnWithLines): Transaction => ({ ...txn, lines: txn_line })

/** Puts each transaction on its row. One that was deleted between the two reads is left out. */
export function registerRows(
  rows: { txn_id: string; amount_cents: number; balance_cents: number; position: number }[],
  txns: TxnWithLines[],
): RegisterRow[] {
  const byId = new Map(txns.map((txn) => [txn.id, transactionOf(txn)]))
  return rows.flatMap(({ txn_id, ...row }) => {
    const transaction = byId.get(txn_id)
    return transaction ? [{ ...row, transaction }] : []
  })
}
