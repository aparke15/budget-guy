import { useAccounts, useBalances } from '@kit/budget-core/data/hooks'
import { Group, Screen, Txt } from '@kit/ui-native'
import { AccountRow } from '../../../account-row.tsx'
import { Freshness } from '../../../freshness.tsx'
import { useRefresh } from '../../../use-refresh.ts'

/** Every account in use with its balance. Opening one, and everything done to one, comes later. */
export default function Accounts() {
  const accounts = useAccounts()
  const balances = useBalances()
  const open = accounts.data?.filter((account) => account.archived_at === null)
  return (
    <Screen title="accounts" refresh={useRefresh()}>
      <Freshness reads={[accounts, balances]} />
      {open?.length === 0 && <Txt tone="dim">no accounts yet.</Txt>}
      <Group>{open?.map((account) => <AccountRow key={account.id} account={account} balance={balances.data?.get(account.id)} />)}</Group>
    </Screen>
  )
}
