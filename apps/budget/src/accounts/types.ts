import type { AccountType } from '../data/rows.ts'

/** What each kind of account is called, in the order they're offered. */
export const ACCOUNT_TYPES: Record<AccountType, string> = {
  checking: 'checking',
  savings: 'savings',
  cash: 'cash',
  credit: 'credit card',
}
