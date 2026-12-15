import { Button } from '@kit/ui'
import { useState } from 'react'
import { useParams } from 'react-router'
import { AccountSheet } from '../accounts/account-sheet.tsx'
import { Register } from '../accounts/register.tsx'
import { ACCOUNT_TYPES } from '../accounts/types.ts'
import { Amount } from '../amount.tsx'
import { useAccounts, useBalances, useLedger, useRegister, useRules } from '../data/hooks.ts'
import type { Shown } from '../data/overlay.ts'
import type { Account as AccountRecord } from '../data/rows.ts'
import { Freshness, Late } from '../freshness.tsx'
import { formatCents } from '../money.ts'
import { touches } from '../rules/schedule.ts'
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
  const { currency } = useLedger()
  const balances = useBalances()
  const register = useRegister(account.id)
  const rules = useRules().data?.filter((rule) => touches(rule, account.id)) ?? []
  const [editing, setEditing] = useState(false)
  const balance = balances.data?.get(account.id)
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
          </dl>
          {balance.outdated && <Late>missing your latest changes</Late>}
        </div>
      )}
      <RowLink to={`/accounts/${account.id}/recurring`}>recurring rules{rules.length > 0 && ` (${rules.length})`}</RowLink>
      <Freshness reads={[balances, register]} />
      <Register accountId={account.id} register={register} outdated={balance?.outdated ?? false} />
      {editing && <AccountSheet account={account} onClose={() => setEditing(false)} />}
    </Screen>
  )
}
