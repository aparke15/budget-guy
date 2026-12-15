import type { Transaction } from '../data/rows.ts'

export interface Names {
  accounts: Map<string, string>
  categories: Map<string, string>
}

/*
 * What happened is told as one account sees it, or, without an `accountId`, as a list of every
 * account's does. There it says which account, and a transfer is one thing that went from one to
 * another rather than money in or out.
 */

/** Where a transfer went, without the account that's looking: "transfer to visa", or "transfer from checking to visa". */
export function describeTransfer(from: string | null | undefined, to: string | null | undefined, accountId: string | undefined, { accounts }: Names): string {
  const name = (id: string | null | undefined) => accounts.get(id ?? '') ?? 'another account'
  return ['transfer', from !== accountId && `from ${name(from)}`, to !== accountId && `to ${name(to)}`].filter(Boolean).join(' ')
}

/** Who a transaction was with, and what it was for. */
export function describe({ kind, payee, memo, lines }: Transaction, accountId: string | undefined, names: Names): { title: string; detail: string } {
  const details: (string | null | undefined)[] = []
  if (kind === 'transfer') {
    const [from, to] = [lines.find((line) => line.amount_cents < 0), lines.find((line) => line.amount_cents > 0)]
    details.push(describeTransfer(from?.account_id, to?.account_id, accountId, names))
  } else if (kind === 'opening') {
    details.push('opening balance')
  } else {
    if (kind === 'adjustment') details.push('adjustment')
    const categories = new Set(lines.map((line) => names.categories.get(line.category_id ?? '')))
    details.push([...categories].filter(Boolean).join(', '))
  }
  details.push(memo)
  const [title = 'transaction', ...rest] = [payee, ...details].filter((text): text is string => Boolean(text))
  const account = accountId === undefined && kind !== 'transfer' && names.accounts.get(lines[0]?.account_id ?? '')
  return { title, detail: [account, ...rest].filter(Boolean).join(' · ') }
}

/** What a transaction did to the account's balance. Among every account's, a transfer is the amount that moved. */
export const centsOf = ({ kind, lines }: Transaction, accountId: string | undefined): number =>
  lines
    .filter((line) => (accountId !== undefined ? line.account_id === accountId : kind !== 'transfer' || line.amount_cents > 0))
    .reduce((sum, line) => sum + line.amount_cents, 0)
