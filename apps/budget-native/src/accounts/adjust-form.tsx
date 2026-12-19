import { BALANCE_SIDES, type BalanceSide } from '@kit/budget-core/accounts/types'
import { toTransaction } from '@kit/budget-core/data/commands'
import { useCommands, useLedger, type BalanceFigure } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Account, Balance } from '@kit/budget-core/data/rows'
import { formatCents, parseCents } from '@kit/budget-core/money'
import { Field, Input, Late, Segmented, showToast, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { FormEnd } from '../form-end.tsx'
import { issueAt, undoing, useSubmit } from '../submit.ts'

const refused = (message: string): Outcome => ({ status: 'refused', issues: [{ code: 'invalid-input', message, path: ['balance'] }] })

/** Makes an account hold what it really does, by adding the difference. `balance` is the latest there is. */
export function AdjustForm({ account, balance, onDone }: { account: Account; balance: Balance & { outdated: boolean }; onDone: () => void }) {
  const { currency } = useLedger()
  const { adjustBalance, deleteTransaction } = useCommands()
  const { submit, busy, issues } = useSubmit((outcome) => {
    const saved = 'rows' in outcome && toTransaction(outcome.rows)
    if (saved) showToast(`adjusted ${account.name} by ${formatCents(saved.lines[0]!.amount_cents, currency, { plus: true })}.`, undoing(() => deleteTransaction(saved)))
    onDone()
  })

  const [typed, setTyped] = useState('')
  const [side, setSide] = useState<BalanceSide>(balance.current_cents < 0 || (account.type === 'credit' && balance.current_cents === 0) ? 'owes' : 'has')
  const [figure, setFigure] = useState<BalanceFigure>('current_cents')
  // Nothing clears in a tin of cash.
  const hasTwo = account.type !== 'cash' && balance.current_cents !== balance.cleared_cents

  const money = (cents: number) => formatCents(cents, currency)
  const from = balance[hasTwo ? figure : 'current_cents']
  const cents = parseCents(typed)
  const to = cents && side === 'owes' ? -cents : cents
  const difference = to === null ? null : to - from

  async function save(): Promise<Outcome> {
    if (!typed.trim()) return refused("type what's really there. it can be 0.")
    if (to === null) return refused("that isn't an amount.")
    if (to === from) return refused("it already matches, so there's nothing to adjust.")
    return adjustBalance(account.id, hasTwo ? figure : 'current_cents', from, to)
  }

  const issue = issueAt(issues, 'balance')
  return (
    <>
      <Segmented label="is this money you have or owe?" value={side} onChange={setSide} options={BALANCE_SIDES} />
      <Field label="real balance" hint={account.type === 'cash' ? 'count what you have.' : 'what your bank says it is right now.'} error={issue}>
        <Input
          accessibilityLabel="real balance"
          invalid={issue !== undefined}
          autoFocus
          keyboardType="decimal-pad"
          placeholder="0.00"
          value={typed}
          onChangeText={setTyped}
          style={styles.amount}
        />
      </Field>
      {hasTwo && (
        <Field label="compare it with">
          <Segmented
            label="compare it with"
            value={figure}
            onChange={setFigure}
            options={[
              { value: 'current_cents', label: 'current balance' },
              { value: 'cleared_cents', label: 'cleared only' },
            ]}
          />
        </Field>
      )}
      <View>
        <Txt accessibilityLiveRegion="polite">
          {difference === null
            ? `the app has ${money(from)}.`
            : difference === 0
              ? `the app has ${money(from)} too. there's nothing to adjust.`
              : `the app has ${money(from)}. saving ${difference > 0 ? 'adds' : 'takes off'} ${money(Math.abs(difference))}.`}
        </Txt>
        {balance.outdated && <Late>missing your latest changes</Late>}
      </View>
      <FormEnd busy={busy} issues={issues} fields={['balance']} onSave={() => void submit(save)} />
    </>
  )
}

const styles = StyleSheet.create({
  amount: { minHeight: 60, fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
})
