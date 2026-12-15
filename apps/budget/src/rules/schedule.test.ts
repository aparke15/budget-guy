import type { PGlite } from '@kit/testing'
import { beforeAll, expect, it } from 'vitest'
import { startBudgetDatabase } from '../data/testing.ts'
import { describeSchedule, nextOn, type Schedule } from './schedule.ts'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

const monthly = (day_of_month: number, start_date = '2026-01-01', end_date: string | null = null): Schedule => ({ frequency: 'monthly', day_of_month, day_of_week: null, start_date, end_date })
const weekly = (day_of_week: number, start_date = '2026-01-01', frequency: 'weekly' | 'biweekly' = 'weekly'): Schedule => ({
  frequency,
  day_of_month: null,
  day_of_week,
  start_date,
  end_date: null,
})
const yearly = (start_date: string, end_date: string | null = null): Schedule => ({ frequency: 'yearly', day_of_month: null, day_of_week: null, start_date, end_date })

it.each<Schedule>([
  monthly(1),
  monthly(15, '2026-01-20'),
  monthly(31, '2027-11-30'),
  monthly(30, '2028-01-31'),
  monthly(29, '2026-02-01', '2026-05-28'),
  weekly(0),
  weekly(4),
  weekly(3, '2026-12-31'),
  weekly(5, '2026-01-03', 'biweekly'),
  weekly(6, '2026-01-03', 'biweekly'),
  yearly('2024-02-29'),
  yearly('2026-12-31', '2028-12-30'),
])('falls on the dates the database says: %j', async (schedule) => {
  const { rows } = await pg.query<{ d: string }>(
    `select d::text from budget.rule_dates(jsonb_populate_record(null::budget.recurring_rule, $1), '2025-12-01', '2029-03-05') d`,
    [JSON.stringify(schedule)],
  )
  const found: string[] = []
  for (let from = '2025-12-01'; ; ) {
    const date = nextOn(schedule, from)
    if (date === null || date > '2029-03-05') break
    found.push(date)
    from = new Date(Date.parse(date) + 86_400_000).toISOString().slice(0, 10)
  }
  expect(found.length).toBeGreaterThan(1)
  expect(found).toEqual(rows.map((row) => row.d))
})

it('says when in words', () => {
  const on = (schedule: Schedule, today = '2026-12-15') => describeSchedule(schedule, today)
  expect(on(weekly(5))).toBe('every friday')
  expect(on(weekly(5, '2026-12-04', 'biweekly'))).toBe('every other friday, next dec 18')
  expect([1, 2, 3, 4, 11, 22, 30].map((day) => on(monthly(day)))).toEqual(['1st', '2nd', '3rd', '4th', '11th', '22nd', '30th'].map((day) => `the ${day} of every month`))
  expect(on(monthly(31))).toBe('the last day of every month')
  expect(on(monthly(1, '2026-12-20'))).toBe('the 1st of every month, from jan 1, 2027')
  expect(on(monthly(1, '2026-01-01', '2026-12-31'))).toBe('the 1st of every month, until dec 31')
  expect(on(monthly(1, '2026-01-01', '2026-12-14'))).toBe('the 1st of every month, ended yesterday')
  expect(on(yearly('2024-02-29'))).toBe('every year on feb 29')
})
