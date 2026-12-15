import { Button, cx } from '@kit/ui'
import { useId, useMemo, useState, type ReactNode } from 'react'
import { Amount } from '../amount.tsx'
import { useAccounts, useCategories, useLedger, type Read } from '../data/hooks.ts'
import type { ShownRegisterRow } from '../data/overlay.ts'
import type { Transaction } from '../data/rows.ts'
import { formatDate, todayIn } from '../dates.ts'
import { Late } from '../freshness.tsx'
import { formatCents } from '../money.ts'
import { Empty } from '../screens/screen.tsx'
import { TransactionSheet } from '../transactions/transaction-sheet.tsx'
import { describe } from './describe.ts'

const namesOf = (rows: { id: string; name: string }[] = []) => new Map(rows.map((row) => [row.id, row.name]))

/**
 * An account's transactions, newest first, under their dates. A tap opens one to edit. `outdated` says that the balance after
 * each one is from before this device's latest changes, so it isn't shown.
 */
export function Register({
  accountId,
  register,
  outdated,
}: {
  accountId: string
  register: Read<ShownRegisterRow[]> & { more?: () => void; loadingMore: boolean }
  outdated: boolean
}) {
  const { data: accounts } = useAccounts()
  const { data: categories } = useCategories()
  const names = useMemo(() => ({ accounts: namesOf(accounts), categories: namesOf(categories) }), [accounts, categories])
  const today = todayIn(useLedger().time_zone)
  // As it was when it was opened, so a change that arrives meanwhile isn't overwritten unseen.
  const [editing, setEditing] = useState<Transaction | null>(null)
  if (!register.data) return null
  if (register.data.length === 0) return <Empty>nothing here yet.</Empty>

  const days = new Map<string, ShownRegisterRow[]>()
  for (const row of register.data) days.set(row.transaction.date, [...(days.get(row.transaction.date) ?? []), row])
  return (
    <div className="flex flex-col gap-4">
      {[...days].map(([date, rows]) => (
        <Day key={date} title={date > today ? `${formatDate(date, today)}, coming up` : formatDate(date, today)}>
          {rows.map((row) => (
            <RegisterRow key={row.transaction.id} row={row} outdated={outdated} onOpen={() => setEditing(row.transaction)} {...describe(row.transaction, accountId, names)} />
          ))}
        </Day>
      ))}
      {register.more && (
        <Button disabled={register.loadingMore} onClick={register.more}>
          {register.loadingMore ? 'loading…' : 'show older'}
        </Button>
      )}
      {editing && <TransactionSheet key={editing.id} transaction={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function Day({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-1">
      <h2 id={id} className="text-sm font-semibold text-dim">
        {title}
      </h2>
      <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{children}</ul>
    </section>
  )
}

function RegisterRow({
  row,
  outdated,
  title,
  detail,
  onOpen,
}: {
  row: ShownRegisterRow
  outdated: boolean
  title: string
  detail: string
  onOpen: () => void
}) {
  const { currency } = useLedger()
  const { waiting, cleared } = row.transaction
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold break-words">{title}</span>
          {detail && <span className="block truncate text-sm text-dim">{detail}</span>}
          {waiting && <Late>not sent yet</Late>}
        </span>
        <span className="flex flex-col items-end">
          <Amount change cents={row.amount_cents} className="font-semibold" />
          <span className="text-sm text-dim tabular-nums">
            {cleared && 'cleared'}
            {/* Kept in place while it's out of date, so the rows don't jump on every save. */}
            {row.balance_cents !== null && (
              <span className={cx(outdated && 'invisible')}>
                {cleared && ' · '}
                <span className="sr-only">balance </span>
                {formatCents(row.balance_cents, currency)}
              </span>
            )}
          </span>
        </span>
      </button>
    </li>
  )
}
