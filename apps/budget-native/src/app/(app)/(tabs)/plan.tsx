import { byGroup } from '@kit/budget-core/categories/groups'
import { useActuals, useCategories, useLedger, usePlan } from '@kit/budget-core/data/hooks'
import { addMonths, formatMonth, monthOf, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { planRows, totals, type PlanRow } from '@kit/budget-core/plan/month'
import { Button, Group, Late, Screen, Txt, useTheme } from '@kit/ui-native'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Amount } from '../../../amount.tsx'
import { Freshness } from '../../../freshness.tsx'
import { Progress } from '../../../plan/progress.tsx'
import { useOpenSheet } from '../../../sheets.ts'
import { useRefresh } from '../../../use-refresh.ts'

/** A month's plan next to what happened. It opens on this month, and the arrows go to the ones on either side. */
export default function Plan() {
  const today = todayIn(useLedger().time_zone)
  // Null is this month, whichever month that is by now.
  const [picked, setPicked] = useState<string | null>(null)
  const month = picked ?? monthOf(today)
  return <OneMonth key={month} month={month} today={today} onPick={(other) => setPicked(other === monthOf(today) ? null : other)} />
}

function OneMonth({ month, today, onPick }: { month: string; today: string; onPick: (month: string) => void }) {
  const router = useRouter()
  const categories = useCategories()
  const plan = usePlan(month)
  const actuals = useActuals(month)
  // For the form. Read here, so that it's there when that opens.
  const previous = addMonths(month, -1)
  const planBefore = usePlan(previous).data
  const actualsBefore = useActuals(previous).data
  const open = useOpenSheet()

  const rows = categories.data && plan.data && actuals.data && planRows(categories.data, plan.data, actuals.data.cents)
  const before = planRows(categories.data ?? [], planBefore ?? new Map(), actualsBefore?.cents ?? new Map())
  const isPast = month < monthOf(today)
  const edit = (focusOn?: string) => rows && plan.data && open({ sheet: 'plan', month, rows, plan: plan.data, previous: { month: previous, rows: before }, focusOn })

  return (
    <Screen title="plan" refresh={useRefresh()}>
      <Months month={month} today={today} onPick={onPick} />
      <Freshness reads={[categories, plan, actuals]} />
      {rows && rows.length > 0 && <Summary rows={rows} outdated={actuals.data?.outdated ?? false} />}
      {rows && rows.length > 0 && <Button label="edit plan" onPress={() => edit()} />}
      {rows?.length === 0 && (
        <>
          <Txt tone="dim">add what you spend on and where your money comes from. then you can plan an amount for each.</Txt>
          <Button label="categories" onPress={() => router.push('/more/categories', { withAnchor: true })} />
        </>
      )}
      {(['expense', 'income'] as const).map((kind) => {
        const some = rows?.filter((item) => item.kind === kind) ?? []
        if (some.length === 0) return null
        return (
          <View key={kind} accessibilityLabel={kind === 'expense' ? 'expenses' : 'income'} style={styles.kind}>
            <Txt size="heading" accessibilityRole="header">
              {kind === 'expense' ? 'expenses' : 'income'}
            </Txt>
            {byGroup(some, (item) => item.category.group_name).map(([group, items]) => (
              <Group key={group ?? ''} title={group ?? undefined}>
                {items.map((item: PlanRow) => (
                  <Progress
                    key={item.category.id}
                    {...item}
                    name={item.category.name}
                    isPast={isPast}
                    note={plan.data?.get(item.category.id)?.waiting && 'not sent yet'}
                    onPress={() => edit(item.category.id)}
                  />
                ))}
              </Group>
            ))}
          </View>
        )
      })}
    </Screen>
  )
}

/** Which month it is, with the ones on either side. */
function Months({ month, today, onPick }: { month: string; today: string; onPick: (month: string) => void }) {
  const { colors } = useTheme()
  const isNow = month === monthOf(today)
  const step = (months: number, arrow: string) => {
    const other = addMonths(month, months)
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={formatMonth(other, today)} onPress={() => onPick(other)} style={({ pressed }) => [styles.step, pressed && { backgroundColor: colors.raised }]}>
        <Text style={[styles.arrow, { color: colors.dim }]}>{arrow}</Text>
      </Pressable>
    )
  }
  return (
    <View style={styles.months}>
      {step(-1, '‹')}
      <View style={styles.month}>
        <Txt size="heading" accessibilityRole="header">
          {formatMonth(month, today)}
        </Txt>
        {!isNow && <Button variant="ghost" size="sm" label="back to this month" onPress={() => onPick(monthOf(today))} />}
      </View>
      {step(1, '›')}
    </View>
  )
}

function Summary({ rows, outdated }: { rows: PlanRow[]; outdated: boolean }) {
  const { colors } = useTheme()
  const { currency } = useLedger()
  const { spent, toSpend, earned, toEarn, left } = totals(rows)
  const figure = (name: string, cents: number, planned: number) => (
    <View style={styles.figure} accessible>
      <Txt size="small" tone="dim">
        {name}
      </Txt>
      <Amount cents={cents} size="figure" />
      {planned > 0 && (
        <Txt amount size="small" tone="dim">
          of {formatCents(planned, currency)}
        </Txt>
      )}
    </View>
  )
  return (
    <View style={[styles.card, { backgroundColor: colors.panel, borderColor: colors.line }]}>
      <View style={styles.figures}>
        {figure('spent', spent, toSpend)}
        {figure('earned', earned, toEarn)}
      </View>
      {toSpend > 0 && (
        <View style={[styles.left, { borderTopColor: colors.line }]} accessible>
          <Txt size="small" tone="dim">
            left to plan
          </Txt>
          <Amount cents={left} size="heading" />
        </View>
      )}
      {outdated && <Late>missing your latest changes</Late>}
    </View>
  )
}

const styles = StyleSheet.create({
  kind: { gap: 12 },
  months: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: -8 },
  month: { alignItems: 'center' },
  step: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  arrow: { fontSize: 34, lineHeight: 38 },
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, padding: 14, gap: 12 },
  figures: { flexDirection: 'row', gap: 16 },
  figure: { flex: 1, gap: 2 },
  left: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 2 },
})
