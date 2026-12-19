import { useAccounts, useRules } from '@kit/budget-core/data/hooks'
import { touches } from '@kit/budget-core/data/schedule'
import { Button, Screen, Txt } from '@kit/ui-native'
import { useLocalSearchParams } from 'expo-router'
import { Freshness } from '../../../../../freshness.tsx'
import { RuleList } from '../../../../../rules/rule-list.tsx'
import { useOpenSheet } from '../../../../../sheets.ts'
import { useRefresh } from '../../../../../use-refresh.ts'

/** What happens to one account on a schedule, and where its recurring transactions are added. */
export default function AccountRecurring() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>()
  const accounts = useAccounts()
  const rules = useRules()
  const open = useOpenSheet()
  const refresh = useRefresh()
  const account = accounts.data?.find(({ id }) => id === accountId)
  const mine = account && rules.data?.filter((rule) => touches(rule, account.id))
  return (
    <Screen refresh={refresh}>
      {account && (
        <Txt size="small" tone="dim">
          for {account.name}
        </Txt>
      )}
      <Freshness reads={[accounts, rules]} />
      {accounts.data && !account && <Txt tone="dim">there&apos;s no account here. it may have been removed on another device.</Txt>}
      {mine?.length === 0 && <Txt tone="dim">add what happens here again and again, such as pay, rent or a card payment.</Txt>}
      {account && mine && <RuleList rules={mine} accountId={account.id} />}
      {account?.archived_at === null && <Button label="add recurring transaction" onPress={() => open({ sheet: 'rule', accountId: account.id })} />}
    </Screen>
  )
}
