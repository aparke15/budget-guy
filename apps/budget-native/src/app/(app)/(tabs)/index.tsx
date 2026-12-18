import { centsOf, describe } from '@kit/budget-core/accounts/describe'
import { addUp, outlook } from '@kit/budget-core/accounts/figures'
import {
  useAccounts,
  useActuals,
  useBalances,
  useCategories,
  useLastBackup,
  useLatest,
  useLedger,
  useNames,
  usePending,
  usePlan,
  useProjections,
} from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account, Balance, Projection, Transaction } from '@kit/budget-core/data/rows'
import { formatDate, formatMonth, formatTime, monthOf, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { describe as describeProgress, planRows, totals, type Amounts, type PlanRow } from '@kit/budget-core/plan/month'
import { Button, FirstFew, Group, Late, Meter, Screen, Txt, useTheme } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'
import { AccountRow } from '../../../account-row.tsx'
import { Amount } from '../../../amount.tsx'
import { ChangesStatus } from '../../../changes.tsx'
import { ComingUp } from '../../../coming-up.tsx'
import { EntryRow } from '../../../entry-row.tsx'
import { Freshness } from '../../../freshness.tsx'
import { useOpenSheet } from '../../../sheets.ts'
import { useRefresh } from '../../../use-refresh.ts'

/** How many of the latest transactions there are to look through. The rest are in their accounts. */
const RECENT = 10

/**
 * Everything at once: what there is, what needs doing, and how the month is going. It's put together
 * from the same reads as the web app's dashboard, so the two can't say different things.
 */
export default function Dashboard() {
  const router = useRouter()
  const { currency, time_zone } = useLedger()
  const today = todayIn(time_zone)
  const month = monthOf(today)
  const accounts = useAccounts()
  const balances = useBalances()
  const projections = useProjections()
  const pending = usePending()
  const latest = useLatest()
  const categories = useCategories()
  const plan = usePlan(month)
  const actuals = useActuals(month)

  const inUse = accounts.data?.filter((account) => account.archived_at === null) ?? []
  const expected = pending.data ?? []
  const rows = categories.data && plan.data && actuals.data && planRows(categories.data, plan.data, actuals.data.cents)
  return (
    <Screen title="dashboard" refresh={useRefresh()}>
      <Freshness reads={[accounts, balances, projections, pending, latest, categories, plan, actuals]} />
      <ChangesStatus />
      <BackupWarning />
      {accounts.data && inUse.length === 0 && <Txt tone="dim">start with the accounts you use day to day, and what&apos;s in them now.</Txt>}
      {accounts.data && inUse.length === 0 && <Button variant="primary" label="go to accounts" onPress={() => router.navigate('/accounts')} />}
      {inUse.length > 0 && balances.data && <Totals accounts={inUse} balances={balances.data} projections={projections.data} />}
      <ComingUp pending={expected.filter(({ occurrence_date }) => occurrence_date < today)} later={[]} />
      {inUse.length > 0 && (
        <Group title="accounts">
          {inUse.map((account) => {
            const projection = projections.data?.get(account.id)
            const more = projection && outlook(account, projection, currency, today)
            return (
              <AccountRow key={account.id} account={account} balance={balances.data?.get(account.id)}>
                {more && (
                  <Txt size="small" tone={more.isBad ? 'negative' : 'dim'} style={more.isBad && styles.bad}>
                    {more.text}
                  </Txt>
                )}
              </AccountRow>
            )
          })}
        </Group>
      )}
      <ComingUp pending={expected.filter(({ occurrence_date }) => occurrence_date >= today)} later={latest.data?.filter(({ date }) => date > today) ?? []} />
      {inUse.length > 0 && rows && <Month name={formatMonth(month, today)} rows={rows} outdated={actuals.data?.outdated ?? false} onOpen={() => router.navigate('/plan')} />}
      <Recent transactions={latest.data?.filter(({ date }) => date <= today).slice(0, RECENT) ?? []} today={today} />
    </Screen>
  )
}

/** For where it can't be missed. It's only there when backups were being made and then stopped. */
function BackupWarning() {
  const { colors } = useTheme()
  const backup = useLastBackup()
  if (!backup?.isOld) return null
  return (
    <View accessibilityRole="alert" style={[styles.warning, { borderColor: colors['bad-line'] }]}>
      <Txt>
        <Txt size="strong" tone="bad">
          backups have stopped.
        </Txt>{' '}
        the last one was {formatTime(backup.at!)}.
      </Txt>
    </View>
  )
}

type Dated<T> = ReadonlyMap<string, T & { outdated: boolean }>

/** Cash, owed and net, now and in 30 days. Without a card, cash is all there is. */
function Totals({ accounts, balances, projections }: { accounts: Account[]; balances: Dated<Balance>; projections: Dated<Projection> | undefined }) {
  const { colors } = useTheme()
  const { currency } = useLedger()
  const now = addUp(accounts, (id) => balances.get(id)?.current_cents)
  const later = projections && addUp(accounts, (id) => projections.get(id)?.projected_cents)
  // With nothing coming up, it would only say the same again.
  const isMoving = later && (later.cash !== now.cash || later.owed !== now.owed)
  const outdated = accounts.some(({ id }) => (balances.get(id)?.outdated ?? true) || (isMoving && projections.get(id)?.outdated))

  const figure = (name: 'cash' | 'owed' | 'net', size: 'figure' | 'heading' = 'figure') => (
    <View style={styles.figure} accessible accessibilityLabel={`${name} ${formatCents(now[name], currency)}${isMoving ? `, ${formatCents(later[name], currency)} in 30 days` : ''}`}>
      <Txt size="small" tone="dim">
        {name}
      </Txt>
      {/* Owed says which way it goes by its name. */}
      {name === 'owed' ? (
        <Txt amount size={size} adjustsFontSizeToFit numberOfLines={1}>
          {formatCents(now.owed, currency)}
        </Txt>
      ) : (
        <Amount cents={now[name]} size={size} />
      )}
      {isMoving && (
        <Txt amount size="small" tone="dim">
          {formatCents(later[name], currency)} in 30 days
        </Txt>
      )}
    </View>
  )
  return (
    <View style={[styles.totals, { backgroundColor: colors.panel, borderColor: colors.line }]}>
      <View style={styles.figures}>
        {figure('cash')}
        {accounts.some(({ type }) => type === 'credit') && figure('owed')}
      </View>
      {accounts.some(({ type }) => type === 'credit') && <View style={[styles.net, { borderTopColor: colors.line }]}>{figure('net', 'heading')}</View>}
      {outdated && <Late>missing your latest changes</Late>}
    </View>
  )
}

/** How an amount that was planned is going: what's left of it, a bar, and the figures. */
function Progress({ name, note, ...amounts }: Amounts & { name: string; note?: string | false }) {
  const { currency } = useLedger()
  const { progress, rest, isOver } = describeProgress(amounts, currency, false)
  return (
    <View style={styles.progress}>
      <View style={styles.progressHead}>
        <Txt size="strong" style={styles.progressName}>
          {name}
        </Txt>
        {rest !== '' && (
          <Txt tone={isOver ? 'negative' : 'dim'} style={isOver && styles.bad}>
            {rest}
          </Txt>
        )}
      </View>
      {amounts.planned > 0 && <Meter part={amounts.actual / amounts.planned} isOver={isOver} />}
      <Txt size="small" tone="dim">
        {progress}
      </Txt>
      {note && <Late>{note}</Late>}
    </View>
  )
}

/** How the month is going against its plan, and which categories went over it, the furthest first. */
function Month({ name, rows, outdated, onOpen }: { name: string; rows: PlanRow[]; outdated: boolean; onOpen: () => void }) {
  const { spent, toSpend, earned, toEarn } = totals(rows)
  const all = [
    { key: 'expense', kind: 'expense' as const, name: 'expenses', planned: toSpend, actual: spent },
    { key: 'income', kind: 'income' as const, name: 'income', planned: toEarn, actual: earned },
  ].filter(({ planned, actual }) => planned !== 0 || actual !== 0)
  if (all.length === 0) return <Button label={`plan ${name}`} onPress={onOpen} />

  const over = rows
    .filter(({ kind, planned, actual }) => kind === 'expense' && planned > 0 && actual > planned)
    .sort((a, b) => b.actual - b.planned - (a.actual - a.planned))
    .map(({ category, ...amounts }) => ({ ...amounts, key: category.id, name: category.name }))
  return (
    <FirstFew title={`plan for ${name}`}>
      {[...all, ...over].map(({ key, ...item }, i) => (
        <Progress key={key} {...item} note={outdated && i === 0 && 'missing your latest changes'} />
      ))}
    </FirstFew>
  )
}

/** The latest transactions of every account. */
function Recent({ transactions, today }: { transactions: Shown<Transaction>[]; today: string }) {
  const names = useNames()
  const open = useOpenSheet()
  return (
    <FirstFew title="recent">
      {transactions.map((transaction) => {
        const { title, detail } = describe(transaction, undefined, names)
        return (
          <EntryRow
            key={transaction.id}
            title={title}
            detail={[formatDate(transaction.date, today), detail].filter(Boolean).join(' · ')}
            cents={centsOf(transaction, undefined)}
            isMove={transaction.kind === 'transfer'}
            waiting={transaction.waiting}
            onOpen={() => open({ sheet: 'transaction', transaction })}
          />
        )
      })}
    </FirstFew>
  )
}

const styles = StyleSheet.create({
  warning: { borderWidth: 1, borderRadius: 14, padding: 12 },
  totals: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
  figures: { flexDirection: 'row', gap: 16 },
  figure: { flex: 1, gap: 2 },
  net: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  bad: { fontWeight: '600' },
  progress: { minHeight: 60, justifyContent: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  progressHead: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12 },
  progressName: { flexShrink: 1 },
})
