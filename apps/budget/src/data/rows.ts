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

/** What a command changed, by table name. A list of changed records has at most one of each today. */
export interface Rows {
  account?: Account
  category?: Category
  txn?: Txn
  txn_line?: Line[]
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
