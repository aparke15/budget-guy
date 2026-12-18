import { expect, it } from 'vitest'
import type { Category, PlannedAmount } from '../data/rows.ts'
import { describe as say, planRows, totals, type PlanRow } from './month.ts'

const category = (id: string, kind: Category['kind'] = 'expense', archived_at: string | null = null): Category => ({
  ...{ id, ledger_id: 'ledger', name: id, kind, group_name: null, color: null, archived_at, version: 1, updated_at: '' },
})
const planned = (cents: Record<string, number>) =>
  new Map(Object.entries(cents).map(([category_id, planned_cents]) => [category_id, { category_id, planned_cents } as PlannedAmount]))
const row = (kind: Category['kind'], planned: number, actual: number): PlanRow => ({ category: category('c', kind), kind, planned, actual })

it('lists what is in use, and what was archived only if it is part of the month', () => {
  const archived = ['old', 'old but planned', 'old but spent on'].map((id) => category(id, 'expense', '2026-12-01'))
  const rows = planRows([category('food'), ...archived], planned({ old: 0, 'old but planned': 100 }), new Map([['old but spent on', 50]]))
  expect(rows.map((row) => [row.category.id, row.planned, row.actual])).toEqual([
    ['food', 0, 0],
    ['old but planned', 100, 0],
    ['old but spent on', 0, 50],
  ])
})

it('adds up a month', () => {
  const spending = [row('expense', 400, 250), row('expense', 0, 30)]
  expect(totals([...spending, row('income', 1000, 200)])).toEqual({ spent: 280, toSpend: 400, earned: 200, toEarn: 1000, left: 600 })
  // Without a plan for income, what came in is all there is to plan with.
  expect(totals([...spending, row('income', 0, 200)]).left).toBe(-200)
})

it('says how a category is doing without needing a color', () => {
  const words = (item: PlanRow, isPast = false) => Object.values(say(item, 'USD', isPast))
  expect(words(row('expense', 40_000, 25_000))).toEqual(['$250.00 of $400.00', '$150.00 left', false])
  expect(words(row('expense', 40_000, 40_000))).toEqual(['$400.00 of $400.00', '$0.00 left', false])
  expect(words(row('expense', 40_000, 41_250))).toEqual(['$412.50 of $400.00', '$12.50 over', true])
  expect(words(row('expense', 40_000, -500))).toEqual(['-$5.00 of $400.00', '$405.00 left', false])
  expect(words(row('income', 300_000, 20_000))).toEqual(['$200.00 of $3,000.00', '$2,800.00 to come', false])
  expect(words(row('income', 300_000, 20_000), true)).toEqual(['$200.00 of $3,000.00', '$2,800.00 short', false])
  expect(words(row('income', 300_000, 310_000))).toEqual(['$3,100.00 of $3,000.00', '$100.00 more', false])
  expect(words(row('expense', 0, 2_500))).toEqual(['$25.00 spent, nothing planned', '', false])
  expect(words(row('income', 0, 0))).toEqual(['nothing planned', '', false])
})
