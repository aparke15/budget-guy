import { useAccounts, useRules } from '@kit/budget-core/data/hooks'
import { Button, Screen, Txt } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { Freshness } from '../../../../freshness.tsx'
import { RuleList } from '../../../../rules/rule-list.tsx'
import { useRefresh } from '../../../../use-refresh.ts'

/** Every recurring transaction, under the account it belongs to. They're added from there (docs/adr/0004). */
export default function Recurring() {
  const router = useRouter()
  const accounts = useAccounts()
  const rules = useRules()
  return (
    <Screen refresh={useRefresh()}>
      <Freshness reads={[accounts, rules]} />
      {rules.data?.length === 0 && (
        <>
          <Txt tone="dim">a recurring transaction belongs to an account. open one to add its pay, rent or card payments.</Txt>
          <Button label="go to accounts" onPress={() => router.navigate('/accounts')} />
        </>
      )}
      {accounts.data?.map((account) => {
        const mine = rules.data?.filter((rule) => rule.account_id === account.id) ?? []
        if (mine.length === 0) return null
        return (
          <View key={account.id} accessibilityLabel={account.name} style={styles.account}>
            <Button
              variant="ghost"
              label={account.name}
              accessibilityHint="opens this account's recurring transactions, over the list of accounts"
              style={styles.name}
              onPress={() => router.push({ pathname: '/accounts/recurring/[accountId]', params: { accountId: account.id } }, { withAnchor: true })}
            />
            <RuleList rules={mine} accountId={account.id} />
          </View>
        )
      })}
    </Screen>
  )
}

const styles = StyleSheet.create({
  account: { gap: 8 },
  name: { alignSelf: 'flex-start', marginLeft: -16 },
})
