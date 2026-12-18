import { useAccounts, useCategories, useCommands, useLedger, usePending, useSkips } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Frequency, RecurringRule } from '@kit/budget-core/data/rows'
import { nextOn } from '@kit/budget-core/data/schedule'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { blankValues, canBeLastDay, isRescheduled, toInput, valuesOf, type Values } from '@kit/budget-core/rules/values'
import { SIDES, type Side } from '@kit/budget-core/transactions/values'
import { Button, Card, Field, Input, Segmented, Select, showToast, Toggle, Txt, useTheme } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { OptionalDateField } from '../date-field.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { AccountSelect, CategorySelect } from '../transactions/selects.tsx'

const FREQUENCIES: Record<Frequency, string> = {
  weekly: 'every week',
  biweekly: 'every 2 weeks',
  monthly: 'every month',
  yearly: 'every year',
}
const HOW_OFTEN = [{ title: null, choices: Object.entries(FREQUENCIES).map(([value, label]) => ({ value, label })) }]

/** Adds a recurring transaction, which is a rule here and in the database, to an account, or edits the one given. */
export function RuleForm({ rule, accountId = '', onDone }: { rule?: RecurringRule | undefined; accountId?: string | undefined; onDone: () => void }) {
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
    onDone()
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
  const payeeLabel = isIncoming ? 'from' : 'paid to'
  return (
    <>
      <Segmented label="which way the money goes" value={values.side} options={SIDES} onChange={pickSide} />
      <Field label="name" error={at('name')}>
        <Input
          accessibilityLabel="name"
          invalid={at('name') !== undefined}
          autoFocus={!rule}
          autoCorrect={false}
          placeholder={isTransfer ? 'card payment' : isIncoming ? 'pay' : 'rent'}
          value={values.name}
          onChangeText={(name) => set({ name })}
        />
      </Field>
      {!isTransfer && values.payee !== null && (
        <Field label={payeeLabel} error={at('payee')}>
          <Input accessibilityLabel={payeeLabel} invalid={at('payee') !== undefined} autoCorrect={false} value={values.payee} onChangeText={(payee) => set({ payee })} />
        </Field>
      )}
      <Field label="amount" error={at('amount_cents')}>
        <Input
          accessibilityLabel="amount"
          invalid={at('amount_cents') !== undefined}
          keyboardType="decimal-pad"
          placeholder="0.00"
          value={values.amount}
          onChangeText={(amount) => set({ amount })}
        />
      </Field>
      <Field label={isTransfer ? 'out of' : 'account'} error={at('account_id')}>
        <AccountSelect label={isTransfer ? 'out of' : 'account'} invalid={at('account_id') !== undefined} value={values.accountId} onChange={(accountId) => set({ accountId })} />
      </Field>
      {isTransfer && (
        <Field label="into" error={at('to_account_id')}>
          <AccountSelect label="into" invalid={at('to_account_id') !== undefined} value={values.toAccountId} onChange={(toAccountId) => set({ toAccountId })} />
        </Field>
      )}
      {!isTransfer && (
        <Field label="category" error={at('category_id')}>
          <CategorySelect label="category" isIncoming={isIncoming} invalid={at('category_id') !== undefined} value={values.categoryId} onChange={(categoryId) => set({ categoryId })} />
        </Field>
      )}
      <Field label="how often" error={at('frequency')}>
        <Select
          label="how often"
          placeholder="pick how often"
          invalid={at('frequency') !== undefined}
          value={values.frequency}
          groups={HOW_OFTEN}
          onChange={(frequency) => set({ frequency: frequency as Frequency })}
        />
      </Field>
      <Field label="next date" hint={values.next !== '' && values.next < today ? 'the ones before today will be overdue.' : undefined} error={at('start_date')}>
        <OptionalDateField label="next date" pick="pick the next date" start={today} value={values.next} onChange={(next) => set({ next })} />
      </Field>
      {left > 0 && (
        <Txt size="small" tone="dim" accessibilityLiveRegion="polite">
          it will count from the next date, so {left === 1 ? 'the overdue one goes' : `the ${left} overdue ones go`} away. post {left === 1 ? 'it' : 'them'} first if{' '}
          {left === 1 ? 'it' : 'they'} happened.
        </Txt>
      )}
      {canBeLastDay(values) && <Toggle label="on the last day of every month" value={values.lastDay} onChange={(lastDay) => set({ lastDay })} />}
      <Field label="last date" hint="leave this empty if it goes on." error={at('end_date')}>
        <OptionalDateField label="last date" pick="set a last date" clear="no last date" start={values.next || today} value={values.end} onChange={(end) => set({ end })} />
      </Field>
      <Toggle label="add it on the day without asking me" value={values.auto} onChange={(auto) => set({ auto })} />

      <FormEnd
        busy={busy}
        issues={issues}
        fields={[
          ...['name', 'payee', 'amount_cents', 'category_id', 'account_id', 'to_account_id', 'frequency', 'start_date', 'end_date'],
          // These come from the next date, which says what's wrong with it.
          ...['day_of_month', 'day_of_week'],
        ]}
        onSave={() => void submit(save)}
      />
      {rule && <Skipped rule={rule} today={today} busy={busy} />}
      {rule && <EndRule rule={rule} today={today} busy={busy} submit={submit} />}
    </>
  )
}

interface PartProps {
  rule: RecurringRule
  today: string
  busy: boolean
  submit: (send: () => Promise<Outcome>) => Promise<void>
}

/**
 * The dates that were skipped, each with a way back. Bringing one back is done on its own and leaves
 * the form open: closing it would throw away whatever else was changed in it.
 */
function Skipped({ rule, today, busy: formBusy }: Omit<PartProps, 'submit'>) {
  const { unskipOccurrence } = useCommands()
  const { submit, busy: ownBusy, issues } = useSubmit(() => undefined)
  const busy = formBusy || ownBusy
  const { data = [] } = useSkips()
  const [shown, setShown] = useState(false)
  // A date it no longer falls on wouldn't come back.
  const skips = data.filter((skip) => skip.rule_id === rule.id && nextOn(rule, skip.occurrence_date) === skip.occurrence_date)
  if (skips.length === 0) return null
  return (
    <>
      <Button variant="ghost" size="sm" label={`skipped (${skips.length})`} accessibilityState={{ expanded: shown }} style={styles.start} onPress={() => setShown((now) => !now)} />
      {shown &&
        skips.map((skip) => {
          const date = formatDate(skip.occurrence_date, today)
          return (
            <View key={skip.occurrence_date} style={styles.skip}>
              <Txt style={styles.fill}>{date}</Txt>
              <Button
                size="sm"
                disabled={busy}
                label="bring back"
                accessibilityLabel={`bring back ${date}`}
                onPress={() =>
                  void submit(async () => {
                    const outcome = await unskipOccurrence(skip)
                    if (outcome.status !== 'refused') showToast(`${rule.name}, ${date} is back.`)
                    return outcome
                  })
                }
              />
            </View>
          )
        })}
      {issues.map((issue, i) => (
        <Txt key={i} size="small" tone="bad" accessibilityRole="alert">
          {issue.message}
        </Txt>
      ))}
    </>
  )
}

/** The two ways to be done with a rule. Stopping can be undone. Removing can't, so it asks first. */
function EndRule({ rule, today, busy, submit }: PartProps) {
  const { colors } = useTheme()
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
      <Card accessibilityLabel={`remove ${rule.name}?`} style={{ borderColor: colors['bad-line'] }}>
        <Txt>this can&apos;t be undone. the transactions it made stay.</Txt>
        <View style={styles.pair}>
          <Button label="keep it" style={styles.fill} onPress={() => setAsking(false)} />
          <Button variant="danger" disabled={busy} label="yes, remove it" style={styles.fill} onPress={() => void submit(remove)} />
        </View>
      </Card>
    )
  }
  return (
    <View style={styles.pair}>
      {isGoing && <Button disabled={busy} label="stop after today" style={styles.fill} onPress={() => void submit(stop)} />}
      <Button variant="danger" disabled={busy} label="remove" style={styles.fill} onPress={() => setAsking(true)} />
    </View>
  )
}

const styles = StyleSheet.create({
  start: { alignSelf: 'flex-start' },
  fill: { flex: 1 },
  skip: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  pair: { flexDirection: 'row', gap: 8 },
})
