import { ACCOUNT_TYPES } from '@kit/budget-core/accounts/types'
import { useAccounts, useBalances, useLedger, usePending } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account } from '@kit/budget-core/data/rows'
import { touches } from '@kit/budget-core/data/schedule'
import { todayIn } from '@kit/budget-core/dates'
import { Button, Group, Screen, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet } from 'react-native'
import { AccountRow } from '../../../../account-row.tsx'
import { Freshness } from '../../../../freshness.tsx'
import { useOpenSheet } from '../../../../sheets.ts'
import { useRefresh } from '../../../../use-refresh.ts'

export default function Accounts() {
  const accounts = useAccounts()
  const balances = useBalances()
  const pending = usePending()
  const today = todayIn(useLedger().time_zone)
  const open = useOpenSheet()
  const [showArchived, setShowArchived] = useState(false)
  const overdue = pending.data?.filter(({ occurrence_date }) => occurrence_date < today) ?? []
  const inUse = accounts.data?.filter((account) => account.archived_at === null) ?? []
  const archived = accounts.data?.filter((account) => account.archived_at !== null) ?? []
  const list = (some: Shown<Account>[]) => (
    <Group>
      {some.map((account) => {
        const late = overdue.filter((one) => touches(one, account.id)).length
        return (
          <AccountRow key={account.id} account={account} balance={balances.data?.get(account.id)}>
            {ACCOUNT_TYPES[account.type]}
            {late > 0 && ` · ${late} overdue`}
          </AccountRow>
        )
      })}
    </Group>
  )

  return (
    <Screen title="accounts" refresh={useRefresh()}>
      <Freshness reads={[accounts, balances, pending]} />
      {accounts.data?.length === 0 && <Txt tone="dim">add the accounts you use day to day, such as checking and a credit card.</Txt>}
      {list(inUse)}
      {accounts.data && <Button label="add account" onPress={() => open({ sheet: 'account' })} />}
      {inUse.length > 1 && <Button variant="ghost" size="sm" label="change the order" style={styles.start} onPress={() => open({ sheet: 'order', accounts: inUse })} />}
      {archived.length > 0 && (
        <>
          <Button
            variant="ghost"
            size="sm"
            label={`archived (${archived.length})`}
            accessibilityState={{ expanded: showArchived }}
            style={styles.start}
            onPress={() => setShowArchived((shown) => !shown)}
          />
          {showArchived && list(archived)}
        </>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  start: { alignSelf: 'flex-start' },
})
