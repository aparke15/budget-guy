import { newId } from './ids.ts'
import type { Account, Category, Line, Occurrence, OccurrenceSkip, PlannedAmount, RecurringRule, Rows, Transaction, Txn } from './rows.ts'

/**
 * One change to the ledger, ready to send. `rows` is what the records will look like once the server
 * accepts it, so that screens can show it while it waits. They hold whole records, so nothing else
 * has to know what each command does.
 */
export interface Command {
  name: string
  /** Without `command_id`, which the outbox adds. */
  args: Record<string, unknown>
  rows: Rows
}

// The database stores text this way, so a waiting change looks the same as a saved one.
const clean = (text: string | null | undefined): string | null => text?.trim() || null

const now = () => new Date().toISOString()

/** A record as it will be after one more accepted command. */
const next = <T extends { version: number; updated_at: string }>(record: T, change: Partial<T>): T => ({
  ...record,
  ...change,
  version: record.version + 1,
  updated_at: now(),
})

// Edits ----------------------------------------------------------------------------------------------
//
// Each save sends the whole record, and anything left out is cleared. `before` is the record being
// edited, as the person saw it when they started. Leave it out to make a new one.

export type AccountInput = Pick<Account, 'name' | 'type'> & Partial<Pick<Account, 'credit_limit_cents' | 'sort'>>

/** A new account goes last, and an edited one stays where it is, unless `sort` says otherwise. */
export function saveAccount(ledgerId: string, input: AccountInput, before?: Account): Command {
  const fields = { name: clean(input.name) ?? '', type: input.type, credit_limit_cents: input.credit_limit_cents ?? null }
  const account: Account = before
    ? next(before, { ...fields, ...(input.sort !== undefined && { sort: input.sort }) })
    : // The server picks the real place. This one is last until then.
      { id: newId(), ledger_id: ledgerId, ...fields, sort: input.sort ?? Number.MAX_SAFE_INTEGER, archived_at: null, version: 1, updated_at: now() }
  return {
    name: 'save_account',
    args: {
      ledger_id: ledgerId,
      id: account.id,
      ...fields,
      sort: input.sort ?? null,
      expected_version: before?.version ?? null,
    },
    rows: { account },
  }
}

/** Puts accounts in the order they're given in. One that's already in its place needs no change. */
export const orderAccounts = (ledgerId: string, accounts: Account[]): Command[] =>
  accounts.flatMap((account, sort) => (account.sort === sort ? [] : [saveAccount(ledgerId, { ...account, sort }, account)]))

export function archiveAccount(account: Account, archived = true): Command {
  return {
    name: 'archive_account',
    args: { id: account.id, expected_version: account.version, archived },
    rows: { account: next(account, { archived_at: archived ? (account.archived_at ?? now()) : null }) },
  }
}

export type CategoryInput = Pick<Category, 'name' | 'kind'> & Partial<Pick<Category, 'group_name' | 'color'>>

export function saveCategory(ledgerId: string, input: CategoryInput, before?: Category): Command {
  const fields = { name: clean(input.name) ?? '', kind: input.kind, group_name: clean(input.group_name), color: clean(input.color) }
  const category: Category = before
    ? next(before, fields)
    : { id: newId(), ledger_id: ledgerId, ...fields, archived_at: null, version: 1, updated_at: now() }
  return {
    name: 'save_category',
    args: { ledger_id: ledgerId, id: category.id, ...fields, expected_version: before?.version ?? null },
    rows: { category },
  }
}

export function archiveCategory(category: Category, archived = true): Command {
  return {
    name: 'archive_category',
    args: { id: category.id, expected_version: category.version, archived },
    rows: { category: next(category, { archived_at: archived ? (category.archived_at ?? now()) : null }) },
  }
}

export interface TransactionInput extends Pick<Txn, 'kind' | 'date'>, Partial<Pick<Txn, 'payee' | 'memo' | 'cleared'>> {
  lines: (Pick<Line, 'account_id' | 'amount_cents'> & Partial<Pick<Line, 'category_id' | 'memo'>>)[]
}

export function saveTransaction(ledgerId: string, input: TransactionInput, before?: Transaction): Command {
  const fields = {
    kind: input.kind,
    date: input.date,
    payee: clean(input.payee),
    memo: clean(input.memo),
    cleared: input.cleared ?? false,
  }
  const { lines: _, ...stored }: Partial<Transaction> = before ?? {}
  const txn: Txn = before
    ? next(stored as Txn, fields)
    : { id: newId(), ledger_id: ledgerId, ...fields, rule_id: null, occurrence_date: null, deleted_at: null, version: 1, updated_at: now() }
  // A save replaces the lines, so they get new ids.
  const lines = input.lines.map((line) => ({
    id: newId(),
    account_id: line.account_id,
    category_id: line.category_id ?? null,
    amount_cents: line.amount_cents,
    memo: clean(line.memo),
  }))
  return {
    name: 'save_transaction',
    args: { ledger_id: ledgerId, id: txn.id, ...fields, lines, expected_version: before?.version ?? null },
    rows: { txn, txn_line: lines.map((line) => ({ ...line, ledger_id: ledgerId, txn_id: txn.id })) },
  }
}

function setDeleted(name: string, { lines, ...txn }: Transaction, deleted_at: string | null): Command {
  return {
    name,
    args: { id: txn.id, expected_version: txn.version },
    rows: { txn: next(txn, { deleted_at }), txn_line: lines },
  }
}

/** Takes a transaction out of every balance and list. `restoreTransaction` brings it back. */
export const deleteTransaction = (transaction: Transaction): Command => setDeleted('delete_transaction', transaction, transaction.deleted_at ?? now())

/** Takes the transaction as it was after the delete: `toTransaction` of the rows that came back. */
export const restoreTransaction = (transaction: Transaction): Command => setDeleted('restore_transaction', transaction, null)

export type RuleInput = Pick<RecurringRule, 'account_id' | 'kind' | 'name' | 'amount_cents' | 'frequency' | 'start_date'> &
  Partial<Pick<RecurringRule, 'to_account_id' | 'category_id' | 'payee' | 'day_of_month' | 'day_of_week' | 'end_date' | 'posting'>>

export function saveRule(ledgerId: string, input: RuleInput, before?: RecurringRule): Command {
  const fields = {
    account_id: input.account_id,
    kind: input.kind,
    to_account_id: input.to_account_id ?? null,
    category_id: input.category_id ?? null,
    name: clean(input.name) ?? '',
    payee: clean(input.payee),
    amount_cents: input.amount_cents,
    frequency: input.frequency,
    day_of_month: input.day_of_month ?? null,
    day_of_week: input.day_of_week ?? null,
    start_date: input.start_date,
    end_date: input.end_date ?? null,
    posting: input.posting ?? ('confirm' as const),
  }
  const rule: RecurringRule = before
    ? next(before, fields)
    : { id: newId(), ledger_id: ledgerId, ...fields, removed_at: null, version: 1, updated_at: now() }
  return {
    name: 'save_rule',
    args: { ledger_id: ledgerId, id: rule.id, ...fields, expected_version: before?.version ?? null },
    rows: { recurring_rule: rule },
  }
}

/** Nothing falls after `lastDate`. Saving the rule without an end date starts it again. */
export function stopRule(rule: RecurringRule, lastDate: string): Command {
  return {
    name: 'stop_rule',
    args: { id: rule.id, expected_version: rule.version, last_date: lastDate },
    rows: { recurring_rule: next(rule, { end_date: lastDate }) },
  }
}

/** Takes a rule out of use for good. The transactions it made stay. */
export function removeRule(rule: RecurringRule): Command {
  return {
    name: 'remove_rule',
    args: { id: rule.id, expected_version: rule.version },
    rows: { recurring_rule: next(rule, { removed_at: rule.removed_at ?? now() }) },
  }
}

/** What really happened, where it isn't what the rule said. The amount has the rule's sign. */
export type PostInput = Pick<Txn, 'date'> & Pick<Line, 'amount_cents'>

/** Makes the transaction an occurrence stands for. It's edited and deleted like any other from then on. */
export function postOccurrence(ledgerId: string, occurrence: Occurrence, { date, amount_cents }: PostInput): Command {
  const { rule_id, occurrence_date, kind, account_id, to_account_id, category_id, payee } = occurrence
  const txn: Txn = {
    ...{ id: newId(), ledger_id: ledgerId, kind, date, payee, memo: null, cleared: false, rule_id, occurrence_date },
    ...{ deleted_at: null, version: 1, updated_at: now() },
  }
  const line = (account_id: string, category_id: string | null, amount_cents: number): Line => ({
    ...{ id: newId(), ledger_id: ledgerId, txn_id: txn.id, account_id, category_id, amount_cents, memo: null },
  })
  return {
    name: 'post_occurrence',
    args: { rule_id, occurrence_date, txn_id: txn.id, amount_cents, date },
    rows: {
      txn,
      txn_line:
        kind === 'transfer' ? [line(account_id, null, -amount_cents), line(to_account_id ?? '', null, amount_cents)] : [line(account_id, category_id, amount_cents)],
    },
  }
}

const occurrenceOf = ({ rule_id, occurrence_date }: OccurrenceSkip): OccurrenceSkip => ({ rule_id, occurrence_date })

/** Says an occurrence won't happen. */
export const skipOccurrence = (occurrence: OccurrenceSkip): Command => ({
  name: 'skip_occurrence',
  args: { ...occurrenceOf(occurrence) },
  rows: { occurrence_skip: occurrenceOf(occurrence) },
})

/** Undoes a skip, so the occurrence is pending again. */
export const unskipOccurrence = (occurrence: OccurrenceSkip): Command => ({
  name: 'unskip_occurrence',
  args: { ...occurrenceOf(occurrence) },
  rows: { deleted_occurrence_skip: occurrenceOf(occurrence) },
})

export interface PlanInput extends Pick<PlannedAmount, 'category_id' | 'planned_cents'> {
  /** The amount it replaces, as the person saw it when they started. */
  before?: PlannedAmount
}

/** Sets planned amounts in one month, given as its first day. The other categories keep theirs. */
export function setPlan(ledgerId: string, month: string, amounts: PlanInput[]): Command {
  const plan = amounts.map(({ category_id, planned_cents, before }): PlannedAmount =>
    before ? next(before, { planned_cents }) : { ledger_id: ledgerId, category_id, month, planned_cents, version: 1, updated_at: now() },
  )
  return { name: 'set_plan', args: { ledger_id: ledgerId, month, amounts: plannedArgs(plan) }, rows: { plan } }
}

/** How `set_plan` takes the amounts it's to end up with. The first version of one replaces nothing. */
export const plannedArgs = (plan: PlannedAmount[]) =>
  plan.map(({ category_id, planned_cents, version }) => ({ category_id, planned_cents, expected_version: version - 1 || null }))

/** An occurrence has no id of its own: it's a rule and a date. */
export const occurrenceKey = ({ rule_id, occurrence_date }: { rule_id: string | null; occurrence_date: string | null }): string => `${rule_id} ${occurrence_date}`

/** The tables whose records have a version. */
export type RecordTable = 'account' | 'category' | 'txn' | 'recurring_rule'

/** The one record a command changes. Commands for the same record depend on each other. */
export function changedRecord({ account, category, txn, recurring_rule, ...rows }: Rows): { table: RecordTable | null; id: string } {
  if (account) return { table: 'account', id: account.id }
  if (category) return { table: 'category', id: category.id }
  if (txn) return { table: 'txn', id: txn.id }
  if (recurring_rule) return { table: 'recurring_rule', id: recurring_rule.id }
  // A skip is there or it isn't. It has no version.
  const skip = rows.occurrence_skip ?? rows.deleted_occurrence_skip
  if (skip) return { table: null, id: occurrenceKey(skip) }
  // Each planned amount has a version, but they're sent together, so a month's changes wait for each other.
  if (rows.plan?.[0]) return { table: null, id: `plan ${rows.plan[0].month}` }
  throw new Error('a command has to change something')
}

/** The transaction in a command's rows, with its lines. */
export const toTransaction = ({ txn, txn_line }: Rows): Transaction | undefined => txn && { ...txn, lines: txn_line ?? [] }
