// A copy of formatCents from apps/budget/src/money.ts, which can't be imported from an app. It moves
// into a shared package with the rest of the data layer; until then, keep the two the same.

const formats = new Map<string, Intl.NumberFormat>()

/** Cents as text, such as "-$4.50". The sign is always there: color alone never says which way money went. */
export function formatCents(cents: number, currency: string, { plus = false } = {}): string {
  const key = `${currency} ${plus}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat('en-US', { style: 'currency', currency, signDisplay: plus ? 'exceptZero' : 'negative' })
    formats.set(key, format)
  }
  return format.format(cents / 100)
}
