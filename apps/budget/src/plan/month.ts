import type { Category, PlannedAmount } from '../data/rows.ts'
import { formatCents } from '../money.ts'

/** What was planned, and what happened, for money that goes out or comes in. Nothing planned is zero. */
export interface Amounts {
  kind: Category['kind']
  planned: number
  actual: number
}

/** A category in a month. */
export interface PlanRow extends Amounts {
  category: Category
}

/** Every category in use, and an archived one if it's part of the month. */
export const planRows = (categories: Category[], plan: ReadonlyMap<string, PlannedAmount>, actuals: ReadonlyMap<string, number>): PlanRow[] =>
  categories
    .map((category) => ({ category, kind: category.kind, planned: plan.get(category.id)?.planned_cents ?? 0, actual: actuals.get(category.id) ?? 0 }))
    .filter(({ category, planned, actual }) => category.archived_at === null || planned !== 0 || actual !== 0)

export interface Totals {
  spent: number
  toSpend: number
  earned: number
  toEarn: number
  /** What is expected to come in, less what is planned to go out. Without a plan for income, what came in so far. */
  left: number
}

export function totals(rows: Amounts[]): Totals {
  const sum = (kind: Category['kind'], of: 'planned' | 'actual') =>
    rows.reduce((cents, row) => (row.kind === kind ? cents + row[of] : cents), 0)
  const [spent, toSpend, earned, toEarn] = [sum('expense', 'actual'), sum('expense', 'planned'), sum('income', 'actual'), sum('income', 'planned')]
  return { spent, toSpend, earned, toEarn, left: (toEarn || earned) - toSpend }
}

/** How it's going, in words: "$250.00 of $400.00", and "$150.00 left". The second is empty without a plan. */
export function describe({ kind, planned, actual }: Amounts, currency: string, isPast: boolean): { progress: string; rest: string; isOver: boolean } {
  const money = (cents: number) => formatCents(cents, currency)
  const isSpending = kind === 'expense'
  if (planned === 0) {
    const happened = `${money(actual)} ${isSpending ? 'spent' : 'earned'}, nothing planned`
    return { progress: actual === 0 ? 'nothing planned' : happened, rest: '', isOver: false }
  }
  const left = planned - actual
  const words = isSpending ? { under: 'left', over: 'over' } : { under: isPast ? 'short' : 'to come', over: 'more' }
  return {
    progress: `${money(actual)} of ${money(planned)}`,
    rest: `${money(Math.abs(left))} ${left < 0 ? words.over : words.under}`,
    isOver: isSpending && left < 0,
  }
}
