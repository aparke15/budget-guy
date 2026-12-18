import { afterEach, expect, it, vi } from 'vitest'
import { dateOf, dayOf } from './day.ts'

afterEach(() => vi.unstubAllEnvs())

it.each(['Pacific/Kiritimati', 'America/Los_Angeles', 'UTC'])('gives back the day it was given, in %s', (zone) => {
  vi.stubEnv('TZ', zone)
  for (const day of ['2026-12-17', '2026-01-01', '2026-12-31', '2028-02-29', '2026-03-08', '2026-11-01']) {
    expect(dayOf(dateOf(day))).toBe(day)
  }
})

it('takes the day from the phone, not from UTC', () => {
  vi.stubEnv('TZ', 'America/Los_Angeles')
  // Eleven at night on the 17th there is already the 18th in UTC.
  expect(dayOf(new Date('2026-12-18T07:00:00Z'))).toBe('2026-12-17')
})

it('starts from today when there is no day yet', () => {
  expect(dayOf(dateOf(''))).toBe(dayOf(new Date()))
  expect(dayOf(dateOf('soon'))).toBe(dayOf(new Date()))
})
