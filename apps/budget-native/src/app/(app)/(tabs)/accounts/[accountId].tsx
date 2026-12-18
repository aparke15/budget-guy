import { ACCOUNT_TYPES } from '@kit/budget-core/accounts/types'
import { useAccounts, useBalances, useLedger, usePending, useProjections, useRegister, useRules } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account as AccountRecord } from '@kit/budget-core/data/rows'
import { touches } from '@kit/budget-core/data/schedule'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { Button, Late, Screen, Txt, useTheme } from '@kit/ui-native'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { Pressable, StyleSheet, View } from 'react-native'
import { Register } from '../../../../accounts/register.tsx'
import { Amount } from '../../../../amount.tsx'
import { ComingUp } from '../../../../coming-up.tsx'
import { Freshness } from '../../../../freshness.tsx'
import { useOpenSheet } from '../../../../sheets.ts'
import { useRefresh } from '../../../../use-refresh.ts'

/** One account: what's in it, and everything that happened to it. */
export default function Account() {
  const { accountId } = useLocalSearchParams<{ accountId: string }>()
  const accounts = useAccounts()
  const account = accounts.data?.find(({ id }) => id === accountId)
  if (account) return <OneAccount key={account.id} account={account} />
  return (
    <Screen>
      <Freshness reads={[accounts]} />
      {accounts.data && <Txt tone="dim">there&apos;s no account here. it may have been removed on another device.</Txt>}
    </Screen>
  )
}

function OneAccount({ account }: { account: Shown<AccountRecord> }) {
  const { colors } = useTheme()
  const { currency, time_zone } = useLedger()
  const today = todayIn(time_zone)
  const balances = useBalances()
  const projections = useProjections()
  const register = useRegister(account.id)
  const pending = usePending()
  const open = useOpenSheet()
  const router = useRouter()
  const rules = useRules().data?.filter((rule) => touches(rule, account.id)) ?? []
  const balance = balances.data?.get(account.id)
  const projection = projections.data?.get(account.id)
  // With nothing coming up, it would only say the same again.
  const isMoving = projection && [projection.projected_cents, projection.low_cents].some((cents) => cents !== projection.current_cents)

  const figure = (name: string, cents: number, size: 'figure' | 'heading' = 'figure') => (
    <View style={styles.figure} accessible>
      <Txt size="small" tone="dim">
        {name}
      </Txt>
      <Amount cents={cents} size={size} />
    </View>
  )
  return (
    <Screen refresh={useRefresh()}>
      <Stack.Screen
        options={{
          title: account.name,
          headerRight: () => (
            <Pressable accessibilityRole="button" accessibilityLabel="edit account" onPress={() => open({ sheet: 'account', account })} style={styles.edit}>
              <Txt size="strong">edit</Txt>
            </Pressable>
          ),
        }}
      />
      <Txt size="small" tone="dim">
        {ACCOUNT_TYPES[account.type]}
        {account.credit_limit_cents !== null && `, ${formatCents(account.credit_limit_cents, currency)} limit`}
        {account.archived_at !== null && ', archived'}
      </Txt>
      {balance && (
        <View style={[styles.card, { backgroundColor: colors.panel, borderColor: colors.line }]}>
          <View style={styles.figures}>
            {figure('current balance', balance.current_cents)}
            {figure('cleared', balance.cleared_cents)}
          </View>
          {isMoving && (
            <View style={[styles.figures, styles.later, { borderTopColor: colors.line }]}>
              {figure('in 30 days', projection.projected_cents, 'heading')}
              {figure(`low point, ${formatDate(projection.low_date, today, { weekday: false })}`, projection.low_cents, 'heading')}
            </View>
          )}
          {(balance.outdated || (isMoving && projection.outdated)) && <Late>missing your latest changes</Late>}
          <Button variant="ghost" size="sm" label="adjust balance" style={styles.adjust} onPress={() => open({ sheet: 'adjust', account, balance })} />
        </View>
      )}
      <Button
        label={`recurring transactions${rules.length > 0 ? ` (${rules.length})` : ''}`}
        onPress={() => router.push({ pathname: '/accounts/recurring/[accountId]', params: { accountId: account.id } })}
      />
      <Freshness reads={[balances, projections, pending, register]} />
      <ComingUp
        accountId={account.id}
        pending={pending.data?.filter((occurrence) => touches(occurrence, account.id)) ?? []}
        later={register.data?.map((row) => row.transaction).filter(({ date }) => date > today) ?? []}
      />
      <Register accountId={account.id} register={register} outdated={balance?.outdated ?? false} />
    </Screen>
  )
}

const styles = StyleSheet.create({
  edit: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'center' },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
  figures: { flexDirection: 'row', gap: 16 },
  figure: { flex: 1, gap: 2 },
  later: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  adjust: { alignSelf: 'flex-start', marginLeft: -12, marginBottom: -8 },
})
