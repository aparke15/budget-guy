import { useMemo, useState } from 'react'
import { namesOf } from '../accounts/describe.ts'
import { Amount } from '../amount.tsx'
import { useAccounts, useCategories, useLedger } from '../data/hooks.ts'
import type { Shown } from '../data/overlay.ts'
import type { RecurringRule } from '../data/rows.ts'
import { todayIn } from '../dates.ts'
import { Late } from '../freshness.tsx'
import { RuleSheet } from './rule-sheet.tsx'
import { describeSchedule } from './schedule.ts'

/** Some of the recurring rules, as `accountId` sees them. A tap opens one to edit. */
export function RuleList({ rules, accountId }: { rules: Shown<RecurringRule>[]; accountId: string }) {
  const { data: accounts } = useAccounts()
  const { data: categories } = useCategories()
  const names = useMemo(() => ({ accounts: namesOf(accounts), categories: namesOf(categories) }), [accounts, categories])
  const today = todayIn(useLedger().time_zone)
  // As it was when it was opened, so a change that arrives meanwhile isn't overwritten unseen.
  const [editing, setEditing] = useState<RecurringRule | null>(null)

  const row = (rule: Shown<RecurringRule>) => {
    const isArriving = rule.to_account_id === accountId
    const about =
      rule.kind === 'transfer'
        ? `transfer ${isArriving ? 'from' : 'to'} ${names.accounts.get(isArriving ? rule.account_id : rule.to_account_id!) ?? 'another account'}`
        : names.categories.get(rule.category_id ?? '')
    return (
      <li key={rule.id}>
        <button type="button" onClick={() => setEditing(rule)} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-2 text-left active:bg-pressed">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold break-words">{rule.name}</span>
            <span className="block text-sm text-dim">{describeSchedule(rule, today)}</span>
            <span className="block truncate text-sm text-dim">{[about, rule.posting === 'auto' && 'added by itself'].filter(Boolean).join(' · ')}</span>
            {rule.waiting && <Late>not sent yet</Late>}
          </span>
          <Amount change cents={rule.kind === 'transfer' && !isArriving ? -rule.amount_cents : rule.amount_cents} className="font-semibold" />
        </button>
      </li>
    )
  }
  const list = (some: Shown<RecurringRule>[]) => (
    <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel">{some.map(row)}</ul>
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
