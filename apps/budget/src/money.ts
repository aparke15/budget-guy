const formats = new Map<string, Intl.NumberFormat>()

/** Cents as text, such as "-$4.50". The sign is always there: color alone never says which way money went. */
export function formatCents(cents: number, currency: string): string {
  let format = formats.get(currency)
  if (!format) {
    format = new Intl.NumberFormat('en-US', { style: 'currency', currency })
    formats.set(currency, format)
  }
  return format.format(cents / 100)
}
