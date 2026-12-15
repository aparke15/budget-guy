import { describeTransfer, type Names } from '../accounts/describe.ts'
import type { RecurringRule } from '../data/rows.ts'
import { nextOn, type Schedule } from '../data/schedule.ts'
import { formatDate } from '../dates.ts'

const weekdayName = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' })
const dayAndMonth = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
const ordinals = new Intl.PluralRules('en-US', { type: 'ordinal' })
const ENDINGS: Partial<Record<Intl.LDMLPluralRule, string>> = { one: 'st', two: 'nd', few: 'rd' }
const ordinal = (n: number) => `${n}${ENDINGS[ordinals.select(n)] ?? 'th'}`

// The first of January 2023 was a Sunday.
const nameOfDay = (day: number | null) => weekdayName.format(Date.UTC(2023, 0, 1 + (day ?? 0))).toLowerCase()

/** How often, in words: "every other friday". */
export function repeats({ frequency, day_of_month, day_of_week, start_date }: Schedule): string {
  switch (frequency) {
    case 'weekly':
      return `every ${nameOfDay(day_of_week)}`
    case 'biweekly':
      return `every other ${nameOfDay(day_of_week)}`
    case 'monthly':
      return day_of_month === 31 ? 'the last day of every month' : `the ${ordinal(day_of_month ?? 1)} of every month`
    case 'yearly':
      return `every year on ${dayAndMonth.format(Date.parse(start_date)).toLowerCase()}`
  }
}

/** When a rule falls, in words: "every other friday, next dec 18" or "the 1st of every month, ended dec 1". */
export function describeSchedule(rule: Schedule, today: string): string {
  const { start_date, end_date, frequency } = rule
  const write = (date: string) => formatDate(date, today, { weekday: false })
  if (end_date && end_date < today) return `${repeats(rule)}, ended ${write(end_date)}`
  const next = nextOn(rule, today)
  const starts = start_date > today && next ? `, from ${write(next)}` : ''
  // Which of the two fridays can't be told from the rest.
  const turn = frequency === 'biweekly' && !starts && next ? `, next ${write(next)}` : ''
  return `${repeats(rule)}${starts}${turn}${end_date ? `, until ${write(end_date)}` : ''}`
}

/** What a rule, or one of its occurrences, is about and does to the balance. `accountId` is as in accounts/describe.ts. */
export function seenFrom(
  { kind, account_id, to_account_id, category_id, amount_cents }: Pick<RecurringRule, 'kind' | 'account_id' | 'to_account_id' | 'category_id' | 'amount_cents'>,
  accountId: string | undefined,
  names: Names,
): { about: string; cents: number } {
  if (kind === 'transfer') {
    return { about: describeTransfer(account_id, to_account_id, accountId, names), cents: account_id === accountId ? -amount_cents : amount_cents }
  }
  const account = accountId === undefined && names.accounts.get(account_id)
  return { about: [account, names.categories.get(category_id ?? '')].filter(Boolean).join(' · '), cents: amount_cents }
}
