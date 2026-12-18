import { useAccounts, useBalances, useLedger } from '@kit/budget-core/data/hooks'
import { formatCents } from '@kit/budget-core/money'
import { Card, Screen, Txt } from '@kit/ui-native'
import { StyleSheet, View } from 'react-native'
import { useRefresh } from '../../../use-refresh.ts'

/** Every account in use with its balance. Opening one, and everything done to one, comes later. */
export default function Accounts() {
  const { currency } = useLedger()
  const accounts = useAccounts()
  const balances = useBalances()
  const open = accounts.data?.filter((account) => account.archived_at === null)

  return (
    <Screen title="accounts" refresh={useRefresh()}>
      {accounts.stuck && <Txt tone="dim">{open ? 'no connection. this is what the phone last read.' : "no connection, and this phone hasn't read your accounts yet."}</Txt>}
      {open?.length === 0 && <Txt tone="dim">no accounts yet.</Txt>}
      {open && open.length > 0 && (
        <Card>
          {open.map((account) => {
            const balance = balances.data?.get(account.id)
            return (
              <View key={account.id} style={styles.row}>
                <Txt style={styles.name} numberOfLines={1}>
                  {account.name}
                </Txt>
                {/* A balance that this phone's own changes haven't reached yet isn't shown as if it were right. */}
                <Txt amount tone={balance?.outdated || account.waiting ? 'dim' : 'ink'}>
                  {balance ? formatCents(balance.current_cents, currency) : '…'}
                </Txt>
              </View>
            )
          })}
        </Card>
      )}
    </Screen>
  )
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 32 },
  name: { flex: 1 },
})
