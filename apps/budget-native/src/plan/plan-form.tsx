import { byGroup } from '@kit/budget-core/categories/groups'
import { useActuals, useCommands, useLedger, usePlan } from '@kit/budget-core/data/hooks'
import type { Outcome } from '@kit/budget-core/data/outbox'
import type { PlannedAmount } from '@kit/budget-core/data/rows'
import { addMonths, formatMonth, todayIn } from '@kit/budget-core/dates'
import { formatCents, parseCents, typedCents } from '@kit/budget-core/money'
import { totals, type PlanRow } from '@kit/budget-core/plan/month'
import { Button, Input, Sheet, Txt } from '@kit/ui-native'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { Amount } from '../amount.tsx'
import { FormEnd } from '../form-end.tsx'
import { issueAt, useSubmit } from '../submit.ts'

/** An amount as it was typed. Nothing typed is nothing planned. */
const centsFrom = (typed: string): number | null => (typed.trim() ? parseCents(typed) : 0)

/** What the plan's sheet is given: a month's rows and plan as they were when it was opened. */
export interface PlanFormProps {
  month: string
  rows: PlanRow[]
  plan: ReadonlyMap<string, PlannedAmount>
  /** The category to start on. */
  focusOn?: string | undefined
}

/**
 * Every planned amount of a month, in one form, as a whole sheet: what's left to plan stays in view
 * at the top, with a save button, because the keyboard covers the bottom.
 */
export function PlanSheet({ month, rows, plan, focusOn, onDone }: PlanFormProps & { onDone: () => void }) {
  const { currency, time_zone } = useLedger()
  const { setPlan } = useCommands()
  const { submit, busy, issues } = useSubmit(onDone)
  const today = todayIn(time_zone)
  // Last month, to plan by. Read here and not handed over: either can arrive after this opens.
  const previous = addMonths(month, -1)
  const lastMonth = formatMonth(previous, today)
  const planBefore = usePlan(previous).data
  const actualsBefore = useActuals(previous).data?.cents

  // As they were when this was opened. A save says what it replaces, so it can't undo someone else's unseen.
  const [start] = useState(plan)
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(rows.map(({ category, planned }) => [category.id, planned ? typedCents(planned) : ''])))
  const amountOf = (id: string) => typed[id] ?? ''
  const fromLastMonth = rows.flatMap(({ category: { id } }) => {
    const planned = planBefore?.get(id)?.planned_cents
    return planned && !start.get(id)?.planned_cents ? [[id, typedCents(planned)] as const] : []
  })
  /** What happened last month, to plan by: "november: $385.00 of $400.00". */
  const hintFor = (id: string) => {
    // Without both, it would say that nothing was spent, or that nothing was planned.
    if (!planBefore || !actualsBefore) return undefined
    const [planned, actual] = [planBefore.get(id)?.planned_cents ?? 0, actualsBefore.get(id) ?? 0]
    if (!planned && !actual) return undefined
    return `${lastMonth}: ${formatCents(actual, currency)}${planned > 0 ? ` of ${formatCents(planned, currency)}` : ''}`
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
  const saveOrClose = () => (changed.length === 0 ? onDone() : void submit(save))

  return (
    <Sheet
      title={`plan for ${formatMonth(month, today)}`}
      onClose={onDone}
      action={{ label: 'save', busy, run: saveOrClose }}
      pinned={
        <View style={styles.left} accessible>
          <Txt tone="dim" style={styles.fill}>
            left to plan
          </Txt>
          <Amount cents={left} size="heading" />
        </View>
      }
    >
      {fromLastMonth.length > 0 && (
        <Button label={`fill in ${lastMonth}'s amounts`} onPress={() => setTyped({ ...typed, ...Object.fromEntries(fromLastMonth.filter(([id]) => !amountOf(id).trim())) })} />
      )}
      {(['expense', 'income'] as const).map((kind) => {
        const some = rows.filter(({ category }) => category.kind === kind)
        if (some.length === 0) return null
        return (
          <View key={kind} style={styles.kind}>
            <Txt size="heading" accessibilityRole="header">
              {kind === 'expense' ? 'to spend' : 'to earn'}
            </Txt>
            {byGroup(some, ({ category }) => category.group_name).map(([group, items]) => (
              <View key={group ?? ''} style={styles.group}>
                {group !== null && (
                  <Txt size="label" tone="dim" accessibilityRole="header">
                    {group}
                  </Txt>
                )}
                {items.map(({ category: { id, name } }) => {
                  const issue = issueAt(issues, id)
                  const note = issue ?? hintFor(id)
                  return (
                    <View key={id} style={styles.row}>
                      <View style={styles.fill}>
                        <Txt size="strong">{name}</Txt>
                        {note !== undefined && (
                          <Txt size="small" tone={issue ? 'bad' : 'dim'} accessibilityRole={issue ? 'alert' : undefined}>
                            {note}
                          </Txt>
                        )}
                      </View>
                      <Input
                        accessibilityLabel={name}
                        invalid={issue !== undefined}
                        autoFocus={id === focusOn}
                        selectTextOnFocus
                        keyboardType="decimal-pad"
                        placeholder="0.00"
                        value={amountOf(id)}
                        onChangeText={(amount) => setTyped({ ...typed, [id]: amount })}
                        style={styles.amount}
                      />
                    </View>
                  )
                })}
              </View>
            ))}
          </View>
        )
      })}
      <FormEnd busy={busy} issues={issues} fields={rows.map(({ category }) => category.id)} onSave={saveOrClose} />
    </Sheet>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  left: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  kind: { gap: 14 },
  group: { gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  amount: { width: 130, textAlign: 'right', fontVariant: ['tabular-nums'] },
})
