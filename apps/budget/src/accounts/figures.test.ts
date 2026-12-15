import { expect, it } from 'vitest'
import type { Account, AccountType, Projection } from '../data/rows.ts'
import { addUp, outlook } from './figures.ts'

const account = (id: string, type: AccountType, credit_limit_cents: number | null = null) => ({ id, type, credit_limit_cents }) as Account

it('adds up cash, owed and net', () => {
  const accounts = [account('checking', 'checking'), account('wallet', 'cash'), account('visa', 'credit'), account('amex', 'credit')]
  const cents: Record<string, number> = { checking: 10_000, wallet: -500, visa: -4_000, amex: 1_000 }
  expect(addUp(accounts, (id) => cents[id])).toEqual({ cash: 9_500, owed: 3_000, net: 6_500 })
  // An overpaid card is owed to you.
  expect(addUp([account('amex', 'credit')], (id) => cents[id])).toEqual({ cash: 0, owed: -1_000, net: 1_000 })
  // Not minus zero, which would read "-$0.00".
  expect(Object.is(addUp(accounts, () => undefined).owed, 0)).toBe(true)
})

it('says what to know about an account', () => {
  const of = (some: Account, current_cents: number, low_cents = current_cents) =>
    outlook(some, { current_cents, low_cents, low_date: '2026-12-28' } as Projection, 'USD', '2026-12-15')
  const checking = account('checking', 'checking')
  expect(of(checking, 10_000)).toBeNull()
  expect(of(checking, 10_000, 2_500)).toEqual({ text: 'low point $25.00, dec 28', isBad: false })
  expect(of(checking, 10_000, -2_500)).toEqual({ text: 'low point -$25.00, dec 28', isBad: true })
  const card = account('visa', 'credit', 50_000)
  expect(of(card, -20_000, -30_000)).toEqual({ text: '$300.00 available', isBad: false })
  expect(of(card, 1_000)).toEqual({ text: '$500.00 available', isBad: false })
  expect(of(card, -50_100)).toEqual({ text: '$1.00 over its limit', isBad: true })
  expect(of(account('visa', 'credit'), -20_000, -30_000)).toBeNull()
})
