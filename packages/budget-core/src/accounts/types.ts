import type { AccountType } from '../data/rows.ts'

/** What each kind of account is called, in the order they're offered. */
export const ACCOUNT_TYPES: Record<AccountType, string> = {
  checking: 'checking',
  savings: 'savings',
  cash: 'cash',
  credit: 'credit card',
}

/** Which side of zero a balance is on. It stands in for a sign, which phone number pads don't have. */
export type BalanceSide = 'has' | 'owes'

export const BALANCE_SIDES: { value: BalanceSide; label: string }[] = [
  { value: 'has', label: 'money i have' },
  { value: 'owes', label: 'money i owe' },
]
