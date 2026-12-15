import { Button } from '@kit/ui'
import { useState, type ReactNode } from 'react'
import { Amount } from '../amount.tsx'
import { occurrenceKey } from '../data/commands.ts'
import { useLedger, useNames, useRules } from '../data/hooks.ts'
import type { ShownRegisterRow } from '../data/overlay.ts'
import type { Occurrence, RecurringRule, Transaction } from '../data/rows.ts'
import { formatDate, todayIn } from '../dates.ts'
import { Late } from '../freshness.tsx'
import { seenFrom } from '../rules/describe.ts'
import { OccurrenceSheet } from '../rules/occurrence-sheet.tsx'
import { RuleSheet } from '../rules/rule-sheet.tsx'
import { TransactionSheet } from '../transactions/transaction-sheet.tsx'
import { describe } from './describe.ts'
import { Group } from './group.tsx'

/** How many show before the rest is asked for, so the account's history isn't pushed out of reach. */
const SHOWN = 5

interface Item {
  key: string
  date: string
  title: string
  about: string
  cents: number
  waiting?: boolean
  open: Open
}
/** The sheet that's open, with its record as it was when it was opened. */
type Open = { occurrence: Occurrence } | { transaction: Transaction } | { rule: RecurringRule }

/**
 * What's still to come for one account, soonest first: what its rules say (`pending`), and the
 * transactions dated after today (`later`). What should have happened by now is listed before it.
 */
export function ComingUp({ accountId, pending, later }: { accountId: string; pending: Occurrence[]; later: ShownRegisterRow[] }) {
  const names = useNames()
  const { data: rules } = useRules()
  const today = todayIn(useLedger().time_zone)
  const [open, setOpen] = useState<Open | null>(null)

  const expected = pending.map((occurrence): Item => {
    const { about, cents } = seenFrom(occurrence, accountId, names)
    return {
      key: occurrenceKey(occurrence),
      date: occurrence.occurrence_date,
      title: occurrence.name,
      about: [about, occurrence.posting === 'auto' && 'added by itself'].filter(Boolean).join(' · '),
      cents,
      open: { occurrence },
    }
  })
  const entered = later.map(({ transaction, amount_cents }): Item => {
    const { title, detail } = describe(transaction, accountId, names)
    return { key: transaction.id, date: transaction.date, title, about: detail, cents: amount_cents, waiting: transaction.waiting, open: { transaction } }
  })
  const overdue = expected.filter(({ date }) => date < today)
  const next = [...expected.filter(({ date }) => date >= today), ...entered].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1))

  const row = (item: Item) => (
    <li key={item.key}>
      <button type="button" onClick={() => setOpen(item.open)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold break-words">{item.title}</span>
          <span className="block text-sm text-dim">{[formatDate(item.date, today), item.about].filter(Boolean).join(' · ')}</span>
          {item.waiting && <Late>not sent yet</Late>}
        </span>
        <Amount change cents={item.cents} className="font-semibold" />
      </button>
    </li>
  )
  const close = () => setOpen(null)
  return (
    <>
      <FirstFew title={`overdue (${overdue.length})`}>{overdue.map(row)}</FirstFew>
      <FirstFew title="coming up">{next.map(row)}</FirstFew>
      {open && 'occurrence' in open && (
        <OccurrenceSheet
          occurrence={open.occurrence}
          rule={rules?.find(({ id }) => id === open.occurrence.rule_id)}
          onEditRule={(rule) => setOpen({ rule })}
          onClose={close}
        />
      )}
      {open && 'transaction' in open && <TransactionSheet transaction={open.transaction} onClose={close} />}
      {open && 'rule' in open && <RuleSheet rule={open.rule} onClose={close} />}
    </>
  )
}

function FirstFew({ title, children }: { title: string; children: ReactNode[] }) {
  const [showAll, setShowAll] = useState(false)
  if (children.length === 0) return null
  return (
    <Group title={title}>
      {showAll ? children : children.slice(0, SHOWN)}
      {!showAll && children.length > SHOWN && (
        <li>
          <Button variant="ghost" className="w-full rounded-none" onClick={() => setShowAll(true)}>
            show all {children.length}
          </Button>
        </li>
      )}
    </Group>
  )
}
