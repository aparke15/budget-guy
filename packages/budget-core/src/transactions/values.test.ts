import { describe, expect, it } from 'vitest'
import type { Transaction, TxnKind } from '../data/rows.ts'
import { blankValues, leftToShare, toInput, valuesOf, withoutPart, withPart, type Values } from './values.ts'

const blank = blankValues({ date: '2026-12-15', accountId: 'checking' })
const input = (change: Partial<Values>, kind?: TxnKind) => {
  const result = toInput({ ...blank, ...change }, kind)
  if ('issues' in result) throw new Error(result.issues.map((issue) => issue.message).join())
  return result.input
}
const problems = (change: Partial<Values>) => {
  const result = toInput({ ...blank, ...change })
  return 'issues' in result ? result.issues.map((issue) => [issue.message, issue.path?.join('.')]) : []
}
const transaction = (kind: TxnKind, lines: [account: string, category: string | null, cents: number][]): Transaction => ({
  id: 'txn',
  ledger_id: 'ledger',
  kind,
  date: '2026-12-01',
  payee: 'shop',
  memo: null,
  cleared: true,
  rule_id: null, occurrence_date: null, deleted_at: null,
  version: 1,
  updated_at: '',
  lines: lines.map(([account_id, category_id, amount_cents], n) => ({
    id: `line ${n}`,
    ledger_id: 'ledger',
    txn_id: 'txn',
    account_id,
    category_id,
    amount_cents,
    memo: null,
  })),
})

describe('toInput', () => {
  it('gives the amount its sign', () => {
    expect(input({ amount: '4.50', categoryId: 'food' }).lines).toEqual([{ account_id: 'checking', category_id: 'food', amount_cents: -450 }])
    expect(input({ side: 'in', amount: '4.50', categoryId: 'pay' }).lines[0]?.amount_cents).toBe(450)
  })
  it('moves a transfer out of one account and into the other', () => {
    expect(input({ side: 'transfer', amount: '20', toAccountId: 'savings', categoryId: 'left over' })).toMatchObject({
      kind: 'transfer',
      lines: [
        { account_id: 'checking', amount_cents: -2000 },
        { account_id: 'savings', amount_cents: 2000 },
      ],
    })
  })
  it('keeps an opening balance one', () => {
    expect(input({ side: 'in', amount: '20' }, 'opening')).toMatchObject({ kind: 'opening', lines: [{ category_id: null, amount_cents: 2000 }] })
  })
  it('says which amounts it cannot read', () => {
    expect(problems({ amount: 'ten' })).toEqual([["that isn't an amount.", 'lines.0.amount_cents']])
    const parts = [
      { key: 'a', amount: '5', categoryId: 'food', memo: '' },
      { key: 'b', amount: '5.555', categoryId: 'home', memo: '' },
    ]
    expect(problems({ amount: '10', parts })).toEqual([["that isn't an amount.", 'lines.1.amount_cents']])
  })
  it('only takes parts that add up', () => {
    const parts = [
      { key: 'a', amount: '12', categoryId: 'food', memo: ' lunch ' },
      { key: 'b', amount: '-2', categoryId: 'food', memo: '' },
    ]
    expect(input({ amount: '10', parts }).lines.map((line) => line.amount_cents)).toEqual([-1200, 200])
    expect(problems({ amount: '11', parts })).toEqual([["the parts don't add up to the amount.", 'lines']])
  })
})

it.each([
  transaction('standard', [['checking', 'food', -450]]),
  transaction('standard', [['checking', 'food', 450]]),
  transaction('standard', [
    ['checking', 'food', -1200],
    ['checking', 'home', -300],
    ['checking', 'food', 200],
  ]),
  transaction('standard', [
    ['checking', 'pay', 1200],
    ['checking', 'tax', -300],
  ]),
  transaction('transfer', [
    ['savings', null, 2000],
    ['checking', null, -2000],
  ]),
  transaction('opening', [['visa', null, -2000]]),
  transaction('adjustment', [['checking', null, 5]]),
])('saves what it opened when nothing is changed: %#', (before) => {
  const result = toInput(valuesOf(before), before.kind)
  if ('issues' in result) throw new Error(result.issues[0]?.message)
  const same = (lines: { account_id: string; category_id?: string | null; amount_cents: number }[]) =>
    lines.map((line) => [line.account_id, line.category_id ?? null, line.amount_cents]).sort()
  expect(result.input).toMatchObject({ kind: before.kind, date: before.date, payee: 'shop', memo: '', cleared: true })
  expect(same(result.input.lines)).toEqual(same(before.lines))
})

describe('splitting', () => {
  it('starts with what is picked, and gives each new part what is left', () => {
    let values = withPart({ ...blank, amount: '10', categoryId: 'food' })
    expect(values.parts).toMatchObject([{ amount: '10', categoryId: 'food' }, { amount: '' }])
    values = { ...values, parts: values.parts!.map((part, n) => ({ ...part, amount: n === 0 ? '6' : '1.50' })) }
    expect(leftToShare(values)).toBe(250)
    values = withPart(values)
    expect(values.parts?.[2]?.amount).toBe('2.50')
    expect(leftToShare(values)).toBe(0)
    expect(withPart(values).parts?.[3]?.amount).toBe('')
  })
  it('stops being a split when one part is left', () => {
    const values = withPart({ ...blank, amount: '10', categoryId: 'food' })
    expect(withoutPart(values, values.parts![1]!.key)).toMatchObject({ parts: null, categoryId: 'food', amount: '10' })
  })
})
