import { expect, it } from 'vitest'
import { saveRule, type RuleInput } from '../data/commands.ts'
import type { RecurringRule } from '../data/rows.ts'
import { blankValues, canBeLastDay, toInput, valuesOf, type Values } from './values.ts'

const TODAY = '2026-12-15'
const ruleOf = (input: RuleInput): RecurringRule => saveRule('ledger', input).rows.recurring_rule!
const rent = ruleOf({ account_id: 'checking', kind: 'standard', name: 'rent', payee: 'rent', category_id: 'home', amount_cents: -90_000, frequency: 'monthly', day_of_month: 1, start_date: '2026-03-01' })

const read = (values: Values, rule?: RecurringRule): RuleInput => {
  const form = toInput(values, rule && { rule, opened: valuesOf(rule, TODAY), today: TODAY })
  if ('issues' in form) throw new Error(form.issues[0]?.message)
  return form.input
}
const edit = (rule: RecurringRule, change: Partial<Values>) => read({ ...valuesOf(rule, TODAY), ...change }, rule)

it('takes the day of the week or month from the next date', () => {
  const values = { ...blankValues({ next: '2026-12-18', accountId: 'checking' }), name: 'gym', amount: '12.50', categoryId: 'fun' }
  expect(read(values)).toEqual({
    account_id: 'checking',
    kind: 'standard',
    name: 'gym',
    payee: 'gym',
    category_id: 'fun',
    amount_cents: -1250,
    frequency: 'monthly',
    start_date: '2026-12-18',
    day_of_month: 18,
    day_of_week: null,
    end_date: null,
    posting: 'confirm',
  })
  expect(read({ ...values, frequency: 'biweekly' })).toMatchObject({ day_of_month: null, day_of_week: 5 })
  expect(read({ ...values, frequency: 'yearly' })).toMatchObject({ day_of_month: null, day_of_week: null })
  // Left empty, it's for the check to say.
  expect(read({ ...values, next: '' })).toMatchObject({ start_date: '', day_of_month: null })
})

it('can mean the last day of every month', () => {
  const values = { ...blankValues({ next: '2026-11-30', accountId: 'checking' }) }
  expect(canBeLastDay(values)).toBe(true)
  expect(read(values)).toMatchObject({ day_of_month: 30 })
  expect(read({ ...values, lastDay: true })).toMatchObject({ day_of_month: 31 })
  // Ticked, then moved to a day in the middle.
  expect(read({ ...values, lastDay: true, next: '2026-11-20' })).toMatchObject({ day_of_month: 20 })
  expect(canBeLastDay({ ...values, next: '2026-12-31' })).toBe(false)
  expect(canBeLastDay({ ...values, next: '2026-11-29' })).toBe(false)
  expect(canBeLastDay({ ...values, frequency: 'weekly' })).toBe(false)
})

it('keeps the schedule of a rule when only something else changed', () => {
  expect(valuesOf(rent, TODAY)).toMatchObject({ side: 'out', amount: '900.00', next: '2027-01-01', payee: null })
  expect(edit(rent, { amount: '950' })).toMatchObject({ amount_cents: -95_000, start_date: '2026-03-01', day_of_month: 1 })
  // On the 30th, and the form says 28 february. That mustn't make it the 28th.
  const late = ruleOf({ ...rent, day_of_month: 30, start_date: '2027-02-01' })
  expect(valuesOf(late, TODAY).next).toBe('2027-02-28')
  expect(edit(late, { name: 'x' })).toMatchObject({ start_date: '2027-02-01', day_of_month: 30 })
})

it('starts from the next date when the schedule changed, so nothing before it was missed', () => {
  expect(edit(rent, { next: '2027-01-05' })).toMatchObject({ start_date: '2027-01-05', day_of_month: 5 })
  expect(edit(rent, { frequency: 'weekly' })).toMatchObject({ start_date: '2027-01-01', day_of_week: 5, day_of_month: null })
})

it('starts an ended rule again from its next date', () => {
  const ended = { ...rent, end_date: '2026-06-10' }
  expect(valuesOf(ended, TODAY)).toMatchObject({ next: '2027-01-01', end: '2026-06-10' })
  expect(edit(ended, { end: '' })).toMatchObject({ start_date: '2027-01-01', day_of_month: 1, end_date: null })
  expect(edit(ended, { name: 'old rent' })).toMatchObject({ start_date: '2026-03-01', end_date: '2026-06-10' })
  // Stopped today, and that was a mistake. What's pending today stays so.
  expect(edit({ ...rent, end_date: TODAY }, { end: '' })).toMatchObject({ start_date: '2026-03-01', end_date: null })
})

it('asks who it is paid to only when that says more than the name', () => {
  const named = ruleOf({ ...rent, payee: 'Landlord LLC' })
  expect(valuesOf(named, TODAY).payee).toBe('Landlord LLC')
  expect(edit(named, { name: 'the flat' })).toMatchObject({ name: 'the flat', payee: 'Landlord LLC' })
  expect(edit(rent, { name: 'the flat' })).toMatchObject({ name: 'the flat', payee: 'the flat' })
})

it('makes a transfer without a payee or a category', () => {
  const input = edit(rent, { side: 'transfer', toAccountId: 'visa' })
  expect(input).toMatchObject({ kind: 'transfer', to_account_id: 'visa', amount_cents: 90_000 })
  expect(input.payee ?? input.category_id ?? null).toBeNull()
  expect(valuesOf(ruleOf(input), TODAY)).toMatchObject({ side: 'transfer', accountId: 'checking', toAccountId: 'visa', categoryId: '' })
})

it("says when the amount can't be read", () => {
  expect(toInput({ ...blankValues({ next: TODAY, accountId: 'a' }), amount: '1.234' })).toMatchObject({ issues: [{ path: ['amount_cents'] }] })
})
