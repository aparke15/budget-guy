import { expect, it } from 'vitest'
import type { Line, Transaction } from '../data/rows.ts'
import { centsOf, describe } from './describe.ts'

const names = {
  accounts: new Map([
    ['checking', 'everyday'],
    ['visa', 'visa'],
  ]),
  categories: new Map([
    ['food', 'groceries'],
    ['home', 'home'],
  ]),
}
const made = (over: Partial<Transaction>, ...lines: [account: string, category: string | null, cents: number][]) =>
  ({
    ...{ kind: 'standard', payee: null, memo: null },
    ...over,
    lines: lines.map(([account_id, category_id, amount_cents]) => ({ account_id, category_id, amount_cents }) as Line),
  }) as Transaction
const said = (transaction: Transaction, accountId?: string) => Object.values(describe(transaction, accountId, names))

it('says who a transaction was with and what it was for', () => {
  const shop = made({ payee: 'corner shop', memo: 'party' }, ['checking', 'food', -100], ['checking', 'home', -250])
  expect(said(shop, 'checking')).toEqual(['corner shop', 'groceries, home · party'])
  expect(said(shop)).toEqual(['corner shop', 'everyday · groceries, home · party'])
  expect(centsOf(shop, 'checking')).toBe(-350)
  expect(centsOf(shop, undefined)).toBe(-350)
  // The account never stands in for a name.
  expect(said(made({}, ['checking', null, 100]))).toEqual(['transaction', 'everyday'])
  expect(said(made({ kind: 'opening' }, ['checking', null, 100]))).toEqual(['opening balance', 'everyday'])
  expect(said(made({ kind: 'opening' }, ['checking', null, 100]), 'checking')).toEqual(['opening balance', ''])
})

it('tells a transfer from where it is seen', () => {
  const payment = made({ kind: 'transfer' }, ['visa', null, 500], ['checking', null, -500])
  expect(said(payment, 'checking')).toEqual(['transfer to visa', ''])
  expect(said(payment, 'visa')).toEqual(['transfer from everyday', ''])
  expect(said(payment)).toEqual(['transfer from everyday to visa', ''])
  expect(said(made({ kind: 'transfer', payee: 'card payment' }, ['gone', null, 500], ['checking', null, -500]))).toEqual([
    'card payment',
    'transfer from everyday to another account',
  ])
  expect([centsOf(payment, 'checking'), centsOf(payment, 'visa'), centsOf(payment, undefined)]).toEqual([-500, 500, 500])
})
