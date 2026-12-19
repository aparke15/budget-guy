import { describe } from '@kit/budget-core/accounts/describe'
import { toTransaction } from '@kit/budget-core/data/commands'
import { useAccounts, useCategories, useCommands, useLedger, useRecent } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Issue, Transaction, TxnKind } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { blankValues, leftToShare, SIDES, toInput, valuesOf, withoutPart, withPart, type Part, type Side, type Values } from '@kit/budget-core/transactions/values'
import { Button, Card, Field, Input, Segmented, showToast, Toggle, Txt, useTheme } from '@kit/ui-native'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { DateField } from '../date-field.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { AccountSelect, CategorySelect } from './selects.tsx'

const SIDES_OF: Record<TxnKind, typeof SIDES> = {
  standard: SIDES,
  transfer: SIDES,
  opening: [
    { value: 'in', label: 'money i have' },
    { value: 'out', label: 'money i owe' },
  ],
  adjustment: [
    { value: 'in', label: 'added' },
    { value: 'out', label: 'taken off' },
  ],
}

/** How many payees are offered under the field at once. */
const OFFERED = 4

/** Adds a transaction, or edits the one given. `accountId` is the account a new one starts on. `onDone` runs once it's saved. */
export function TransactionForm({ transaction, accountId, onDone }: { transaction?: Transaction; accountId?: string | undefined; onDone: () => void }) {
  const { colors } = useTheme()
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
  const [typingPayee, setTypingPayee] = useState(false)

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
    onDone()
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

  const known = recent.payees.filter((payee) => payee.isIncoming === isIncoming)
  function typePayee(payee: string) {
    const match = known.find((one) => one.name.toLowerCase() === payee.trim().toLowerCase())
    const isOffered = categories.some((category) => category.id === match?.categoryId && category.archived_at === null)
    set({ payee, ...(!isPicked && { categoryId: (isOffered && match?.categoryId) || '' }) })
  }
  const typed = values.payee.trim().toLowerCase()
  const offered = typingPayee && !isTransfer ? known.filter((one) => one.name.toLowerCase().includes(typed) && one.name.toLowerCase() !== typed).slice(0, OFFERED) : []

  const at = (...path: (string | number)[]) => issueAt(issues, ...path)
  const lineFields = ['amount_cents', 'account_id', 'category_id', 'memo']
  // A split that was started stays in the form while it's a transfer, out of sight, and says nothing then.
  const parts = isTransfer ? null : values.parts
  // For a split, the account is asked for once, and every line would say that it's missing.
  const shown = parts ? issues.filter((issue) => !(issue.path?.[2] === 'account_id' && issue.path[1] !== 0)) : issues
  const amountIssue = parts ? undefined : (at('lines', 0, 'amount_cents') ?? at('lines', 1, 'amount_cents'))
  const payeeLabel = isTransfer ? 'name' : isIncoming ? 'from' : 'paid to'

  return (
    <>
      <Segmented label="which way the money went" value={values.side} options={SIDES_OF[kind]} onChange={pickSide} />
      <Field label="amount" error={amountIssue}>
        <Input
          accessibilityLabel="amount"
          invalid={amountIssue !== undefined}
          autoFocus={!transaction}
          keyboardType="decimal-pad"
          placeholder="0.00"
          value={values.amount}
          onChangeText={(amount) => set({ amount })}
          style={styles.amount}
        />
      </Field>

      {!isFixed && (!isTransfer || hasPayee) && (
        <Field label={payeeLabel} error={at('payee')}>
          <Input
            accessibilityLabel={payeeLabel}
            invalid={at('payee') !== undefined}
            autoCorrect={false}
            value={values.payee}
            onChangeText={typePayee}
            onFocus={() => setTypingPayee(true)}
            onBlur={() => setTypingPayee(false)}
          />
          {offered.length > 0 && (
            <View style={styles.offered}>
              {offered.map((payee) => (
                <Pressable
                  key={payee.name}
                  accessibilityRole="button"
                  accessibilityLabel={payee.name}
                  onPress={() => typePayee(payee.name)}
                  style={({ pressed }) => [styles.chip, { borderColor: colors.line, backgroundColor: pressed ? colors.pressed : colors.raised }]}
                >
                  <Txt size="small" numberOfLines={1}>
                    {payee.name}
                  </Txt>
                </Pressable>
              ))}
            </View>
          )}
        </Field>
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
          <View style={styles.category}>
            <Field label="category" error={at('lines', 0, 'category_id')}>
              <CategorySelect
                label="category"
                isIncoming={isIncoming}
                invalid={at('lines', 0, 'category_id') !== undefined}
                value={values.categoryId}
                onChange={(categoryId) => {
                  setIsPicked(true)
                  set({ categoryId })
                }}
              />
            </Field>
            {!isFixed && <Button variant="ghost" size="sm" label="split between categories" style={styles.start} onPress={() => setValues(withPart)} />}
          </View>
        ))}

      {!isFixed && (
        <Field label={isTransfer ? 'out of' : 'account'} error={at('lines', 0, 'account_id')}>
          <AccountSelect label={isTransfer ? 'out of' : 'account'} invalid={at('lines', 0, 'account_id') !== undefined} value={values.accountId} onChange={(accountId) => set({ accountId })} />
        </Field>
      )}
      {isTransfer && (
        <Field label="into" error={at('lines', 1, 'account_id')}>
          <AccountSelect label="into" invalid={at('lines', 1, 'account_id') !== undefined} value={values.toAccountId} onChange={(toAccountId) => set({ toAccountId })} />
        </Field>
      )}
      <Field label="date" error={at('date')}>
        <DateField label="date" value={values.date} onChange={(date) => set({ date })} />
      </Field>
      <Field label="note" error={at('memo')}>
        <Input accessibilityLabel="note" invalid={at('memo') !== undefined} value={values.memo} onChangeText={(memo) => set({ memo })} />
      </Field>
      <Toggle label="cleared the bank" value={values.cleared} onChange={(cleared) => set({ cleared })} />

      <FormEnd
        busy={busy}
        issues={shown}
        fields={['date', 'payee', 'memo', ...(parts ?? [0, 1]).flatMap((_, n) => lineFields.map((field) => `lines,${n},${field}`))]}
        onSave={() => void submit(save)}
      />
      {transaction && <Button variant="danger" label="delete" disabled={busy} onPress={() => void submit(() => deleteTransaction(transaction))} />}
    </>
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
  const { colors } = useTheme()
  const left = leftToShare(values)
  const change = (key: string, to: Partial<Part>) => onChange({ ...values, parts: parts.map((part) => (part.key === key ? { ...part, ...to } : part)) })
  return (
    <Card heading="split between">
      {parts.map((part, n) => {
        const at = (field: string) => issueAt(issues, 'lines', n, field)
        return (
          <View key={part.key} accessibilityLabel={`part ${n + 1}`} style={[styles.part, { borderBottomColor: colors.line }]}>
            <Field label="category" error={at('category_id')}>
              <CategorySelect
                label={`category of part ${n + 1}`}
                isIncoming={isIncoming}
                invalid={at('category_id') !== undefined}
                value={part.categoryId}
                onChange={(categoryId) => change(part.key, { categoryId })}
              />
            </Field>
            <Field label="amount" error={at('amount_cents')}>
              {/* Not the number pad: a part that goes against the rest, such as a discount, has a minus in front. */}
              <Input
                accessibilityLabel={`amount of part ${n + 1}`}
                invalid={at('amount_cents') !== undefined}
                keyboardType="numbers-and-punctuation"
                placeholder="0.00"
                value={part.amount}
                onChangeText={(amount) => change(part.key, { amount })}
              />
            </Field>
            <Field label="note" error={at('memo')}>
              <Input accessibilityLabel={`note for part ${n + 1}`} invalid={at('memo') !== undefined} value={part.memo} onChangeText={(memo) => change(part.key, { memo })} />
            </Field>
            <Button size="sm" label="remove" accessibilityLabel={`remove part ${n + 1}`} style={styles.start} onPress={() => onChange(withoutPart(values, part.key))} />
          </View>
        )
      })}
      <View style={styles.left}>
        <Txt size="small" tone="dim" accessibilityLiveRegion="polite" style={styles.leftText}>
          {left === null ? 'type the whole amount first.' : left === 0 ? 'it adds up.' : left > 0 ? `${formatCents(left, currency)} left` : `${formatCents(-left, currency)} too much`}
        </Txt>
        <Button size="sm" label="add a part" onPress={() => onChange(withPart(values))} />
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  amount: { minHeight: 60, fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  offered: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, maxWidth: '100%', borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, justifyContent: 'center' },
  category: { gap: 4 },
  start: { alignSelf: 'flex-start' },
  part: { gap: 10, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  left: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  leftText: { flex: 1 },
})
