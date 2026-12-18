/*
 * Dates are YYYY-MM-DD text, as the database has them. They sort as text, and no time zone can move
 * one to the day before.
 */

/** The current date where the ledger is kept, whatever the device's own time zone is. */
export function todayIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

const DAY_MS = 86_400_000

export const addDays = (date: string, days: number): string => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10)

/** The first day of the month a date is in, which is how a month is given. */
export const monthOf = (date: string): string => `${date.slice(0, 7)}-01`

export function addMonths(month: string, months: number): string {
  const first = new Date(month)
  first.setUTCMonth(first.getUTCMonth() + months)
  return first.toISOString().slice(0, 10)
}

/** A month to read, such as "december", with the year when it isn't this one. */
export function formatMonth(month: string, today: string): string {
  const year = month.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric'
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year }).format(Date.parse(month)).toLowerCase()
}

const DAYS: Record<number, string> = { [-1]: 'yesterday', 0: 'today', 1: 'tomorrow' }

/** A date to read, such as "today" or "fri, dec 18", with the year when it isn't this one. */
export function formatDate(date: string, today: string, { weekday = true } = {}): string {
  const day = DAYS[(Date.parse(date) - Date.parse(today)) / DAY_MS]
  if (day) return day
  const year = date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric'
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...(weekday && { weekday: 'short' }), month: 'short', day: 'numeric', year })
    .format(Date.parse(date))
    .toLowerCase()
}

/** When something was read, to the minute, on this device's clock: "9:41 am", or with its date if that isn't today. */
export function formatTime(time: number, now = Date.now()): string {
  const sameDay = new Date(time).toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat('en-US', { ...(!sameDay && { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' })
    .format(time)
    .toLowerCase()
}
