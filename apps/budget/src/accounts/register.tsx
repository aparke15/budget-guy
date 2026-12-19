import { Button, cx } from '@kit/ui'
import { useState } from 'react'
import { Amount } from '../amount.tsx'
import { useLedger, useNames, type Read } from '@kit/budget-core/data/hooks'
import type { ShownRegisterRow } from '@kit/budget-core/data/overlay'
import type { Transaction } from '@kit/budget-core/data/rows'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { Late } from '../freshness.tsx'
import { Group } from '../list.tsx'
import { formatCents } from '@kit/budget-core/money'
import { Empty } from '../screens/screen.tsx'
import { TransactionSheet } from '../transactions/transaction-sheet.tsx'
import { describe } from '@kit/budget-core/accounts/describe'

/**
 * An account's transactions up to today, newest first, under their dates. A tap opens one to edit.
 * `outdated` says that the balance after each one is from before this device's latest changes, so it
 * isn't shown. Later ones are in `ComingUp`.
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
  const names = useNames()
  const today = todayIn(useLedger().time_zone)
  // As it was when it was opened, so a change that arrives meanwhile isn't overwritten unseen.
  const [editing, setEditing] = useState<Transaction | null>(null)
  if (!register.data) return null
  if (register.data.length === 0) return <Empty>nothing here yet.</Empty>

  const days = new Map<string, ShownRegisterRow[]>()
  for (const row of register.data) {
    const { date } = row.transaction
    if (date <= today) days.set(date, [...(days.get(date) ?? []), row])
  }
  return (
    <div className="flex flex-col gap-4">
      {[...days].map(([date, rows]) => (
        <Group key={date} title={formatDate(date, today)}>
          {rows.map((row) => (
            <RegisterRow key={row.transaction.id} row={row} outdated={outdated} onOpen={() => setEditing(row.transaction)} {...describe(row.transaction, accountId, names)} />
          ))}
        </Group>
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
