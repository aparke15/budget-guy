import type { AccountInput, CategoryInput, TransactionInput } from './commands.ts'
import type { Category, Issue } from './rows.ts'

/*
 * What the server would refuse, found before a change is sent. A form can then say so at once. And
 * offline it's the only chance: by the time the server answers, the form is gone.
 *
 * The rules and the words are the server's (supabase/migrations). checks.test.ts compares the two.
 */

const MOST_CENTS = 10_000_000_000_000

const issue = (message: string, ...path: (string | number)[]): Issue => ({ code: 'invalid-input', message, path })

const tooLong = (text: string | null | undefined, field: string, longest = 200): Issue[] =>
  // As the database counts: characters, where JavaScript's length counts most emoji as two.
  [...(text?.trim() ?? '')].length > longest ? [issue(`that's too long. use at most ${longest} characters.`, field)] : []

export function checkAccount({ name, type, credit_limit_cents: limit }: AccountInput): Issue[] {
  if (!name.trim()) return [issue('an account needs a name.', 'name')]
  if (type !== 'credit' && limit != null) return [issue('only credit card accounts can have a credit limit.', 'credit_limit_cents')]
  if (limit != null && (limit < 1 || limit > MOST_CENTS)) {
    return [issue('a credit limit must be more than zero, and at most 100 billion.', 'credit_limit_cents')]
  }
  return tooLong(name, 'name')
}

/** `others` is every category there is, archived ones included: they keep their names. */
export function checkCategory(input: CategoryInput, others: Category[], before?: Category): Issue[] {
  const name = input.name.trim()
  if (!name) return [issue('a category needs a name.', 'name')]
  if (others.some((other) => other.id !== before?.id && other.name.toLowerCase() === name.toLowerCase())) {
    return [{ ...issue('there is already a category with this name.', 'name'), code: 'duplicate-name' }]
  }
  return [...tooLong(name, 'name'), ...tooLong(input.group_name, 'group_name')]
}

/** Everything but whether the accounts and categories still exist, which only the server can say. */
export function checkTransaction({ kind, date, payee, memo, lines }: TransactionInput): Issue[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '1900-01-01' || date > '2999-12-31') return [issue('pick a date for this transaction.', 'date')]
  const texts = [...tooLong(payee, 'payee'), ...tooLong(memo, 'memo', 2000)]
  if (texts.length > 0) return texts.slice(0, 1)
  if (lines.length > 100) return [issue('a split can have at most 100 parts.', 'lines')]

  const isSplit = lines.length > 1
  const thing = { standard: isSplit ? 'each split' : 'a transaction', transfer: 'a transfer', opening: 'an opening balance', adjustment: 'an adjustment' }[kind]
  const tooMuch = lines.flatMap((line, n) =>
    Math.abs(line.amount_cents) > MOST_CENTS ? [issue('amounts must be whole cents, and at most 100 billion.', 'lines', n, 'amount_cents')] : [],
  )
  const longMemos = lines.flatMap((line, n) => tooLong(line.memo, 'memo', 2000).map(({ message }) => issue(message, 'lines', n, 'memo')))
  const oneAccount = kind === 'transfer' && new Set(lines.map((line) => line.account_id).filter(Boolean)).size < 2
  return [
    ...tooMuch,
    ...longMemos,
    ...(oneAccount ? [issue('a transfer must move money between two different accounts.', 'lines')] : []),
    ...lines.flatMap((line, n) => [
      ...(line.account_id ? [] : [issue(`${thing} needs an account.`, 'lines', n, 'account_id')]),
      ...(line.amount_cents === 0 ? [issue(`${thing} needs an amount.`, 'lines', n, 'amount_cents')] : []),
      ...(kind === 'standard' && !line.category_id
        ? [issue(isSplit ? 'each split needs a category.' : 'pick a category for this transaction.', 'lines', n, 'category_id')]
        : []),
    ]),
  ]
}
