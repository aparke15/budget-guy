import { useState } from 'react'
import { Link } from 'react-router'
import { AccountRow } from '../accounts/account-row.tsx'
import { ComingUp } from '../accounts/coming-up.tsx'
import { centsOf, describe } from '@kit/budget-core/accounts/describe'
import { addUp, outlook } from '@kit/budget-core/accounts/figures'
import { Amount } from '../amount.tsx'
import { BackupWarning } from '../backup.tsx'
import {
  useAccounts,
  useActuals,
  useBalances,
  useCategories,
  useLatest,
  useLedger,
  useNames,
  usePending,
  usePlan,
  useProjections,
} from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Account, Balance, Projection, Transaction } from '@kit/budget-core/data/rows'
import { formatDate, formatMonth, monthOf, todayIn } from '@kit/budget-core/dates'
import { Freshness, Late } from '../freshness.tsx'
import { EntryRow, FirstFew, Group } from '../list.tsx'
import { formatCents } from '@kit/budget-core/money'
import { planRows, totals, type PlanRow } from '@kit/budget-core/plan/month'
import { Progress } from '../plan/progress.tsx'
import { TransactionSheet } from '../transactions/transaction-sheet.tsx'
import { Empty, RowLink, Screen } from './screen.tsx'

/** How many of the latest transactions there are to look through. The rest are in their accounts. */
const RECENT = 10

/**
 * Everything at once: what there is, what needs doing, and how the month is going.
 *
 * It's put together from the same reads as the screens behind it, not from `budget.dashboard()`.
 * So it can't say something else than they do, it shows this device's changes right away, and its
 * rows open to edit. dashboard.test.tsx holds it to what that function says.
 */
export function Dashboard() {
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
    <Screen title="dashboard">
      <Freshness reads={[accounts, balances, projections, pending, latest, categories, plan, actuals]} />
      <BackupWarning />
      {accounts.data && inUse.length === 0 && (
        <>
          <Empty>start with the accounts you use day to day, and what&apos;s in them now.</Empty>
          <RowLink to="/accounts">accounts</RowLink>
        </>
      )}
      {inUse.length > 0 && balances.data && <Totals accounts={inUse} balances={balances.data} projections={projections.data} />}
      <ComingUp pending={expected.filter(({ occurrence_date }) => occurrence_date < today)} later={[]} />
      {inUse.length > 0 && (
        <Group title="accounts">
          {inUse.map((account) => {
            const projection = projections.data?.get(account.id)
            const more = projection && outlook(account, projection, currency, today)
            return (
              <AccountRow key={account.id} account={account} balance={balances.data?.get(account.id)}>
                {more && <span className={more.isBad ? 'font-semibold text-negative' : undefined}>{more.text}</span>}
              </AccountRow>
            )
          })}
        </Group>
      )}
      <ComingUp
        pending={expected.filter(({ occurrence_date }) => occurrence_date >= today)}
        later={latest.data?.filter(({ date }) => date > today) ?? []}
      />
      {inUse.length > 0 && rows && <Month name={formatMonth(month, today)} rows={rows} outdated={actuals.data?.outdated ?? false} />}
      <Recent transactions={latest.data?.filter(({ date }) => date <= today).slice(0, RECENT) ?? []} today={today} />
    </Screen>
  )
}

type Dated<T> = ReadonlyMap<string, T & { outdated: boolean }>

/** Cash, owed and net, now and in 30 days. Without a card, cash is all there is. */
function Totals({ accounts, balances, projections }: { accounts: Account[]; balances: Dated<Balance>; projections: Dated<Projection> | undefined }) {
  const { currency } = useLedger()
  const now = addUp(accounts, (id) => balances.get(id)?.current_cents)
  const later = projections && addUp(accounts, (id) => projections.get(id)?.projected_cents)
  // With nothing coming up, it would only say the same again.
  const isMoving = later && (later.cash !== now.cash || later.owed !== now.owed)
  const outdated = accounts.some(({ id }) => (balances.get(id)?.outdated ?? true) || (isMoving && projections.get(id)?.outdated))

  const figure = (name: 'cash' | 'owed' | 'net', size = 'text-2xl font-bold') => (
    <div className="flex-1">
      <dt className="text-sm text-dim">{name}</dt>
      <dd>
        {/* Owed says which way it goes by its name. */}
        {name === 'owed' ? <span className={`whitespace-nowrap tabular-nums ${size}`}>{formatCents(now.owed, currency)}</span> : <Amount cents={now[name]} className={size} />}
        {isMoving && <span className="block text-sm text-dim tabular-nums">{formatCents(later[name], currency)} in 30 days</span>}
      </dd>
    </div>
  )
  return (
    <div className="rounded-2xl border border-line bg-panel p-4">
      <dl className="flex flex-wrap gap-x-4 gap-y-2">
        {figure('cash')}
        {accounts.some(({ type }) => type === 'credit') && (
          <>
            {figure('owed')}
            <div className="basis-full border-t border-line" />
            {figure('net', 'text-lg font-semibold')}
          </>
        )}
      </dl>
      {outdated && <Late>missing your latest changes</Late>}
    </div>
  )
}

/** How the month is going against its plan, and which categories went over it, the furthest first. */
function Month({ name, rows, outdated }: { name: string; rows: PlanRow[]; outdated: boolean }) {
  const { spent, toSpend, earned, toEarn } = totals(rows)
  const all = [
    { key: 'expense', kind: 'expense' as const, name: 'expenses', planned: toSpend, actual: spent },
    { key: 'income', kind: 'income' as const, name: 'income', planned: toEarn, actual: earned },
  ].filter(({ planned, actual }) => planned !== 0 || actual !== 0)
  if (all.length === 0) return <RowLink to="/plan">plan {name}</RowLink>

  const over = rows
    .filter(({ kind, planned, actual }) => kind === 'expense' && planned > 0 && actual > planned)
    .sort((a, b) => b.actual - b.planned - (a.actual - a.planned))
    .map(({ category, ...amounts }) => ({ ...amounts, key: category.id, name: category.name }))
  return (
    <FirstFew title={`plan for ${name}`}>
      {[...all, ...over].map(({ key, ...item }, i) => (
        <li key={key}>
          <Link to="/plan" className="block active:bg-pressed">
            <Progress {...item}>{outdated && i === 0 && <Late>missing your latest changes</Late>}</Progress>
          </Link>
        </li>
      ))}
    </FirstFew>
  )
}

/** The latest transactions of every account. */
function Recent({ transactions, today }: { transactions: Shown<Transaction>[]; today: string }) {
  const names = useNames()
  // As it was when it was opened, so a change that arrives meanwhile isn't overwritten unseen.
  const [editing, setEditing] = useState<Transaction | null>(null)
  return (
    <>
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
              onOpen={() => setEditing(transaction)}
            />
          )
        })}
      </FirstFew>
      {editing && <TransactionSheet key={editing.id} transaction={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
