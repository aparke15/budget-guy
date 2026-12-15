import { expect, it } from 'vitest'
import { addMonths, formatDate, formatMonth, monthOf, todayIn } from './dates.ts'

it("gives the ledger's date, not the device's", () => {
  const now = new Date('2026-12-15T03:30:00Z')
  expect(todayIn('UTC', now)).toBe('2026-12-15')
  expect(todayIn('America/New_York', now)).toBe('2026-12-14')
  expect(todayIn('Pacific/Auckland', new Date('2026-12-31T12:00:00Z'))).toBe('2027-01-01')
})

it('names the days around today', () => {
  expect(formatDate('2026-12-15', '2026-12-15')).toBe('today')
  expect(formatDate('2026-12-14', '2026-12-15')).toBe('yesterday')
  expect(formatDate('2027-01-01', '2026-12-31')).toBe('tomorrow')
})

it('writes any other date, with the year when it is another one', () => {
  expect(formatDate('2026-12-18', '2026-12-15')).toBe('fri, dec 18')
  expect(formatDate('2025-12-18', '2026-12-15')).toBe('thu, dec 18, 2025')
  expect(formatDate('2026-12-18', '2026-12-15', { weekday: false })).toBe('dec 18')
})

it('steps through months, and names them', () => {
  expect(monthOf('2026-12-31')).toBe('2026-12-01')
  expect(addMonths('2026-12-01', 1)).toBe('2027-01-01')
  expect(addMonths('2026-01-01', -1)).toBe('2025-12-01')
  expect(formatMonth('2026-12-01', '2026-12-15')).toBe('december')
  expect(formatMonth('2027-01-01', '2026-12-15')).toBe('january 2027')
})
