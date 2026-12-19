/*
 * A date in the budget is a day, "2026-12-17", with no time or place. iOS' date picker works with
 * moments in the phone's own time, so a day goes in and comes out as that day there.
 */

/** Midnight on that day, on this phone. Anything that isn't a day is today. */
export function dateOf(day: string): Date {
  const [year, month, date] = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.split('-').map(Number) : []
  const made = new Date(year ?? NaN, (month ?? NaN) - 1, date ?? NaN)
  return Number.isNaN(made.getTime()) ? new Date() : made
}

const two = (n: number) => String(n).padStart(2, '0')

/** The day it is on this phone at that moment. */
export const dayOf = (date: Date): string => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
