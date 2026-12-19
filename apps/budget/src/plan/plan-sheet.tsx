import { Button, Field, Sheet } from '@kit/ui'
import { useState, type FormEvent } from 'react'
import { Amount } from '../amount.tsx'
import { byGroup } from '@kit/budget-core/categories/groups'
import { useCommands, useLedger } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { PlannedAmount } from '@kit/budget-core/data/rows'
import { formatMonth, todayIn } from '@kit/budget-core/dates'
import { FormEnd } from '../form-end.tsx'
import { formatCents, parseCents, typedCents } from '@kit/budget-core/money'
import { issueAt, useSubmit } from '../submit.ts'
import { totals, type PlanRow } from '@kit/budget-core/plan/month'

/** An amount as it was typed. Nothing typed is nothing planned. */
const centsFrom = (typed: string): number | null => (typed.trim() ? parseCents(typed) : 0)

/** Every planned amount of a month, in one form. `focusOn` is the category to start on. */
export function PlanSheet({
  month,
  rows,
  plan,
  previous,
  focusOn,
  onClose,
}: {
  month: string
  rows: PlanRow[]
  plan: ReadonlyMap<string, PlannedAmount>
  previous: { month: string; rows: PlanRow[] }
  focusOn?: string
  onClose: () => void
}) {
  const { currency, time_zone } = useLedger()
  const { setPlan } = useCommands()
  const { submit, busy, issues } = useSubmit(onClose)
  const today = todayIn(time_zone)
  const lastMonth = formatMonth(previous.month, today)
  const planBefore = new Map(previous.rows.map((row) => [row.category.id, row]))

  // As they were when this was opened. A save says what it replaces, so it can't undo someone else's unseen.
  const [start] = useState(plan)
  const [typed, setTyped] = useState<Record<string, string>>(() =>
    Object.fromEntries(rows.map(({ category, planned }) => [category.id, planned ? typedCents(planned) : ''])),
  )
  const amountOf = (id: string) => typed[id] ?? ''
  const fromLastMonth = rows.flatMap(({ category: { id } }) => {
    const planned = planBefore.get(id)?.planned
    return planned && !start.get(id)?.planned_cents ? [[id, typedCents(planned)] as const] : []
  })
  /** What happened last month, to plan by: "november: $385.00 of $400.00". */
  const hintFor = (id: string) => {
    const before = planBefore.get(id)
    if (!before || (!before.planned && !before.actual)) return undefined
    const planned = before.planned > 0 && ` of ${formatCents(before.planned, currency)}`
    return `${lastMonth}: ${formatCents(before.actual, currency)}${planned || ''}`
  }

  const amounts = rows.map(({ category: { id } }) => ({ id, cents: centsFrom(amountOf(id)), before: start.get(id) }))
  const changed = amounts.filter(({ cents, before }) => cents !== (before?.planned_cents ?? 0))
  const { left } = totals(rows.map((row, i) => ({ ...row, planned: amounts[i]?.cents ?? 0 })))

  async function save(): Promise<Outcome> {
    const unclear = changed.filter(({ cents }) => cents === null)
    if (unclear.length > 0) {
      return { status: 'refused', issues: unclear.map(({ id }) => ({ code: 'invalid-input', message: "that isn't an amount.", path: [id] })) }
    }
    const outcome = await setPlan(
      month,
      changed.map(({ id, cents, before }) => ({ category_id: id, planned_cents: cents ?? 0, before })),
    )
    if (outcome.status !== 'refused') return outcome
    // An issue says which of the amounts sent it's about. Here each one has its category's field.
    return {
      ...outcome,
      issues: outcome.issues.map((issue) => {
        const [list, n] = issue.path ?? []
        const id = list === 'amounts' ? changed[Number(n)]?.id : undefined
        return id ? { ...issue, path: [id] } : issue
      }),
    }
  }

  return (
    <Sheet title={`plan for ${formatMonth(month, today)}`} onClose={onClose}>
      <form
        className="flex flex-col gap-6"
        noValidate
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          if (changed.length === 0) onClose()
          else void submit(save)
        }}
      >
        {fromLastMonth.length > 0 && (
          <Button onClick={() => setTyped({ ...typed, ...Object.fromEntries(fromLastMonth.filter(([id]) => !amountOf(id).trim())) })}>
            fill in {lastMonth}&apos;s amounts
          </Button>
        )}
        {(['expense', 'income'] as const).map((kind) => {
          const some = rows.filter(({ category }) => category.kind === kind)
          if (some.length === 0) return null
          return (
            <section key={kind} className="flex flex-col gap-4">
              <h3 className="text-lg font-bold">{kind === 'expense' ? 'to spend' : 'to earn'}</h3>
              {byGroup(some, ({ category }) => category.group_name).map(([group, items]) => (
                <div key={group ?? ''} className="flex flex-col gap-3">
                  {group && <h4 className="-mb-1 text-sm font-semibold text-dim">{group}</h4>}
                  {items.map(({ category: { id, name } }) => (
                    <Field key={id} inline label={name} hint={hintFor(id)} error={issueAt(issues, id)}>
                      {(control) => (
                        <input
                          {...control}
                          // The margin keeps the one in focus clear of the save button.
                          className={`${control.className} scroll-mt-4 scroll-mb-40 text-right tabular-nums`}
                          data-autofocus={id === focusOn || undefined}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0.00"
                          value={amountOf(id)}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setTyped({ ...typed, [id]: e.target.value })}
                        />
                      )}
                    </Field>
                  ))}
                </div>
              ))}
            </section>
          )
        })}
        <div className="sticky bottom-0 -mx-4 -mb-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col gap-3 border-t border-line bg-panel px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <p className="flex items-baseline justify-between gap-3">
            <span className="text-dim">left to plan</span>
            <Amount cents={left} className="text-lg font-semibold" />
          </p>
          <FormEnd busy={busy} issues={issues} fields={rows.map(({ category }) => category.id)} />
        </div>
      </form>
    </Sheet>
  )
}
