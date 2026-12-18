import { toTransaction } from '@kit/budget-core/data/commands'
import { useCommands, useLedger, useNames } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Occurrence, RecurringRule } from '@kit/budget-core/data/rows'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { formatCents, parseCents, typedCents } from '@kit/budget-core/money'
import { repeats, seenFrom } from '@kit/budget-core/rules/describe'
import { Button, Field, Input, showToast, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { View } from 'react-native'
import { DateField } from '../date-field.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'

/** One date a rule falls on: post it as it really happened, or skip it. */
export function OccurrenceForm({
  occurrence,
  rule,
  onEditRule,
  onDone,
}: {
  occurrence: Occurrence
  rule: RecurringRule | undefined
  onEditRule: (rule: RecurringRule) => void
  onDone: () => void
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
    onDone()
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

  // It says which way the money goes, because what's typed has no sign.
  const amountLabel = kind === 'transfer' ? 'amount moved' : amount_cents < 0 ? 'amount spent' : 'amount received'
  return (
    <>
      <View>
        <Txt size="small" tone="dim">
          {[`due ${formatDate(occurrence_date, today)}`, rule && repeats(rule)].filter(Boolean).join(' · ')}
        </Txt>
        <Txt size="small" tone="dim">
          {[names.accounts.get(account_id), about].filter(Boolean).join(' · ')}
        </Txt>
      </View>
      <Field label={amountLabel} error={issueAt(issues, 'amount_cents')}>
        <Input accessibilityLabel={amountLabel} invalid={issueAt(issues, 'amount_cents') !== undefined} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      </Field>
      <Field label="date" error={issueAt(issues, 'date')}>
        <DateField label="date" value={date} onChange={setDate} />
      </Field>
      <FormEnd busy={busy} issues={issues} fields={['amount_cents', 'date']} label="post it" onSave={() => void submit(post)} />
      <Button disabled={busy} label="skip this one" onPress={() => void submit(skip)} />
      {rule && <Button disabled={busy} label="edit recurring transaction" onPress={() => onEditRule(rule)} />}
    </>
  )
}
