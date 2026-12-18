import type { RecurringRule } from './rows.ts'

/** Whether a rule does anything to an account. A transfer does something to both. */
export const touches = (rule: Pick<RecurringRule, 'account_id' | 'to_account_id'>, accountId: string): boolean =>
  rule.account_id === accountId || rule.to_account_id === accountId

/*
 * The dates a rule falls on, worked out the way budget.rule_dates does it. schedule.test.ts compares
 * the two. The server's answer is the one that counts: this is for a form that has to say something
 * before the rule is saved.
 */

export type Schedule = Pick<RecurringRule, 'frequency' | 'day_of_month' | 'day_of_week' | 'start_date' | 'end_date'>

const DAY_MS = 86_400_000
const LAST_DATE = '2999-12-31'

const dateOf = (time: number) => new Date(time).toISOString().slice(0, 10)
/** Months count from 0 here, and one past the end of a year is in the next. */
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const dayOrLast = (year: number, month: number, day: number) => dateOf(Date.UTC(year, month, Math.min(day, daysIn(year, month))))

/** 0 is Sunday. */
export const weekdayOf = (date: string) => new Date(Date.parse(date)).getUTCDay()
export const dayOf = (date: string) => Number(date.slice(8))
export const isLastOfMonth = (date: string) => dayOf(date) === daysIn(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1)

/** The first date a rule falls on from a date on, that date included. Null if there are no more. */
export function nextOn(rule: Schedule, from: string): string | null {
  const first = from > rule.start_date ? from : rule.start_date
  const date = firstFrom(rule, first)
  return date > (rule.end_date ?? LAST_DATE) ? null : date
}

function firstFrom({ frequency, day_of_month, day_of_week, start_date }: Schedule, first: string): string {
  const [year, month] = [Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1]
  if (frequency === 'monthly') {
    const date = dayOrLast(year, month, day_of_month ?? 1)
    return date >= first ? date : dayOrLast(year, month + 1, day_of_month ?? 1)
  }
  if (frequency === 'yearly') {
    const startMonth = Number(start_date.slice(5, 7)) - 1
    const date = dayOrLast(year, startMonth, dayOf(start_date))
    return date >= first ? date : dayOrLast(year + 1, startMonth, dayOf(start_date))
  }
  const step = (frequency === 'weekly' ? 7 : 14) * DAY_MS
  const anchor = Date.parse(start_date) + (((day_of_week ?? 0) - weekdayOf(start_date) + 7) % 7) * DAY_MS
  return dateOf(anchor + Math.max(0, Math.ceil((Date.parse(first) - anchor) / step)) * step)
}
