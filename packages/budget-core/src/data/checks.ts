import type { AccountInput, CategoryInput, PlanInput, PostInput, RuleInput, TransactionInput } from './commands.ts'
import type { Category, Issue, Occurrence } from './rows.ts'

/*
 * What the server would refuse, found before a change is sent. A form can then say so at once. And
 * offline it's the only chance: by the time the server answers, the form is gone.
 *
 * The rules and the words are the server's (supabase/migrations). checks.test.ts compares the two.
 */

const MOST_CENTS = 10_000_000_000_000

const issue = (message: string, ...path: (string | number)[]): Issue => ({ code: 'invalid-input', message, path })

const isDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= '1900-01-01' && date <= '2999-12-31'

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
  if (!isDate(date)) return [issue('pick a date for this transaction.', 'date')]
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

/** Everything but whether the accounts and the category still exist. */
export function checkRule(input: RuleInput): Issue[] {
  const { kind, account_id: from, amount_cents: cents, frequency, start_date: start } = input
  const { to_account_id: to = null, category_id: category = null, day_of_month: monthDay = null, day_of_week: weekDay = null, end_date: end = null } = input
  const isTransfer = kind === 'transfer'
  const isMonthly = frequency === 'monthly'
  const isWeekly = frequency === 'weekly' || frequency === 'biweekly'

  // The server says everything that's wrong at once, with at most one thing from each of these.
  const firstOf = (...found: [boolean, string][]): string | undefined => found.find(([isWrong]) => isWrong)?.[1]
  const about = (field: keyof RuleInput, ...found: [boolean, string][]): Issue[] => {
    const message = firstOf(...found)
    return message ? [issue(message, field)] : []
  }
  return [
    ...about('name', [!input.name.trim(), 'a recurring transaction needs a name.']),
    ...tooLong(input.name, 'name'),
    ...tooLong(input.payee, 'payee'),
    ...about('account_id', [!from, 'a recurring transaction needs an account.']),
    ...about(
      'to_account_id',
      [!isTransfer && Boolean(to), 'only recurring transfers can have a destination account.'],
      [isTransfer && !to, 'pick the account this recurring transfer goes to.'],
      [isTransfer && to === from, 'a recurring transfer needs two different accounts.'],
    ),
    ...about(
      'category_id',
      [!isTransfer && !category, 'pick a category for this recurring transaction.'],
      [isTransfer && Boolean(category), "a recurring transfer can't have a category."],
    ),
    ...about('payee', [isTransfer && Boolean(input.payee?.trim()), "a recurring transfer can't have a payee."]),
    ...about(
      'amount_cents',
      [cents === 0, 'a recurring transaction needs an amount.'],
      [Math.abs(cents) > MOST_CENTS, 'amounts must be at most 100 billion.'],
      [isTransfer && cents < 0, 'a recurring transfer needs an amount above zero.'],
    ),
    ...about(
      'day_of_month',
      [isMonthly && monthDay === null, 'pick a day of the month.'],
      [!isMonthly && monthDay !== null, 'only something that repeats monthly has a day of the month.'],
      [monthDay !== null && (monthDay < 1 || monthDay > 31), 'a day of the month is from 1 to 31.'],
    ),
    ...about(
      'day_of_week',
      [isWeekly && weekDay === null, 'pick a day of the week.'],
      [!isWeekly && weekDay !== null, 'only something that repeats weekly or every 2 weeks has a day of the week.'],
      [weekDay !== null && (weekDay < 0 || weekDay > 6), 'a day of the week is from 0, for sunday, to 6.'],
    ),
    ...about('start_date', [!isDate(start), 'pick the date this starts.']),
    ...about(
      'end_date',
      [end !== null && end < start, "this can't end before it starts."],
      [end !== null && !isDate(end), 'pick the date this ends, or leave it out.'],
    ),
  ]
}

/** Everything but whether the categories still exist. */
export const checkPlan = (amounts: PlanInput[]): Issue[] =>
  amounts.flatMap(({ planned_cents: cents }, n) =>
    cents < 0 || cents > MOST_CENTS ? [issue('a planned amount is whole cents, from zero to 100 billion.', 'amounts', n, 'planned_cents')] : [],
  )

/** Everything but whether the occurrence is still pending. */
export function checkPost({ kind }: Pick<Occurrence, 'kind'>, { amount_cents: cents, date }: PostInput): Issue[] {
  if (cents === 0) return [issue('a transaction needs an amount.', 'amount_cents')]
  if (Math.abs(cents) > MOST_CENTS) return [issue('amounts must be at most 100 billion.', 'amount_cents')]
  if (kind === 'transfer' && cents < 0) return [issue('a transfer needs an amount above zero.', 'amount_cents')]
  return isDate(date) ? [] : [issue('pick a date for this transaction.', 'date')]
}
