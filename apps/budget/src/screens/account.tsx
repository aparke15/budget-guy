import { Button } from '@kit/ui'
import { useState } from 'react'
import { useParams } from 'react-router'
import { AccountSheet } from '../accounts/account-sheet.tsx'
import { AdjustSheet } from '../accounts/adjust-sheet.tsx'
import { ComingUp } from '../accounts/coming-up.tsx'
import { Register } from '../accounts/register.tsx'
import { ACCOUNT_TYPES } from '@kit/budget-core/accounts/types'
import { Amount } from '../amount.tsx'
import { useAccounts, useBalances, useLedger, usePending, useProjections, useRegister, useRules } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account as AccountRecord } from '@kit/budget-core/data/rows'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { Freshness, Late } from '../freshness.tsx'
import { formatCents } from '@kit/budget-core/money'
import { touches } from '@kit/budget-core/data/schedule'
import { NotFound } from './problems.tsx'
import { RowLink, Screen } from './screen.tsx'

const BACK = { to: '/accounts', label: 'accounts' }

/** One account: what's in it, and everything that happened to it. */
export function Account() {
  const { accountId } = useParams()
  const accounts = useAccounts()
  const account = accounts.data?.find(({ id }) => id === accountId)
  if (account) return <OneAccount key={account.id} account={account} />
  if (accounts.data) return <NotFound />
  return (
    <Screen title="account" back={BACK}>
      <Freshness reads={[accounts]} />
    </Screen>
  )
}

function OneAccount({ account }: { account: Shown<AccountRecord> }) {
  const { currency, time_zone } = useLedger()
  const today = todayIn(time_zone)
  const balances = useBalances()
  const projections = useProjections()
  const register = useRegister(account.id)
  const pending = usePending()
  const rules = useRules().data?.filter((rule) => touches(rule, account.id)) ?? []
  const [editing, setEditing] = useState(false)
  const [adjusting, setAdjusting] = useState(false)
  const balance = balances.data?.get(account.id)
  const projection = projections.data?.get(account.id)
  // With nothing coming up, it would only say the same again.
  const isMoving = projection && [projection.projected_cents, projection.low_cents].some((cents) => cents !== projection.current_cents)
  return (
    <Screen
      title={account.name}
      back={BACK}
      action={
        <Button size="sm" onClick={() => setEditing(true)}>
          edit
        </Button>
      }
    >
      <p className="-mt-3 text-sm text-dim">
        {ACCOUNT_TYPES[account.type]}
        {account.credit_limit_cents !== null && `, ${formatCents(account.credit_limit_cents, currency)} limit`}
        {account.archived_at !== null && ', archived'}
      </p>
      {balance && (
        <div className="rounded-2xl border border-line bg-panel p-4">
          <dl className="flex flex-wrap gap-x-4 gap-y-2">
            <div className="flex-1">
              <dt className="text-sm text-dim">current balance</dt>
              <dd>
                <Amount cents={balance.current_cents} className="text-2xl font-bold" />
              </dd>
            </div>
            <div className="flex-1">
              <dt className="text-sm text-dim">cleared</dt>
              <dd>
                <Amount cents={balance.cleared_cents} className="text-2xl font-semibold" />
              </dd>
            </div>
            {isMoving && (
              <>
                <div className="basis-full border-t border-line" />
                <div className="flex-1">
                  <dt className="text-sm text-dim">in 30 days</dt>
                  <dd>
                    <Amount cents={projection.projected_cents} className="text-lg font-semibold" />
                  </dd>
                </div>
                <div className="flex-1">
                  <dt className="text-sm text-dim">low point, {formatDate(projection.low_date, today, { weekday: false })}</dt>
                  <dd>
                    <Amount cents={projection.low_cents} className="text-lg font-semibold" />
                  </dd>
                </div>
              </>
            )}
          </dl>
          {(balance.outdated || (isMoving && projection.outdated)) && <Late>missing your latest changes</Late>}
          <Button variant="ghost" size="sm" className="mt-2 -mb-2 -ml-3 block" onClick={() => setAdjusting(true)}>
            adjust balance
          </Button>
        </div>
      )}
      <RowLink to={`/accounts/${account.id}/recurring`}>recurring transactions{rules.length > 0 && ` (${rules.length})`}</RowLink>
      <Freshness reads={[balances, projections, pending, register]} />
      <ComingUp
        accountId={account.id}
        pending={pending.data?.filter((occurrence) => touches(occurrence, account.id)) ?? []}
        later={register.data?.map((row) => row.transaction).filter(({ date }) => date > today) ?? []}
      />
      <Register accountId={account.id} register={register} outdated={balance?.outdated ?? false} />
      {editing && <AccountSheet account={account} onClose={() => setEditing(false)} />}
      {adjusting && balance && <AdjustSheet account={account} balance={balance} onClose={() => setAdjusting(false)} />}
    </Screen>
  )
}
