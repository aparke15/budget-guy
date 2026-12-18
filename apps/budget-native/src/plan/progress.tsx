import { useLedger } from '@kit/budget-core/data/hooks'
import { describe, type Amounts } from '@kit/budget-core/plan/month'
import { Late, Meter, Txt, useTheme } from '@kit/ui-native'
import { Pressable, StyleSheet, View } from 'react-native'

/**
 * How an amount that was planned is going: what's left of it, a bar, and the figures. A row of a
 * group. With `onPress` it's a button. `note` only shows if it stays for a second.
 */
export function Progress({
  name,
  isPast = false,
  note,
  onPress,
  ...amounts
}: Amounts & { name: string; isPast?: boolean; note?: string | false | undefined; onPress?: () => void }) {
  const { colors } = useTheme()
  const { currency } = useLedger()
  const { progress, rest, isOver } = describe(amounts, currency, isPast)
  const inside = (
    <>
      <View style={styles.head}>
        <Txt size="strong" style={styles.name}>
          {name}
        </Txt>
        {rest !== '' && (
          <Txt tone={isOver ? 'negative' : 'dim'} style={isOver && styles.over}>
            {rest}
          </Txt>
        )}
      </View>
      {amounts.planned > 0 && <Meter part={amounts.actual / amounts.planned} isOver={isOver} />}
      <Txt size="small" tone="dim">
        {progress}
      </Txt>
      {note && <Late>{note}</Late>}
    </>
  )
  if (!onPress) return <View style={styles.row}>{inside}</View>
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}>
      {inside}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  row: { minHeight: 60, justifyContent: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 10 },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12 },
  name: { flexShrink: 1 },
  over: { fontWeight: '600' },
})
