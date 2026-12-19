import { expect, it } from 'vitest'
import type { Schedule } from '../data/schedule.ts'
import { describeSchedule } from './describe.ts'

const monthly = (day_of_month: number, start_date = '2026-01-01', end_date: string | null = null): Schedule => ({ frequency: 'monthly', day_of_month, day_of_week: null, start_date, end_date })
const weekly = (day_of_week: number, start_date = '2026-01-01', frequency: 'weekly' | 'biweekly' = 'weekly'): Schedule => ({
  frequency,
  day_of_month: null,
  day_of_week,
  start_date,
  end_date: null,
})
const yearly = (start_date: string, end_date: string | null = null): Schedule => ({ frequency: 'yearly', day_of_month: null, day_of_week: null, start_date, end_date })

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
