import type { RuleInput } from '../data/commands.ts'
import type { Frequency, Issue, RecurringRule } from '../data/rows.ts'
import { parseCents, typedCents } from '../money.ts'
import type { Side } from '../transactions/values.ts'
import { dayOf, isLastOfMonth, nextOn, weekdayOf } from '../data/schedule.ts'

/** What's in the form, as typed and picked. Nothing picked is ''. */
export interface Values {
  side: Side
  name: string
  amount: string
  /** For a transfer, where the money leaves. */
  accountId: string
  toAccountId: string
  categoryId: string
  /** Who it's paid to. Null when that's simply the rule's name, and then the form doesn't ask. */
  payee: string | null
  frequency: Frequency
  /** When it happens next. The day of the week or month comes from this, so it's never asked for. */
  next: string
  /** Monthly, on the last day, for a month whose last day isn't the 31st. */
  lastDay: boolean
  /** The last date it can fall on, or '' for none. */
  end: string
  auto: boolean
}

export const blankValues = (start: Pick<Values, 'next' | 'accountId'>): Values => ({
  side: 'out',
  name: '',
  amount: '',
  toAccountId: '',
  categoryId: '',
  payee: null,
  frequency: 'monthly',
  lastDay: false,
  end: '',
  auto: false,
  ...start,
})

/** Whether the date alone can't say if a monthly rule means this day or the last one. */
export const canBeLastDay = ({ frequency, next }: Pick<Values, 'frequency' | 'next'>): boolean =>
  frequency === 'monthly' && next !== '' && dayOf(next) < 31 && isLastOfMonth(next)

/** A saved rule, back in the form it would be typed in. */
export function valuesOf(rule: RecurringRule, today: string): Values {
  return {
    side: rule.kind === 'transfer' ? 'transfer' : rule.amount_cents < 0 ? 'out' : 'in',
    name: rule.name,
    amount: typedCents(rule.amount_cents),
    accountId: rule.account_id,
    toAccountId: rule.to_account_id ?? '',
    categoryId: rule.category_id ?? '',
    payee: rule.payee === rule.name ? null : rule.payee,
    frequency: rule.frequency,
    // For one that ended, when it would have been next.
    next: nextOn({ ...rule, end_date: null }, today) ?? '',
    lastDay: rule.day_of_month === 31,
    end: rule.end_date ?? '',
    auto: rule.posting === 'auto',
  }
}

/** The part of a rule that says when. `start` is the date it counts from. */
function scheduleFrom({ frequency, next, lastDay }: Values) {
  const isWeekly = frequency === 'weekly' || frequency === 'biweekly'
  return {
    frequency,
    start_date: next,
    day_of_month: frequency === 'monthly' && next ? (lastDay && isLastOfMonth(next) ? 31 : dayOf(next)) : null,
    day_of_week: isWeekly && next ? weekdayOf(next) : null,
  }
}

/**
 * The form as a rule, or what can't be read in it. The rest is for `checkRule`.
 *
 * `edited` is the rule being edited and what the form said when it opened. A rule whose schedule
 * wasn't touched keeps it as it was, so what's overdue stays overdue. One that was, or that starts
 * again after it ended, counts from its next date: the dates it would have fallen on before then
 * aren't things that were missed.
 */
export function toInput(values: Values, edited?: { rule: RecurringRule; opened: Values; today: string }): { input: RuleInput } | { issues: Issue[] } {
  const cents = values.amount.trim() ? parseCents(values.amount) : 0
  if (cents === null) return { issues: [{ code: 'invalid-input', message: "that isn't an amount.", path: ['amount_cents'] }] }

  const isTransfer = values.side === 'transfer'
  const end_date = values.end || null
  return {
    input: {
      account_id: values.accountId,
      name: values.name,
      ...(isTransfer
        ? { kind: 'transfer', to_account_id: values.toAccountId, amount_cents: cents }
        : {
            kind: 'standard',
            category_id: values.categoryId || null,
            // A transaction shows who it was with, so it needs something to show.
            payee: values.payee ?? values.name,
            amount_cents: values.side === 'out' ? -cents : cents,
          }),
      ...(edited && !isRescheduled(values, edited) ? sameSchedule(edited.rule) : scheduleFrom(values)),
      end_date,
      posting: values.auto ? 'auto' : 'confirm',
    },
  }
}

const sameSchedule = ({ frequency, start_date, day_of_month, day_of_week }: RecurringRule) => ({ frequency, start_date, day_of_month, day_of_week })

/** Whether saving this makes the rule count from its next date. */
export function isRescheduled(values: Values, { rule, opened, today }: { rule: RecurringRule; opened: Values; today: string }): boolean {
  const startsAgain = rule.end_date !== null && rule.end_date < today && (values.end === '' || values.end > rule.end_date)
  return startsAgain || (['frequency', 'next', 'lastDay'] as const).some((field) => values[field] !== opened[field])
}
