import { describe } from '@kit/budget-core/accounts/describe'
import { toTransaction } from '@kit/budget-core/data/commands'
import { useAccounts, useCategories, useCommands, useLedger, useRecent } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Transaction } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { blankValues, SIDES, toInput, type Side, type Values } from '@kit/budget-core/transactions/values'
import { Field, Input, Segmented, showToast, Toggle, Txt, useTheme } from '@kit/ui-native'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { DateField } from '../date-field.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { AccountSelect, CategorySelect } from './selects.tsx'

/** How many payees are offered under the field at once. */
const OFFERED = 4

/** Adds a transaction. `accountId` is the account it starts on. `onDone` runs once it's saved. */
export function TransactionForm({ accountId, onDone }: { accountId?: string | undefined; onDone: () => void }) {
  const { colors } = useTheme()
  const { currency, time_zone } = useLedger()
  const { data: accounts = [] } = useAccounts()
  const { data: categories = [] } = useCategories()
  const recent = useRecent()
  const { saveTransaction, deleteTransaction } = useCommands()

  const open = accounts.filter((account) => account.archived_at === null)
  const [values, setValues] = useState<Values>(() => {
    const usual = [accountId, recent.accountId].find((id) => open.some((account) => account.id === id))
    return blankValues({ date: todayIn(time_zone), accountId: usual ?? open[0]?.id ?? '' })
  })
  const set = (change: Partial<Values>) => setValues((now) => ({ ...now, ...change }))
  // A category the person picked stays. One that came with the payee goes when the payee changes.
  const [isPicked, setIsPicked] = useState(false)
  const [typingPayee, setTypingPayee] = useState(false)

  const isTransfer = values.side === 'transfer'
  const isIncoming = values.side === 'in'

  const name = (saved: Transaction) => {
    const names = (some: { id: string; name: string }[]) => new Map(some.map((one) => [one.id, one.name]))
    return describe(saved, values.accountId, { accounts: names(accounts), categories: names(categories) }).title
  }
  const { submit, busy, issues } = useSubmit((outcome) => {
    const saved = 'rows' in outcome && toTransaction(outcome.rows)
    if (saved) {
      const cents = saved.lines.filter((line) => line.account_id === values.accountId).reduce((sum, line) => sum + line.amount_cents, 0)
      showToast(`added ${name(saved)}, ${formatCents(cents, currency)}.`, undoing(() => deleteTransaction(saved)))
    }
    onDone()
  })

  async function save(): Promise<Outcome> {
    const form = toInput(values)
    return 'issues' in form ? { status: 'refused', ...form } : saveTransaction(form.input)
  }

  function pickSide(side: Side) {
    const others = open.filter((account) => account.id !== values.accountId)
    const isIncome = categories.some((category) => category.id === values.categoryId && category.kind === 'income')
    set({
      side,
      // With two accounts there's only one it can be.
      ...(side === 'transfer' && !values.toAccountId && others.length === 1 && { toAccountId: others[0]!.id }),
      // Not asked for on a transfer, so it mustn't be saved out of sight.
      ...(side === 'transfer' && { payee: '' }),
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
  const offered = typingPayee ? known.filter((one) => one.name.toLowerCase().includes(typed) && one.name.toLowerCase() !== typed).slice(0, OFFERED) : []

  const at = (...path: (string | number)[]) => issueAt(issues, ...path)
  const lineFields = ['amount_cents', 'account_id', 'category_id', 'memo']
  const amountIssue = at('lines', 0, 'amount_cents') ?? at('lines', 1, 'amount_cents')

  return (
    <>
      <Segmented label="which way the money went" value={values.side} options={SIDES} onChange={pickSide} />
      <Field label="amount" error={amountIssue}>
        <Input
          accessibilityLabel="amount"
          invalid={amountIssue !== undefined}
          autoFocus
          keyboardType="decimal-pad"
          placeholder="0.00"
          value={values.amount}
          onChangeText={(amount) => set({ amount })}
          style={styles.amount}
        />
      </Field>

      {!isTransfer && (
        <Field label={isIncoming ? 'from' : 'paid to'} error={at('payee')}>
          <Input
            accessibilityLabel={isIncoming ? 'from' : 'paid to'}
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

      {!isTransfer && (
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
      )}

      <Field label={isTransfer ? 'out of' : 'account'} error={at('lines', 0, 'account_id')}>
        <AccountSelect label={isTransfer ? 'out of' : 'account'} invalid={at('lines', 0, 'account_id') !== undefined} value={values.accountId} onChange={(accountId) => set({ accountId })} />
      </Field>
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
        issues={issues}
        fields={['date', 'payee', 'memo', ...[0, 1].flatMap((n) => lineFields.map((field) => `lines,${n},${field}`))]}
        onSave={() => void submit(save)}
      />
    </>
  )
}

const styles = StyleSheet.create({
  amount: { minHeight: 60, fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  offered: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, maxWidth: '100%', borderWidth: 1, borderRadius: 18, paddingHorizontal: 12, justifyContent: 'center' },
})
