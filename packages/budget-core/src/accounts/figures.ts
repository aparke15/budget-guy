import type { Account, Projection } from '../data/rows.ts'
import { formatDate } from '../dates.ts'
import { formatCents } from '../money.ts'

export interface Figures {
  /** What checking, savings and cash accounts hold between them. */
  cash: number
  /** What credit cards owe between them, as a positive amount. Below zero if they were overpaid. */
  owed: number
  net: number
}

/** Adds up some accounts. `centsIn` gives what's in one, and an account without a figure yet counts as empty. */
export function addUp(accounts: Account[], centsIn: (accountId: string) => number | undefined): Figures {
  const sum = (isCard: boolean) =>
    accounts.filter((account) => (account.type === 'credit') === isCard).reduce((cents, { id }) => cents + (centsIn(id) ?? 0), 0)
  // Taken from zero, because minus zero would read "-$0.00".
  const [cash, owed] = [sum(false), 0 - sum(true)]
  return { cash, owed, net: cash - owed }
}

/**
 * What to know about an account besides its balance: what's left to spend on a card with a limit, or
 * how low the balance gets in the next 30 days. Nothing if it doesn't go lower than it is now.
 */
export function outlook(
  { type, credit_limit_cents: limit }: Account,
  { current_cents, low_cents, low_date }: Projection,
  currency: string,
  today: string,
): { text: string; isBad: boolean } | null {
  const money = (cents: number) => formatCents(cents, currency)
  if (type === 'credit') {
    if (limit === null) return null
    // A card that was overpaid has its whole limit.
    const available = limit + Math.min(current_cents, 0)
    return available < 0 ? { text: `${money(-available)} over its limit`, isBad: true } : { text: `${money(available)} available`, isBad: false }
  }
  if (low_cents >= current_cents) return null
  return { text: `low point ${money(low_cents)}, ${formatDate(low_date, today, { weekday: false })}`, isBad: low_cents < 0 }
}
