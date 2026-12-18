import { Field, Segmented, Sheet, showToast } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { toTransaction } from '@kit/budget-core/data/commands'
import { useCommands, useLedger, type BalanceFigure } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { Account, Balance } from '@kit/budget-core/data/rows'
import { FormEnd } from '../form-end.tsx'
import { Late } from '../freshness.tsx'
import { formatCents, parseCents } from '@kit/budget-core/money'
import { issueAt, undoing, useSubmit } from '../submit.ts'
import { BALANCE_SIDES, type BalanceSide } from '@kit/budget-core/accounts/types'

const refused = (message: string): Outcome => ({ status: 'refused', issues: [{ code: 'invalid-input', message, path: ['balance'] }] })

/** Makes an account hold what it really does, by adding the difference. `balance` is the latest there is. */
export function AdjustSheet({ account, balance, onClose }: { account: Account; balance: Balance & { outdated: boolean }; onClose: () => void }) {
  const { currency } = useLedger()
  const { adjustBalance, deleteTransaction } = useCommands()
  const { submit, busy, issues } = useSubmit((outcome) => {
    const saved = 'rows' in outcome && toTransaction(outcome.rows)
    if (saved) showToast(`adjusted ${account.name} by ${formatCents(saved.lines[0]!.amount_cents, currency, { plus: true })}.`, undoing(() => deleteTransaction(saved)))
    onClose()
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

  return (
    <Sheet title="adjust balance" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit(save)
        }}
      >
        <Segmented label="is this money you have or owe?" value={side} onChange={setSide} options={BALANCE_SIDES} />
        <Field
          label="real balance"
          hint={account.type === 'cash' ? 'count what you have.' : 'what your bank says it is right now.'}
          error={issueAt(issues, 'balance')}
        >
          {(control) => (
            <input
              {...control}
              className={`${control.className} min-h-14 text-2xl! font-bold tabular-nums`}
              data-autofocus
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          )}
        </Field>
        {hasTwo && (
          <div className="flex flex-col gap-1">
            <p aria-hidden="true" className="text-sm font-semibold text-dim">
              compare it with
            </p>
            <Segmented
              label="compare it with"
              value={figure}
              onChange={setFigure}
              options={[
                { value: 'current_cents', label: 'current balance' },
                { value: 'cleared_cents', label: 'cleared only' },
              ]}
            />
          </div>
        )}
        <div>
          <p aria-live="polite">
            {difference === null
              ? `the app has ${money(from)}.`
              : difference === 0
                ? `the app has ${money(from)} too. there's nothing to adjust.`
                : `the app has ${money(from)}. saving ${difference > 0 ? 'adds' : 'takes off'} ${money(Math.abs(difference))}.`}
          </p>
          {balance.outdated && <Late>missing your latest changes</Late>}
        </div>
        <FormEnd busy={busy} issues={issues} fields={['balance']} />
      </form>
    </Sheet>
  )
}
