import { occurrenceKey, toTransaction } from './commands.ts'
import type { Entry } from './device.ts'
import type { Occurrence, OccurrenceSkip, PlannedAmount, RecurringRule, RegisterRow, Rows, Snapshot, Transaction } from './rows.ts'
import { nextOn } from './schedule.ts'

/*
 * What a screen shows: what the server said last, with this device's own changes laid over it.
 *
 * The saved copy is never edited. So a refused change needs no undoing, and after a restart the same
 * two parts give the same screen. Only records are laid over. Balances and other worked-out numbers
 * stay as the server last gave them (docs/adr/0001).
 */

/** `waiting` marks a change the server hasn't confirmed. */
export type Shown<T> = T & { waiting?: boolean }

/**
 * The changes that something read at `asOf` may not have in it. `savedAt` is when the answer arrived,
 * so the server had the change before then, and a read that began in the same millisecond has it too.
 */
const missingFrom = (asOf: number, entries: Entry[]): Entry[] =>
  entries.filter((e) => e.state === 'waiting' || (e.state === 'saved' && (e.savedAt ?? 0) > asOf))

/**
 * Lays each change over its record, unless the record is already at that version or later: then the
 * change got there and only its reply was lost, or someone else's came first and this one is about
 * to be refused.
 */
function cover<T extends { version: number }>(records: Map<string, Shown<T>>, id: string, changed: T, { state }: Entry): void {
  if ((records.get(id)?.version ?? 0) >= changed.version) return
  records.set(id, state === 'waiting' ? { ...changed, waiting: true } : changed)
}

function lay<T extends { id: string; version: number }>(
  records: Map<string, Shown<T>>,
  entries: Entry[],
  pick: (rows: Rows) => T | undefined,
): void {
  for (const entry of entries) {
    const changed = pick(entry.rows)
    if (changed) cover(records, changed.id, changed, entry)
  }
}

/** A list of records with this device's changes to them. New ones come last. */
export function withChanges<T extends { id: string; version: number }>(
  { asOf, rows }: Snapshot<T>,
  entries: Entry[],
  pick: (rows: Rows) => T | undefined,
): Shown<T>[] {
  const records = new Map<string, Shown<T>>(rows.map((row) => [row.id, row]))
  lay(records, missingFrom(asOf, entries), pick)
  return [...records.values()]
}

/** Newest first, the way the database orders a register. An opening balance is the oldest of its day. */
function newestFirst(a: Transaction, b: Transaction): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1
  if ((a.kind === 'opening') !== (b.kind === 'opening')) return a.kind === 'opening' ? 1 : -1
  return a.id < b.id ? 1 : -1
}

export type ShownRegisterRow = Omit<RegisterRow, 'transaction'> & { transaction: Shown<Transaction> }

/**
 * An account's register with this device's changes. A changed row has no balance until the server
 * has worked it out. `complete` says whether the pages go back to the account's first transaction.
 */
export function registerWithChanges(
  pages: Snapshot<RegisterRow>[],
  complete: boolean,
  accountId: string,
  entries: Entry[],
): ShownRegisterRow[] {
  const read = pages.flatMap((page) => page.rows)
  const rows = new Map(read.map((row) => [row.transaction.id, row]))
  const oldest = read.at(-1)?.transaction

  const transactions = new Map<string, Shown<Transaction>>(read.map((row) => [row.transaction.id, row.transaction]))
  lay(transactions, missingFrom(Math.min(...pages.map((page) => page.asOf)), entries), toTransaction)

  return [...transactions.values()]
    .flatMap((transaction): ShownRegisterRow[] => {
      const row = rows.get(transaction.id)
      if (row?.transaction === transaction) return [row]

      const lines = transaction.lines.filter((line) => line.account_id === accountId)
      if (transaction.deleted_at !== null || lines.length === 0) return []
      // Further back than what's loaded. It shows up in its place once that is.
      if (!complete && oldest && newestFirst(transaction, oldest) > 0) return []
      return [{ amount_cents: lines.reduce((sum, line) => sum + line.amount_cents, 0), balance_cents: null, position: null, transaction }]
    })
    .sort((a, b) => newestFirst(a.transaction, b.transaction))
}

/**
 * The latest transactions of every account up to a date, with this device's changes. `complete` says
 * whether the read has all of them. If not, a change to an older one is left out.
 */
export function latestWithChanges(
  { asOf, rows }: Snapshot<Transaction>,
  complete: boolean,
  through: string,
  entries: Entry[],
): Shown<Transaction>[] {
  const oldest = rows.at(-1)
  return withChanges({ asOf, rows }, entries, toTransaction)
    .filter((transaction) => transaction.deleted_at === null && transaction.date <= through)
    .filter((transaction) => complete || !oldest || newestFirst(transaction, oldest) <= 0)
    .sort(newestFirst)
}

/** The accounts whose balance, read at `asOf`, doesn't have all of this device's changes in it. */
export function accountsChangedSince(asOf: number, entries: Entry[]): Set<string> {
  return new Set(missingFrom(asOf, entries).flatMap((entry) => entry.rows.txn_line?.map((line) => line.account_id) ?? []))
}

/** The accounts whose projection, read at `asOf`, doesn't have all of this device's changes in it. */
export function projectionsChangedSince(asOf: number, entries: Entry[], rules: RecurringRule[]): Set<string> {
  const changed = accountsChangedSince(asOf, entries)
  for (const { rows } of missingFrom(asOf, entries)) {
    const skip = rows.occurrence_skip ?? rows.deleted_occurrence_skip
    const rule = rows.recurring_rule ?? (skip && rules.find(({ id }) => id === skip.rule_id))
    for (const id of [rule?.account_id, rule?.to_account_id]) if (id) changed.add(id)
  }
  return changed
}

/**
 * What is pending, without what this device posted or skipped, and with its changes to the rules.
 * Dates that a change adds aren't here until the server has worked them out.
 */
export function pendingWithChanges({ asOf, rows: read }: Snapshot<Occurrence>, entries: Entry[]): Occurrence[] {
  const done = new Set<string>()
  const rules = new Map<string, RecurringRule>()
  for (const { rows } of missingFrom(asOf, entries)) {
    const { txn, occurrence_skip: skip, deleted_occurrence_skip: unskip, recurring_rule: rule } = rows
    if (txn?.rule_id) done[txn.deleted_at === null ? 'add' : 'delete'](occurrenceKey(txn))
    if (skip) done.add(occurrenceKey(skip))
    if (unskip) done.delete(occurrenceKey(unskip))
    if (rule) rules.set(rule.id, rule)
  }
  return read.flatMap((row) => {
    if (done.has(occurrenceKey(row))) return []
    const rule = rules.get(row.rule_id)
    if (!rule) return [row]
    if (rule.removed_at !== null || nextOn(rule, row.occurrence_date) !== row.occurrence_date) return []
    const { kind, name, payee, account_id, to_account_id, category_id, amount_cents, posting } = rule
    return [{ ...row, kind, name, payee, account_id, to_account_id, category_id, amount_cents, posting }]
  })
}

/** What was skipped, with this device's changes. */
export function skipsWithChanges({ asOf, rows: read }: Snapshot<OccurrenceSkip>, entries: Entry[]): OccurrenceSkip[] {
  const skips = new Map(read.map((row) => [occurrenceKey(row), row]))
  for (const { rows } of missingFrom(asOf, entries)) {
    if (rows.occurrence_skip) skips.set(occurrenceKey(rows.occurrence_skip), rows.occurrence_skip)
    if (rows.deleted_occurrence_skip) skips.delete(occurrenceKey(rows.deleted_occurrence_skip))
  }
  return [...skips.values()]
}

/** A month's planned amounts by category, with this device's changes. */
export function planWithChanges({ asOf, rows }: Snapshot<PlannedAmount>, entries: Entry[], month: string): Map<string, Shown<PlannedAmount>> {
  const plan = new Map<string, Shown<PlannedAmount>>(rows.map((amount) => [amount.category_id, amount]))
  for (const entry of missingFrom(asOf, entries)) {
    for (const amount of entry.rows.plan ?? []) if (amount.month === month) cover(plan, amount.category_id, amount, entry)
  }
  return plan
}

/**
 * Whether what happened in a month, read at `asOf`, may be missing this device's changes. Any change
 * to a transaction with a category counts: it doesn't say which month or category it was in before.
 */
export const actualsChangedSince = (asOf: number, entries: Entry[]): boolean =>
  missingFrom(asOf, entries).some(({ rows }) => rows.txn_line?.some((line) => line.category_id !== null))
