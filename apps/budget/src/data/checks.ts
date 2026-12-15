import type { AccountInput, CategoryInput } from './commands.ts'
import type { Category, Issue } from './rows.ts'

/*
 * What the server would refuse, found before a change is sent. A form can then say so at once. And
 * offline it's the only chance: by the time the server answers, the form is gone.
 *
 * The rules and the words are the server's (supabase/migrations). checks.test.ts compares the two.
 */

const LONGEST_TEXT = 200
const MOST_CENTS = 10_000_000_000_000

const issue = (message: string, ...path: (string | number)[]): Issue => ({ code: 'invalid-input', message, path })

const tooLong = (text: string | null | undefined, field: string): Issue[] =>
  // As the database counts: characters, where JavaScript's length counts most emoji as two.
  [...(text?.trim() ?? '')].length > LONGEST_TEXT ? [issue(`that's too long. use at most ${LONGEST_TEXT} characters.`, field)] : []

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
