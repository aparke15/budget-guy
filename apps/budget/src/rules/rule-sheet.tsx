import { Button, Field, Segmented, Sheet, showToast } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { useAccounts, useCategories, useCommands, useLedger, usePending, useSkips } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Frequency, RecurringRule } from '@kit/budget-core/data/rows'
import { nextOn } from '@kit/budget-core/data/schedule'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { AccountSelect, CategorySelect } from '../transactions/selects.tsx'
import { SIDES, type Side } from '@kit/budget-core/transactions/values'
import { blankValues, canBeLastDay, isRescheduled, toInput, valuesOf, type Values } from '@kit/budget-core/rules/values'

const FREQUENCIES: Record<Frequency, string> = {
  weekly: 'every week',
  biweekly: 'every 2 weeks',
  monthly: 'every month',
  yearly: 'every year',
}

/** Adds a recurring transaction, which is a rule here and in the database, to an account, or edits the one given. */
export function RuleSheet({ rule, accountId = '', onClose }: { rule?: RecurringRule; accountId?: string; onClose: () => void }) {
  const today = todayIn(useLedger().time_zone)
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const { saveRule, removeRule } = useCommands()

  // What the form said when it opened, to tell what was changed in it. The day can turn meanwhile.
  const [opened] = useState(() => ({ today, values: rule ? valuesOf(rule, today) : blankValues({ next: today, accountId }) }))
  const [values, setValues] = useState(opened.values)
  const set = (change: Partial<Values>) => setValues((now) => ({ ...now, ...change }))

  const isTransfer = values.side === 'transfer'
  const isIncoming = values.side === 'in'

  const edited = rule && { rule, opened: opened.values, today: opened.today }
  const { data: pending = [] } = usePending()
  const left =
    edited && isRescheduled(values, edited) ? pending.filter((one) => one.rule_id === rule.id && one.occurrence_date < today && one.occurrence_date < values.next).length : 0

  const { submit, busy, issues } = useSubmit((outcome) => {
    const saved = 'rows' in outcome && outcome.rows.recurring_rule
    if (saved && !rule) showToast(`added ${saved.name}.`, undoing(() => removeRule(saved)))
    onClose()
  })

  async function save(): Promise<Outcome> {
    const form = toInput(values, edited)
    return 'issues' in form ? { status: 'refused', ...form } : saveRule(form.input, rule)
  }

  function pickSide(side: Side) {
    const others = accounts.filter((account) => account.archived_at === null && account.id !== values.accountId)
    const isIncome = categories.some((category) => category.id === values.categoryId && category.kind === 'income')
    set({
      side,
      ...(side === 'transfer' && !values.toAccountId && others.length === 1 && { toAccountId: others[0]!.id }),
      ...(side === 'out' && isIncome && { categoryId: '' }),
    })
  }

  const at = (field: string) => issueAt(issues, field)
  return (
    <Sheet title={rule ? 'edit recurring transaction' : 'add recurring transaction'} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(save)
        }}
      >
        <Segmented label="which way the money goes" value={values.side} options={SIDES} onChange={pickSide} />
        <Field label="name" error={at('name')}>
          {(control) => (
            <input
              {...control}
              data-autofocus={rule ? undefined : true}
              autoComplete="off"
              placeholder={isTransfer ? 'card payment' : isIncoming ? 'pay' : 'rent'}
              value={values.name}
              onChange={(e) => set({ name: e.target.value })}
            />
          )}
        </Field>
        {!isTransfer && values.payee !== null && (
          <Field label={isIncoming ? 'from' : 'paid to'} error={at('payee')}>
            {(control) => <input {...control} autoComplete="off" value={values.payee ?? ''} onChange={(e) => set({ payee: e.target.value })} />}
          </Field>
        )}
        {/* Side by side where they can be, so that saving takes no scrolling. */}
        <div className="grid grid-cols-2 items-start gap-2">
          <div className={isTransfer ? 'col-span-2' : undefined}>
            <Field label="amount" error={at('amount_cents')}>
              {(control) => (
                <input
                  {...control}
                  className={`${control.className} tabular-nums`}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={values.amount}
                  onChange={(e) => set({ amount: e.target.value })}
                />
              )}
            </Field>
          </div>
          <Field label={isTransfer ? 'out of' : 'account'} error={at('account_id')}>
            {(control) => <AccountSelect control={control} value={values.accountId} onChange={(accountId) => set({ accountId })} />}
          </Field>
          {isTransfer && (
            <Field label="into" error={at('to_account_id')}>
              {(control) => <AccountSelect control={control} value={values.toAccountId} onChange={(toAccountId) => set({ toAccountId })} />}
            </Field>
          )}
        </div>
        {!isTransfer && (
          <Field label="category" error={at('category_id')}>
            {(control) => (
              <CategorySelect control={control} isIncoming={isIncoming} value={values.categoryId} onChange={(categoryId) => set({ categoryId })} />
            )}
          </Field>
        )}
        <div className="grid grid-cols-2 items-start gap-2">
          <Field label="how often" error={at('frequency')}>
            {(control) => (
              <select {...control} value={values.frequency} onChange={(e) => set({ frequency: e.target.value as Frequency })}>
                {Object.entries(FREQUENCIES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="next date" hint={values.next !== '' && values.next < today ? 'the ones before today will be overdue.' : undefined} error={at('start_date')}>
            {(control) => <input {...control} type="date" value={values.next} onChange={(e) => set({ next: e.target.value })} />}
          </Field>
        </div>
        {left > 0 && (
          <p role="status" className="text-sm text-dim">
            it will count from the next date, so {left === 1 ? 'the overdue one goes' : `the ${left} overdue ones go`} away. post {left === 1 ? 'it' : 'them'} first if {left === 1 ? 'it' : 'they'} happened.
          </p>
        )}
        {canBeLastDay(values) && (
          <Check checked={values.lastDay} onChange={(lastDay) => set({ lastDay })}>
            on the last day of every month
          </Check>
        )}
        <Field label="last date" hint="leave this empty if it goes on." error={at('end_date')}>
          {(control) => <input {...control} type="date" value={values.end} onChange={(e) => set({ end: e.target.value })} />}
        </Field>
        <Check checked={values.auto} onChange={(auto) => set({ auto })}>
          add it on the day without asking me
        </Check>

        <FormEnd
          busy={busy}
          issues={issues}
          fields={[
            ...['name', 'payee', 'amount_cents', 'category_id', 'account_id', 'to_account_id', 'frequency', 'start_date', 'end_date'],
            // These come from the next date, which says what's wrong with it.
            ...['day_of_month', 'day_of_week'],
          ]}
        />
        {rule && <Skipped rule={rule} today={today} busy={busy} />}
        {rule && <EndRule rule={rule} today={today} busy={busy} submit={submit} />}
      </form>
    </Sheet>
  )
}

interface PartProps {
  rule: RecurringRule
  today: string
  busy: boolean
  submit: (send: () => Promise<Outcome>) => Promise<void>
}

/**
 * The dates that were skipped, each with a way back. Bringing one back is sent on its own, so the
 * sheet stays open, with whatever else was changed in it and not yet saved.
 */
function Skipped({ rule, today, busy: formBusy }: Omit<PartProps, 'submit'>) {
  const { unskipOccurrence } = useCommands()
  const { submit, busy: ownBusy, issues } = useSubmit(() => undefined)
  const busy = formBusy || ownBusy
  const { data = [] } = useSkips()
  // A date it no longer falls on wouldn't come back.
  const skips = data.filter((skip) => skip.rule_id === rule.id && nextOn(rule, skip.occurrence_date) === skip.occurrence_date)
  if (skips.length === 0) return null
  return (
    <details>
      <summary className="flex min-h-12 items-center font-semibold text-dim">skipped ({skips.length})</summary>
      <ul className="flex flex-col gap-2">
        {skips.map((skip) => {
          const date = formatDate(skip.occurrence_date, today)
          return (
            <li key={skip.occurrence_date} className="flex items-center justify-between gap-3">
              {date}
              <Button
                size="sm"
                disabled={busy}
                aria-label={`bring back ${date}`}
                onClick={() =>
                  void submit(async () => {
                    const outcome = await unskipOccurrence(skip)
                    if (outcome.status !== 'refused') showToast(`${rule.name}, ${date} is back.`)
                    return outcome
                  })
                }
              >
                bring back
              </Button>
            </li>
          )
        })}
      </ul>
      {issues.length > 0 && (
        <div role="alert" className="text-sm text-bad">
          {issues.map((issue, i) => (
            <p key={i}>{issue.message}</p>
          ))}
        </div>
      )}
    </details>
  )
}

/** The two ways to be done with a rule. Stopping can be undone. Removing can't, so it asks first. */
function EndRule({ rule, today, busy, submit }: PartProps) {
  const { saveRule, stopRule, removeRule } = useCommands()
  const [asking, setAsking] = useState(false)
  const isGoing = rule.start_date <= today && (rule.end_date === null || rule.end_date > today)

  const stop = async () => {
    const outcome = await stopRule(rule, today)
    const stopped = 'rows' in outcome && outcome.rows.recurring_rule
    if (stopped) showToast(`${rule.name} has stopped.`, undoing(() => saveRule(rule, stopped)))
    return outcome
  }
  const remove = async () => {
    const outcome = await removeRule(rule)
    if (outcome.status !== 'refused') showToast(`removed ${rule.name}.`)
    return outcome
  }

  if (asking) {
    return (
      <div role="group" aria-label={`remove ${rule.name}?`} className="flex flex-col gap-3 rounded-2xl border border-bad-line p-3">
        <p>this can&apos;t be undone. the transactions it made stay.</p>
        <div className="grid grid-cols-2 gap-2">
          <Button autoFocus onClick={() => setAsking(false)}>
            keep it
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void submit(remove)}>
            yes, remove it
          </Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex gap-2">
      {isGoing && (
        <Button className="flex-1" disabled={busy} onClick={() => void submit(stop)}>
          stop after today
        </Button>
      )}
      <Button className="flex-1" variant="danger" disabled={busy} onClick={() => setAsking(true)}>
        remove
      </Button>
    </div>
  )
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: string }) {
  return (
    <label className="flex min-h-11 items-center gap-3">
      <input type="checkbox" className="size-5 shrink-0 accent-ink" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  )
}
