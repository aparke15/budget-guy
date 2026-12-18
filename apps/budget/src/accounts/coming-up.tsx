import { useState } from 'react'
import { occurrenceKey } from '@kit/budget-core/data/commands'
import { useLedger, useNames, useRules } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { Occurrence, RecurringRule, Transaction } from '@kit/budget-core/data/rows'
import { formatDate, todayIn } from '@kit/budget-core/dates'
import { EntryRow, FirstFew } from '../list.tsx'
import { seenFrom } from '@kit/budget-core/rules/describe'
import { OccurrenceSheet } from '../rules/occurrence-sheet.tsx'
import { RuleSheet } from '../rules/rule-sheet.tsx'
import { TransactionSheet } from '../transactions/transaction-sheet.tsx'
import { centsOf, describe } from '@kit/budget-core/accounts/describe'

interface Item {
  key: string
  date: string
  title: string
  about: string
  cents: number
  isMove: boolean
  waiting?: boolean
  open: Open
}
/** The sheet that's open, with its record as it was when it was opened. */
type Open = { occurrence: Occurrence } | { transaction: Transaction } | { rule: RecurringRule }

/**
 * What's still to come, soonest first: what recurring transactions say (`pending`), and the transactions
 * dated after today (`later`). What should have happened by now is listed before it. Both are one
 * account's, or every account's without an `accountId`.
 */
export function ComingUp({ accountId, pending, later }: { accountId?: string; pending: Occurrence[]; later: Shown<Transaction>[] }) {
  const names = useNames()
  const { data: rules } = useRules()
  const today = todayIn(useLedger().time_zone)
  const [open, setOpen] = useState<Open | null>(null)
  const isMove = ({ kind }: Occurrence | Transaction) => accountId === undefined && kind === 'transfer'

  const expected = pending.map((occurrence): Item => {
    const { about, cents } = seenFrom(occurrence, accountId, names)
    return {
      key: occurrenceKey(occurrence),
      date: occurrence.occurrence_date,
      title: occurrence.name,
      about: [about, occurrence.posting === 'auto' && 'added by itself'].filter(Boolean).join(' · '),
      cents,
      isMove: isMove(occurrence),
      open: { occurrence },
    }
  })
  const entered = later.map((transaction): Item => {
    const { title, detail } = describe(transaction, accountId, names)
    const { id, date, waiting } = transaction
    return { key: id, date, title, about: detail, cents: centsOf(transaction, accountId), isMove: isMove(transaction), waiting, open: { transaction } }
  })
  const overdue = expected.filter(({ date }) => date < today)
  const next = [...expected.filter(({ date }) => date >= today), ...entered].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1))

  const row = ({ key, date, about, open, ...item }: Item) => (
    <EntryRow key={key} {...item} detail={[formatDate(date, today), about].filter(Boolean).join(' · ')} onOpen={() => setOpen(open)} />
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
