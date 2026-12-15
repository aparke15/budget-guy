import { Button, Field, inputClass, Segmented, Sheet, showToast } from '@kit/ui'
import { useId, useState, type FormEvent } from 'react'
import { describe } from '../accounts/describe.ts'
import { toTransaction } from '../data/commands.ts'
import { useAccounts, useCategories, useCommands, useLedger, useRecent } from '../data/hooks.ts'
import type { Outcome } from '../data/outbox.ts'
import type { Issue, Transaction, TxnKind } from '../data/rows.ts'
import { todayIn } from '../dates.ts'
import { FormEnd } from '../form-end.tsx'
import { formatCents } from '../money.ts'
import { issueAt, useSubmit } from '../submit.ts'
import { AccountSelect, CategorySelect } from './selects.tsx'
import { blankValues, leftToShare, toInput, valuesOf, withoutPart, withPart, type Part, type Side, type Values } from './values.ts'

const STANDARD_SIDES: { value: Side; label: string }[] = [
  { value: 'out', label: 'spent' },
  { value: 'in', label: 'received' },
  { value: 'transfer', label: 'transfer' },
]
const SIDES: Record<TxnKind, { value: Side; label: string }[]> = {
  standard: STANDARD_SIDES,
  transfer: STANDARD_SIDES,
  opening: [
    { value: 'in', label: 'money i have' },
    { value: 'out', label: 'money i owe' },
  ],
  adjustment: [
    { value: 'in', label: 'added' },
    { value: 'out', label: 'taken off' },
  ],
}
const TITLES: Record<TxnKind, string> = {
  standard: 'edit transaction',
  transfer: 'edit transfer',
  opening: 'edit opening balance',
  adjustment: 'edit adjustment',
}

/** Undoing is a change like any other, and can be refused. The toast says so when this throws. */
const undoing = (send: () => Promise<Outcome>) => async () => {
  const outcome = await send()
  if (outcome.status === 'refused') throw new Error(outcome.issues[0]?.message)
}

/** Adds a transaction, or edits the one given. `accountId` is the account a new one starts on. */
export function TransactionSheet({ transaction, accountId, onClose }: { transaction?: Transaction; accountId?: string; onClose: () => void }) {
  const { currency, time_zone } = useLedger()
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const recent = useRecent()
  const { saveTransaction, deleteTransaction, restoreTransaction } = useCommands()

  const open = accounts.filter((account) => account.archived_at === null)
  const [values, setValues] = useState<Values>(() => {
    if (transaction) return valuesOf(transaction)
    const usual = [accountId, recent.accountId].find((id) => open.some((account) => account.id === id))
    return blankValues({ date: todayIn(time_zone), accountId: usual ?? open[0]?.id ?? '' })
  })
  const set = (change: Partial<Values>) => setValues((now) => ({ ...now, ...change }))
  // A category the person picked stays. One that came with the payee goes when the payee changes.
  const [isPicked, setIsPicked] = useState(transaction !== undefined)

  const kind = transaction?.kind ?? 'standard'
  const isFixed = kind === 'opening' || kind === 'adjustment'
  const isTransfer = values.side === 'transfer'
  const isIncoming = values.side === 'in'
  // A recurring rule can give its transfers one.
  const hasPayee = kind === 'transfer' && Boolean(transaction?.payee)

  const name = (saved: Transaction) => {
    const names = (some: { id: string; name: string }[]) => new Map(some.map((one) => [one.id, one.name]))
    return describe(saved, values.accountId, { accounts: names(accounts), categories: names(categories) }).title
  }
  const { submit, busy, issues } = useSubmit((outcome) => {
    const saved = 'rows' in outcome && toTransaction(outcome.rows)
    if (saved && !transaction) {
      const cents = saved.lines.filter((line) => line.account_id === values.accountId).reduce((sum, line) => sum + line.amount_cents, 0)
      showToast(`added ${name(saved)}, ${formatCents(cents, currency)}.`, undoing(() => deleteTransaction(saved)))
    }
    if (saved && saved.deleted_at !== null) showToast(`deleted ${name(saved)}.`, undoing(() => restoreTransaction(saved)))
    onClose()
  })

  async function save(): Promise<Outcome> {
    const form = toInput(values, kind)
    return 'issues' in form ? { status: 'refused', ...form } : saveTransaction(form.input, transaction)
  }

  function pickSide(side: Side) {
    const others = open.filter((account) => account.id !== values.accountId)
    const isIncome = categories.some((category) => category.id === values.categoryId && category.kind === 'income')
    set({
      side,
      // With two accounts there's only one it can be.
      ...(side === 'transfer' && !values.toAccountId && others.length === 1 && { toAccountId: others[0]!.id }),
      // Not asked for on a transfer, so it mustn't be saved out of sight.
      ...(side === 'transfer' && !hasPayee && { payee: '' }),
      ...(side === 'out' && isIncome && { categoryId: '' }),
    })
  }

  function typePayee(payee: string) {
    const known = recent.payees.find((one) => one.name.toLowerCase() === payee.trim().toLowerCase() && one.isIncoming === isIncoming)
    const isOffered = categories.some((category) => category.id === known?.categoryId && category.archived_at === null)
    set({ payee, ...(!isPicked && { categoryId: (isOffered && known?.categoryId) || '' }) })
  }

  const payeesId = useId()
  const at = (...path: (string | number)[]) => issueAt(issues, ...path)
  const lineFields = ['amount_cents', 'account_id', 'category_id', 'memo']
  // For a split, the account is asked for once, and every line would say that it's missing.
  const shown = values.parts ? issues.filter((issue) => !(issue.path?.[2] === 'account_id' && issue.path[1] !== 0)) : issues

  return (
    <Sheet title={transaction ? TITLES[kind] : 'add transaction'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(save)
        }}
      >
        <Segmented label="which way the money went" value={values.side} options={SIDES[kind]} onChange={pickSide} />
        <Field label="amount" error={values.parts ? undefined : (at('lines', 0, 'amount_cents') ?? at('lines', 1, 'amount_cents'))}>
          {(control) => (
            <input
              {...control}
              className={`${control.className} min-h-14 text-2xl! font-bold tabular-nums`}
              data-autofocus={transaction ? undefined : true}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={values.amount}
              onChange={(e) => set({ amount: e.target.value })}
            />
          )}
        </Field>

        {!isFixed && (!isTransfer || hasPayee) && (
          <>
            <Field label={isTransfer ? 'name' : isIncoming ? 'from' : 'paid to'} error={at('payee')}>
              {(control) => <input {...control} list={payeesId} autoComplete="off" value={values.payee} onChange={(e) => typePayee(e.target.value)} />}
            </Field>
            <datalist id={payeesId}>
              {recent.payees
                .filter((payee) => payee.isIncoming === isIncoming)
                .map((payee) => (
                  <option key={payee.name} value={payee.name} />
                ))}
            </datalist>
          </>
        )}

        {!isTransfer &&
          kind !== 'opening' &&
          (values.parts ? (
            <Split
              values={values}
              parts={values.parts}
              issues={issues}
              isIncoming={isIncoming}
              currency={currency}
              onChange={(next) => {
                setIsPicked(true)
                setValues(next)
              }}
            />
          ) : (
            <div className="flex flex-col gap-1">
              <Field label="category" error={at('lines', 0, 'category_id')}>
                {(control) => (
                  <CategorySelect
                    control={control}
                    isIncoming={isIncoming}
                    value={values.categoryId}
                    onChange={(categoryId) => {
                      setIsPicked(true)
                      set({ categoryId })
                    }}
                  />
                )}
              </Field>
              {!isFixed && (
                <Button variant="ghost" size="sm" className="self-start" onClick={() => setValues(withPart)}>
                  split between categories
                </Button>
              )}
            </div>
          ))}

        {/* Side by side, so that saving a plain purchase takes no scrolling. */}
        <div className="grid grid-cols-2 items-start gap-2">
          {!isFixed && (
            <Field label={isTransfer ? 'out of' : 'account'} error={at('lines', 0, 'account_id')}>
              {(control) => <AccountSelect control={control} value={values.accountId} onChange={(accountId) => set({ accountId })} />}
            </Field>
          )}
          {isTransfer && (
            <Field label="into" error={at('lines', 1, 'account_id')}>
              {(control) => <AccountSelect control={control} value={values.toAccountId} onChange={(toAccountId) => set({ toAccountId })} />}
            </Field>
          )}
          <Field label="date" error={at('date')}>
            {(control) => <input {...control} type="date" value={values.date} onChange={(e) => set({ date: e.target.value })} />}
          </Field>
        </div>
        <Field label="note" error={at('memo')}>
          {(control) => <input {...control} autoComplete="off" value={values.memo} onChange={(e) => set({ memo: e.target.value })} />}
        </Field>
        <label className="flex min-h-11 items-center gap-3">
          <input type="checkbox" className="size-5 accent-ink" checked={values.cleared} onChange={(e) => set({ cleared: e.target.checked })} />
          cleared the bank
        </label>

        <FormEnd
          busy={busy}
          issues={shown}
          fields={['date', 'payee', 'memo', ...(values.parts ?? [0, 1]).flatMap((_, n) => lineFields.map((field) => `lines,${n},${field}`))]}
        />
        {transaction && (
          <Button variant="danger" disabled={busy} onClick={() => void submit(() => deleteTransaction(transaction))}>
            delete
          </Button>
        )}
      </form>
    </Sheet>
  )
}

/** One amount shared out between categories. */
function Split({
  values,
  parts,
  issues,
  isIncoming,
  currency,
  onChange,
}: {
  values: Values
  parts: Part[]
  issues: Issue[]
  isIncoming: boolean
  currency: string
  onChange: (values: Values) => void
}) {
  const left = leftToShare(values)
  const change = (key: string, to: Partial<Part>) => onChange({ ...values, parts: parts.map((part) => (part.key === key ? { ...part, ...to } : part)) })
  return (
    <fieldset className="flex flex-col gap-4 rounded-2xl border border-line p-3">
      <legend className="px-1 text-sm font-semibold text-dim">split between</legend>
      {parts.map((part, n) => {
        const at = (field: string) => issueAt(issues, 'lines', n, field)
        return (
          <div key={part.key} role="group" aria-label={`part ${n + 1}`} className="flex flex-col gap-2 border-b border-line pb-4">
            <div className="grid grid-cols-[1fr_7rem] items-start gap-2">
              <Field label="category" error={at('category_id')}>
                {(control) => (
                  <CategorySelect control={control} isIncoming={isIncoming} value={part.categoryId} onChange={(categoryId) => change(part.key, { categoryId })} />
                )}
              </Field>
              <Field label="amount" error={at('amount_cents')}>
                {(control) => (
                  <input {...control} inputMode="decimal" autoComplete="off" placeholder="0.00" value={part.amount} onChange={(e) => change(part.key, { amount: e.target.value })} />
                )}
              </Field>
            </div>
            <div className="flex gap-2">
              <input
                className={inputClass}
                aria-label="note for this part"
                placeholder="note"
                autoComplete="off"
                value={part.memo}
                onChange={(e) => change(part.key, { memo: e.target.value })}
              />
              <Button size="sm" aria-label={`remove part ${n + 1}`} onClick={() => onChange(withoutPart(values, part.key))}>
                remove
              </Button>
            </div>
            {at('memo') && (
              <p role="alert" className="text-sm text-bad">
                {at('memo')}
              </p>
            )}
          </div>
        )
      })}
      <div className="flex items-center justify-between gap-2">
        <p aria-live="polite" className="text-sm text-dim">
          {left === null ? 'type the whole amount first.' : left === 0 ? 'it adds up.' : left > 0 ? `${formatCents(left, currency)} left` : `${formatCents(-left, currency)} too much`}
        </p>
        <Button size="sm" onClick={() => onChange(withPart(values))}>
          add a part
        </Button>
      </div>
    </fieldset>
  )
}
