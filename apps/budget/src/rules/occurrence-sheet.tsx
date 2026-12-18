import { Button, Field, Sheet, showToast } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { toTransaction } from '@kit/budget-core/data/commands'
import { useCommands, useLedger, useNames } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Occurrence, RecurringRule } from '@kit/budget-core/data/rows'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { FormEnd } from '../form-end.tsx'
import { formatCents, parseCents, typedCents } from '@kit/budget-core/money'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { repeats, seenFrom } from '@kit/budget-core/rules/describe'

/** One date a rule falls on: post it as it really happened, or skip it. */
export function OccurrenceSheet({
  occurrence,
  rule,
  onEditRule,
  onClose,
}: {
  occurrence: Occurrence
  rule: RecurringRule | undefined
  onEditRule: (rule: RecurringRule) => void
  onClose: () => void
}) {
  const { currency, time_zone } = useLedger()
  const names = useNames()
  const { postOccurrence, skipOccurrence, unskipOccurrence, deleteTransaction } = useCommands()
  const today = todayIn(time_zone)
  const { kind, name, occurrence_date, amount_cents, account_id } = occurrence
  const { about } = seenFrom(occurrence, account_id, names)

  const [amount, setAmount] = useState(typedCents(amount_cents))
  // It's posted because it happened, so that was today at the latest.
  const [date, setDate] = useState(occurrence_date < today ? occurrence_date : today)

  const { submit, busy, issues } = useSubmit((outcome) => {
    const posted = 'rows' in outcome && toTransaction(outcome.rows)
    if (posted) {
      const cents = posted.lines.filter((line) => line.account_id === account_id).reduce((sum, line) => sum + line.amount_cents, 0)
      showToast(`posted ${name}, ${formatCents(cents, currency)}.`, undoing(() => deleteTransaction(posted)))
    }
    onClose()
  })

  async function post(): Promise<Outcome> {
    const cents = amount.trim() ? parseCents(amount) : 0
    if (cents === null) return { status: 'refused', issues: [{ code: 'invalid-input', message: "that isn't an amount.", path: ['amount_cents'] }] }
    return postOccurrence(occurrence, { date, amount_cents: amount_cents < 0 ? -cents : cents })
  }
  async function skip(): Promise<Outcome> {
    const outcome = await skipOccurrence(occurrence)
    if (outcome.status !== 'refused') showToast(`skipped ${name}, ${formatDate(occurrence_date, today)}.`, undoing(() => unskipOccurrence(occurrence)))
    return outcome
  }

  return (
    <Sheet title={name} onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(post)
        }}
      >
        <div className="-mt-2 text-sm text-dim">
          <p>{[`due ${formatDate(occurrence_date, today)}`, rule && repeats(rule)].filter(Boolean).join(' · ')}</p>
          <p className="break-words">{[names.accounts.get(account_id), about].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="grid grid-cols-2 items-start gap-2">
          {/* It says which way the money goes, because what's typed has no sign. */}
          <Field label={kind === 'transfer' ? 'amount moved' : amount_cents < 0 ? 'amount spent' : 'amount received'} error={issueAt(issues, 'amount_cents')}>
            {(control) => (
              <input {...control} className={`${control.className} tabular-nums`} inputMode="decimal" autoComplete="off" value={amount} onChange={(e) => setAmount(e.target.value)} />
            )}
          </Field>
          <Field label="date" error={issueAt(issues, 'date')}>
            {(control) => <input {...control} type="date" value={date} onChange={(e) => setDate(e.target.value)} />}
          </Field>
        </div>
        <FormEnd busy={busy} issues={issues} fields={['amount_cents', 'date']} label="post it" />
        {/* Side by side where both fit on a line. */}
        <div className="flex flex-wrap gap-2">
          <Button className="flex-auto" disabled={busy} onClick={() => void submit(skip)}>
            skip this one
          </Button>
          {rule && (
            <Button className="flex-auto" disabled={busy} onClick={() => onEditRule(rule)}>
              edit recurring transaction
            </Button>
          )}
        </div>
      </form>
    </Sheet>
  )
}
