/*
 * The records as the database returns them, with its column names. See GLOSSARY.md for the terms
 * and supabase/migrations for the rules.
 */

export interface Ledger {
  id: string
  name: string
  currency: string
  time_zone: string
}

export type AccountType = 'checking' | 'savings' | 'cash' | 'credit'

export interface Account {
  id: string
  ledger_id: string
  name: string
  type: AccountType
  credit_limit_cents: number | null
  sort: number
  archived_at: string | null
  version: number
  updated_at: string
}

export interface Category {
  id: string
  ledger_id: string
  name: string
  kind: 'income' | 'expense'
  group_name: string | null
  color: string | null
  archived_at: string | null
  version: number
  updated_at: string
}

export type TxnKind = 'standard' | 'transfer' | 'opening' | 'adjustment'

/** A transaction without its lines, which hold the amounts. */
export interface Txn {
  id: string
  ledger_id: string
  kind: TxnKind
  /** YYYY-MM-DD */
  date: string
  payee: string | null
  memo: string | null
  cleared: boolean
  /** The rule it was posted from, and the date the rule fell on. That date stays when `date` is changed. */
  rule_id: string | null
  occurrence_date: string | null
  deleted_at: string | null
  version: number
  updated_at: string
}

export interface Line {
  id: string
  ledger_id: string
  txn_id: string
  account_id: string
  category_id: string | null
  /** Negative is money out. */
  amount_cents: number
  memo: string | null
}

export interface Transaction extends Txn {
  lines: Line[]
}

export interface Balance {
  account_id: string
  /** Everything dated today or earlier. */
  current_cents: number
  /** Everything marked as cleared, whatever its date. */
  cleared_cents: number
}

/** A transaction as one account's register shows it. */
export interface RegisterRow {
  /** What it did to this account: a split's total, or one side of a transfer. */
  amount_cents: number
  /** The account's balance after it. Null until the server has worked it out. */
  balance_cents: number | null
  /** Its place in the register, counted from 1 at the oldest. Null until the server has said. */
  position: number | null
  transaction: Transaction
}

export type Frequency = 'weekly' | 'biweekly' | 'monthly' | 'yearly'

/** What happens to an account on a schedule. schedule.ts says which dates that comes to. */
export interface RecurringRule {
  id: string
  ledger_id: string
  /** The account it belongs to. For a transfer, where the money leaves. */
  account_id: string
  kind: 'standard' | 'transfer'
  to_account_id: string | null
  category_id: string | null
  name: string
  payee: string | null
  /** Negative is money out. A transfer's is always positive. */
  amount_cents: number
  frequency: Frequency
  /** Only for a monthly rule. In a month without that day, it's the last one. */
  day_of_month: number | null
  /** Only for a weekly or biweekly rule. 0 is Sunday. */
  day_of_week: number | null
  start_date: string
  /** The last date it can fall on. */
  end_date: string | null
  /** Whether it makes its transactions by itself, or each one waits to be confirmed. */
  posting: 'confirm' | 'auto'
  removed_at: string | null
  version: number
  updated_at: string
}

/** A date a recurring rule falls on that was neither posted nor skipped, with what the rule says then. */
export interface Occurrence
  extends Pick<RecurringRule, 'kind' | 'name' | 'payee' | 'account_id' | 'to_account_id' | 'category_id' | 'amount_cents' | 'posting'> {
  rule_id: string
  occurrence_date: string
}

export interface OccurrenceSkip {
  rule_id: string
  occurrence_date: string
}

/** Where an account's balance is heading over the next 30 days. */
export interface Projection {
  account_id: string
  current_cents: number
  /** On the last of those days. */
  projected_cents: number
  /** The lowest it gets on the way, today included, and the first date it does. */
  low_cents: number
  low_date: string
}

/** What a person means to spend or earn in a category in a month. It has no id: it's a category and a month. */
export interface PlannedAmount {
  ledger_id: string
  category_id: string
  /** The month's first day. */
  month: string
  planned_cents: number
  version: number
  updated_at: string
}

/** What really happened in a category in a month, up to today. */
export interface Actual {
  category_id: string
  /** Money spent for an expense category, and earned for an income one. A refund can take it below zero. */
  actual_cents: number
}

/** What a command changed, by table name. */
export interface Rows {
  account?: Account
  category?: Category
  txn?: Txn
  txn_line?: Line[]
  recurring_rule?: RecurringRule
  occurrence_skip?: OccurrenceSkip
  /** A skip that was undone. */
  deleted_occurrence_skip?: OccurrenceSkip
  /** Amounts for one month, at most one for a category. */
  plan?: PlannedAmount[]
}

export interface Issue {
  code: string
  /** A sentence the person can read. */
  message: string
  /** The argument it's about, such as ["lines", 0, "amount_cents"]. */
  path?: (string | number)[]
}

/** What the server said, and when it was asked. Anything saved after that may be missing from it. */
export interface Snapshot<T> {
  asOf: number
  rows: T[]
}
