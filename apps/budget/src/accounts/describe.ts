import type { Transaction } from '../data/rows.ts'

/** Names by id, to look up what a record points at. */
export const namesOf = (rows: { id: string; name: string }[] = []) => new Map(rows.map((row) => [row.id, row.name]))

/** Who a transaction was with, and what it was for, as one account's register says it. */
export function describe(
  { kind, payee, memo, lines }: Transaction,
  accountId: string,
  names: { accounts: Map<string, string>; categories: Map<string, string> },
): { title: string; detail: string } {
  const details: (string | null | undefined)[] = []
  if (kind === 'transfer') {
    const mine = lines.find((line) => line.account_id === accountId)
    const other = lines.find((line) => line.account_id !== accountId)
    const name = names.accounts.get(other?.account_id ?? '') ?? 'another account'
    details.push(`transfer ${(mine?.amount_cents ?? 0) < 0 ? 'to' : 'from'} ${name}`)
  } else if (kind === 'opening') {
    details.push('opening balance')
  } else {
    if (kind === 'adjustment') details.push('adjustment')
    const categories = new Set(lines.map((line) => names.categories.get(line.category_id ?? '')))
    details.push([...categories].filter(Boolean).join(', '))
  }
  details.push(memo)
  const [title = 'transaction', ...rest] = [payee, ...details].filter((text): text is string => Boolean(text))
  return { title, detail: rest.join(' · ') }
}
