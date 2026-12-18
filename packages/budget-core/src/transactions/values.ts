import type { TransactionInput } from '../data/commands.ts'
import { newId } from '../data/ids.ts'
import type { Issue, Transaction, TxnKind } from '../data/rows.ts'
import { parseCents, typedCents } from '../money.ts'

/** Which way the money went. It stands in for a sign, which phone number pads don't have. */
export type Side = 'out' | 'in' | 'transfer'

export const SIDES: { value: Side; label: string }[] = [
  { value: 'out', label: 'spent' },
  { value: 'in', label: 'received' },
  { value: 'transfer', label: 'transfer' },
]

export interface Part {
  /** Only for React. */
  key: string
  amount: string
  categoryId: string
  memo: string
}

/** What's in the form, as typed and picked. Nothing picked is ''. */
export interface Values {
  side: Side
  amount: string
  /** For a transfer, where the money leaves. */
  accountId: string
  toAccountId: string
  categoryId: string
  /** A split: the amount shared out between categories. */
  parts: Part[] | null
  payee: string
  date: string
  memo: string
  cleared: boolean
}

export const blankValues = (start: Pick<Values, 'date' | 'accountId'>): Values => ({
  side: 'out',
  amount: '',
  toAccountId: '',
  categoryId: '',
  parts: null,
  payee: '',
  memo: '',
  cleared: false,
  ...start,
})

const part = (amount = '', categoryId = '', memo = ''): Part => ({ key: newId(), amount, categoryId, memo })

/** A saved transaction, back in the form it would be typed in. */
export function valuesOf({ kind, date, payee, memo, cleared, lines }: Transaction): Values {
  const rest = { date, payee: payee ?? '', memo: memo ?? '', cleared }
  if (kind === 'transfer') {
    const from = lines.find((line) => line.amount_cents < 0)
    const to = lines.find((line) => line.amount_cents > 0)
    return {
      ...blankValues({ date, accountId: from?.account_id ?? '' }),
      ...rest,
      side: 'transfer',
      amount: typedCents(to?.amount_cents ?? 0),
      toAccountId: to?.account_id ?? '',
    }
  }
  const total = lines.reduce((sum, line) => sum + line.amount_cents, 0)
  const side = total < 0 ? 'out' : 'in'
  // A part that goes against the rest, such as a discount, has a minus in front.
  const typed = (cents: number) => (cents < 0 === (side === 'out') ? '' : '-') + typedCents(cents)
  return {
    ...blankValues({ date, accountId: lines[0]?.account_id ?? '' }),
    ...rest,
    side,
    amount: typedCents(total),
    categoryId: lines[0]?.category_id ?? '',
    parts: lines.length > 1 ? lines.map((line) => part(typed(line.amount_cents), line.category_id ?? '', line.memo ?? '')) : null,
  }
}

/** Cents from a part, which can have a minus in front. Null if it isn't an amount. */
function parsePart(text: string): number | null {
  const minus = text.trim().startsWith('-')
  const cents = parseCents(minus ? text.trim().slice(1) : text)
  return cents && minus ? -cents : cents
}

/** How much of the amount no part has yet. Null while the amount can't be read. */
export function leftToShare({ amount, parts }: Pick<Values, 'amount' | 'parts'>): number | null {
  const total = parseCents(amount)
  return total === null ? null : total - (parts ?? []).reduce((sum, { amount }) => sum + (parsePart(amount) ?? 0), 0)
}

/** Starts a split with what's picked so far, or adds a part to one, holding what's left. */
export function withPart(values: Values): Values {
  if (!values.parts) return { ...values, parts: [part(values.amount, values.categoryId), part()] }
  const left = leftToShare(values)
  return { ...values, parts: [...values.parts, part(left ? (left < 0 ? '-' : '') + typedCents(left) : '')] }
}

/** Takes a part out. The last one left isn't a split any more. */
export function withoutPart(values: Values, key: string): Values {
  const parts = values.parts?.filter((part) => part.key !== key) ?? []
  return parts.length > 1 ? { ...values, parts } : { ...values, parts: null, categoryId: parts[0]?.categoryId ?? '' }
}

const notAnAmount = (...path: (string | number)[]): Issue => ({ code: 'invalid-input', message: "that isn't an amount.", path })

/**
 * The form as a transaction, or what can't be read in it. The rest is for `checkTransaction`.
 * `kind` is the kind it was saved as: an opening balance stays one.
 */
export function toInput(values: Values, kind: TxnKind = 'standard'): { input: TransactionInput } | { issues: Issue[] } {
  const fixed = kind === 'opening' || kind === 'adjustment'
  const cents = values.amount.trim() ? parseCents(values.amount) : 0
  if (cents === null) return { issues: [notAnAmount('lines', 0, 'amount_cents')] }

  const { payee, date, memo, cleared } = values
  const about = { payee, date, memo, cleared }
  if (values.side === 'transfer') {
    const lines = [
      { account_id: values.accountId, amount_cents: -cents },
      { account_id: values.toAccountId, amount_cents: cents },
    ]
    return { input: { kind: 'transfer', ...about, lines } }
  }

  const sign = values.side === 'out' ? -1 : 1
  const input = { kind: fixed ? kind : ('standard' as const), ...about }
  if (!values.parts) {
    return { input: { ...input, lines: [{ account_id: values.accountId, category_id: values.categoryId || null, amount_cents: sign * cents }] } }
  }

  const parts = values.parts.map((part) => ({ ...part, cents: part.amount.trim() ? parsePart(part.amount) : 0 }))
  const issues = parts.flatMap((part, n) => (part.cents === null ? [notAnAmount('lines', n, 'amount_cents')] : []))
  const left = leftToShare(values)
  if (issues.length === 0 && left !== 0) {
    issues.push({ code: 'invalid-input', message: "the parts don't add up to the amount.", path: ['lines'] })
  }
  if (issues.length > 0) return { issues }
  const lines = parts.map((part) => ({
    account_id: values.accountId,
    category_id: part.categoryId || null,
    amount_cents: sign * (part.cents ?? 0),
    memo: part.memo,
  }))
  return { input: { ...input, lines } }
}
