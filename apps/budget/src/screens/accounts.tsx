import { Button } from '@kit/ui'
import { useState } from 'react'
import { Link } from 'react-router'
import { AccountSheet } from '../accounts/account-sheet.tsx'
import { ACCOUNT_TYPES } from '../accounts/types.ts'
import { Amount } from '../amount.tsx'
import { useAccounts, useBalances, useLedger, usePending } from '../data/hooks.ts'
import type { Shown } from '../data/overlay.ts'
import type { Account, Balance } from '../data/rows.ts'
import { touches } from '../data/schedule.ts'
import { todayIn } from '../dates.ts'
import { Freshness, Late } from '../freshness.tsx'
import { Empty, Screen } from './screen.tsx'

export function Accounts() {
  const accounts = useAccounts()
  const balances = useBalances()
  const pending = usePending()
  const today = todayIn(useLedger().time_zone)
  const overdue = pending.data?.filter(({ occurrence_date }) => occurrence_date < today) ?? []
  const [adding, setAdding] = useState(false)
  const inUse = accounts.data?.filter((account) => account.archived_at === null) ?? []
  const archived = accounts.data?.filter((account) => account.archived_at !== null) ?? []
  const list = (some: Shown<Account>[]) => (
    <ul className="flex flex-col gap-2">
      {some.map((account) => (
        <li key={account.id}>
          <AccountRow account={account} balance={balances.data?.get(account.id)} overdue={overdue.filter((one) => touches(one, account.id)).length} />
        </li>
      ))}
    </ul>
  )

  return (
    <Screen
      title="accounts"
      action={
        <Button size="sm" onClick={() => setAdding(true)}>
          add account
        </Button>
      }
    >
      <Freshness reads={[accounts, balances, pending]} />
      {accounts.data?.length === 0 && <Empty>add the accounts you use day to day, such as checking and a credit card.</Empty>}
      {list(inUse)}
      {archived.length > 0 && (
        <details>
          <summary className="flex min-h-12 items-center font-semibold text-dim">archived ({archived.length})</summary>
          {list(archived)}
        </details>
      )}
      {adding && <AccountSheet onClose={() => setAdding(false)} />}
    </Screen>
  )
}

function AccountRow({ account, balance, overdue }: { account: Shown<Account>; balance: (Balance & { outdated: boolean }) | undefined; overdue: number }) {
  return (
    <Link
      to={`/accounts/${account.id}`}
      className="flex min-h-16 items-center justify-between gap-3 rounded-2xl border border-line bg-panel px-4 py-3 active:bg-pressed"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold break-words">{account.name}</span>
        <span className="block text-sm text-dim">
          {ACCOUNT_TYPES[account.type]}
          {overdue > 0 && ` · ${overdue} overdue`}
        </span>
      </span>
      <span className="flex flex-col items-end">
        {balance && <Amount cents={balance.current_cents} className="font-semibold" />}
        {account.waiting ? <Late>not sent yet</Late> : balance?.outdated && <Late>missing your latest changes</Late>}
      </span>
    </Link>
  )
}
