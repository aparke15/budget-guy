import { useState } from 'react'
import { Amount } from '../amount.tsx'
import { useLedger, useNames } from '@kit/budget-core/data/hooks'
import type { Shown } from '@kit/budget-core/data/overlay'
import type { RecurringRule } from '@kit/budget-core/data/rows'
import { todayIn } from '@kit/budget-core/dates'
import { Late } from '../freshness.tsx'
import { List } from '../list.tsx'
import { RuleSheet } from './rule-sheet.tsx'
import { describeSchedule, seenFrom } from '@kit/budget-core/rules/describe'

/** Some of the recurring rules, as `accountId` sees them. A tap opens one to edit. */
export function RuleList({ rules, accountId }: { rules: Shown<RecurringRule>[]; accountId: string }) {
  const names = useNames()
  const today = todayIn(useLedger().time_zone)
  // As it was when it was opened, so a change that arrives meanwhile isn't overwritten unseen.
  const [editing, setEditing] = useState<RecurringRule | null>(null)

  const row = (rule: Shown<RecurringRule>) => {
    const { about, cents } = seenFrom(rule, accountId, names)
    return (
      <li key={rule.id}>
        <button type="button" onClick={() => setEditing(rule)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold break-words">{rule.name}</span>
            <span className="block text-sm text-dim">{describeSchedule(rule, today)}</span>
            <span className="block truncate text-sm text-dim">{[about, rule.posting === 'auto' && 'added by itself'].filter(Boolean).join(' · ')}</span>
            {rule.waiting && <Late>not sent yet</Late>}
          </span>
          <Amount change cents={cents} className="font-semibold" />
        </button>
      </li>
    )
  }
  const list = (some: Shown<RecurringRule>[]) => (
    <List>{some.map(row)}</List>
  )
  const isOver = (rule: RecurringRule) => rule.end_date !== null && rule.end_date < today
  const going = rules.filter((rule) => !isOver(rule))
  const over = rules.filter(isOver)
  return (
    <>
      {going.length > 0 && list(going)}
      {over.length > 0 && (
        <details>
          <summary className="flex min-h-12 items-center font-semibold text-dim">ended ({over.length})</summary>
          {list(over)}
        </details>
      )}
      {editing && <RuleSheet key={editing.id} rule={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
