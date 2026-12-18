const formats = new Map<string, Intl.NumberFormat>()

/**
 * Whether the engine knows `signDisplay: 'negative'`, which is newer than the rest: a phone's may
 * not, and says so by throwing. Without it, 'auto' writes the same thing for everything but a zero
 * with a minus, which `formatCents` then never gives it.
 */
export function knowsNegative(make: (options: Intl.NumberFormatOptions) => unknown = (options) => new Intl.NumberFormat('en-US', options)): boolean {
  try {
    make({ signDisplay: 'negative' })
    return true
  } catch {
    return false
  }
}
const quiet = knowsNegative() ? 'negative' : 'auto'

/**
 * Cents as text, such as "-$4.50". The sign is always there: color alone never says which way money
 * went. `plus` also marks money coming in, such as "+$4.50", for where it stands next to money going
 * out.
 */
export function formatCents(cents: number, currency: string, { plus = false } = {}): string {
  const key = `${currency} ${plus}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', { style: 'currency', currency, signDisplay: plus ? 'exceptZero' : quiet })
    formats.set(key, format)
  }
  // Never a zero with a minus, which only 'negative' would write without one.
  return format.format(cents / 100 || 0)
}

/**
 * Cents from what someone typed, or null if it isn't an amount. It reads "$1,234.50" and "12,5",
 * because a phone set to some regions has only a comma to type. A third decimal isn't rounded away:
 * that would save something other than what they see.
 */
export function parseCents(text: string): number | null {
  const typed = text.replace(/[\s$]/g, '')
  const plain = /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(typed) ? typed.replaceAll(',', '') : typed.replace(',', '.')
  const [, whole = '', decimals = ''] = /^(\d*)\.?(\d{0,2})$/.exec(plain) ?? []
  if (!whole && !decimals) return null
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

/** Cents as they'd be typed, without a sign: "4.50". */
export const typedCents = (cents: number): string => (Math.abs(cents) / 100).toFixed(2)
