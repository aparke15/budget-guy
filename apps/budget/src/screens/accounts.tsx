import { Button } from '@kit/ui'
import { useState } from 'react'
import { AccountRow } from '../accounts/account-row.tsx'
import { AccountSheet } from '../accounts/account-sheet.tsx'
import { OrderSheet } from '../accounts/order-sheet.tsx'
import { ACCOUNT_TYPES } from '@kit/budget-core/accounts/types'
import { useAccounts, useBalances, useLedger, usePending } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account } from '@kit/budget-core/data/rows'
import { touches } from '@kit/budget-core/data/schedule'
import { todayIn } from '@kit/budget-core/dates'
import { Freshness } from '../freshness.tsx'
import { List } from '../list.tsx'
import { Empty, Screen } from './screen.tsx'

export function Accounts() {
  const accounts = useAccounts()
  const balances = useBalances()
  const pending = usePending()
  const today = todayIn(useLedger().time_zone)
  const overdue = pending.data?.filter(({ occurrence_date }) => occurrence_date < today) ?? []
  const [adding, setAdding] = useState(false)
  const [ordering, setOrdering] = useState(false)
  const inUse = accounts.data?.filter((account) => account.archived_at === null) ?? []
  const archived = accounts.data?.filter((account) => account.archived_at !== null) ?? []
  const list = (some: Shown<Account>[]) => (
    <List>
      {some.map((account) => {
        const late = overdue.filter((one) => touches(one, account.id)).length
        return (
          <AccountRow key={account.id} account={account} balance={balances.data?.get(account.id)}>
            {ACCOUNT_TYPES[account.type]}
            {late > 0 && ` · ${late} overdue`}
          </AccountRow>
        )
      })}
    </List>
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
      {inUse.length > 0 && list(inUse)}
      {inUse.length > 1 && (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setOrdering(true)}>
          change the order
        </Button>
      )}
      {archived.length > 0 && (
        <details>
          <summary className="flex min-h-12 items-center font-semibold text-dim">archived ({archived.length})</summary>
          {list(archived)}
        </details>
      )}
      {adding && <AccountSheet onClose={() => setAdding(false)} />}
      {ordering && <OrderSheet accounts={inUse} onClose={() => setOrdering(false)} />}
    </Screen>
  )
}
