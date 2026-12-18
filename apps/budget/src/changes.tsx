import { Button, Sheet, showToast } from '@kit/ui'
import { useState } from 'react'
import type { Entry } from '@kit/budget-core/data/device'
import { useChanges, useLedger, useNames, useRules } from '@kit/budget-core/data/hooks'
import { formatDate, formatMonth, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'

const count = (n: number) => (n === 1 ? '1 change' : `${n} changes`)

/**
 * Says when something the person entered is only on this device. Shows nothing while changes are
 * going through, which is nearly always.
 */
export function ChangesStatus() {
  const { waiting, setAside, trouble } = useChanges()
  const [open, setOpen] = useState(false)
  const stuck = trouble ? waiting.length : 0
  return (
    <>
      {setAside.length + stuck > 0 && (
        <div role="status">
          <Button size="sm" className="w-full text-left" onClick={() => setOpen(true)}>
            {setAside.length > 0 ? `${count(setAside.length)} couldn't be saved` : `${count(stuck)} waiting to be sent`}
          </Button>
        </div>
      )}
      {open && <ChangesSheet onClose={() => setOpen(false)} />}
    </>
  )
}

function ChangesSheet({ onClose }: { onClose: () => void }) {
  const { waiting, setAside, trouble, retry, discard } = useChanges()
  return (
    <Sheet title="unsaved changes" onClose={onClose}>
      <div className="flex flex-col gap-6">
        {setAside.map(({ record, entries }) => (
          <section key={record} className="flex flex-col gap-2">
            <h3 className="font-semibold">
              <Description entry={entries.at(-1)!} />
            </h3>
            {entries[0]!.issues?.map((issue, i) => (
              <p key={i} className="text-sm text-bad">
                {issue.message}
              </p>
            ))}
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void retry(record).catch(() => showToast("you're offline. try again later."))}>
                try again
              </Button>
              <Button size="sm" variant="danger" onClick={() => void discard(record)}>
                discard
              </Button>
            </div>
          </section>
        ))}
        {waiting.length > 0 && (
          <section className="flex flex-col gap-2">
            <p className="text-dim">
              {trouble === 'signed-out'
                ? 'these are safe on this device. sign in again to send them.'
                : 'these are safe on this device, and go out as soon as there is a connection.'}
            </p>
            <ul className="flex flex-col gap-1">
              {waiting.map((entry) => (
                <li key={entry.id}>
                  <Description entry={entry} />
                </li>
              ))}
            </ul>
          </section>
        )}
        {waiting.length + setAside.length === 0 && <p className="text-dim">everything is saved.</p>}
      </div>
    </Sheet>
  )
}

/** A change in a few words, such as "coffee shop, -$4.50". */
function Description({ entry: { name, rows } }: { entry: Entry }) {
  const { currency, time_zone } = useLedger()
  const rules = useRules().data
  const names = useNames()
  const { account, category, recurring_rule: rule, txn, txn_line = [] } = rows
  const skip = rows.occurrence_skip ?? rows.deleted_occurrence_skip
  if (skip) {
    const name = rules?.find(({ id }) => id === skip.rule_id)?.name ?? 'a recurring transaction'
    const date = formatDate(skip.occurrence_date, todayIn(time_zone))
    return <>{[name, date, rows.occurrence_skip ? 'skipped' : 'no longer skipped'].join(', ')}</>
  }
  const [planned, another] = rows.plan ?? []
  if (planned) {
    const month = formatMonth(planned.month, todayIn(time_zone))
    if (another) return <>{`the plan for ${month}, ${rows.plan?.length} amounts`}</>
    return <>{[names.categories.get(planned.category_id) ?? 'a category', `planned for ${month}`, formatCents(planned.planned_cents, currency)].join(', ')}</>
  }
  const what =
    account?.name ?? category?.name ?? rule?.name ?? (txn?.payee || { standard: 'transaction', transfer: 'transfer', opening: 'opening balance', adjustment: 'adjustment' }[txn?.kind ?? 'standard'])
  // A transfer's lines cancel out, so its amount is what arrived.
  const lines = txn?.kind === 'transfer' ? txn_line.filter((line) => line.amount_cents > 0) : txn_line
  const cents = rule?.amount_cents ?? (txn && lines.reduce((sum, line) => sum + line.amount_cents, 0))
  const amount = cents !== undefined && formatCents(cents, currency)
  const done = {
    archive_account: 'archived or brought back',
    archive_category: 'archived or brought back',
    delete_transaction: 'deleted',
    restore_transaction: 'restored',
    stop_rule: 'stopped',
    remove_rule: 'removed',
  }[name]
  return <>{[what, amount, done].filter(Boolean).join(', ')}</>
}
