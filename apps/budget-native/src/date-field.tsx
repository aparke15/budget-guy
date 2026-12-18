import { Button, useTheme } from '@kit/ui-native'
import DateTimePicker from '@react-native-community/datetimepicker'
import { StyleSheet, View } from 'react-native'
import { dateOf, dayOf } from './day.ts'

/** Picks a day, with iOS' own calendar. `max` is the last day that can be picked. */
export function DateField({ label, value, max, onChange }: { label: string; value: string; max?: string; onChange: (day: string) => void }) {
  const { colors, scheme } = useTheme()
  return (
    <View style={styles.box}>
      <DateTimePicker
        accessibilityLabel={label}
        mode="date"
        display="compact"
        value={dateOf(value)}
        {...(max !== undefined && { maximumDate: dateOf(max) })}
        onChange={(_, date) => date && onChange(dayOf(date))}
        themeVariant={scheme}
        accentColor={colors.accent}
      />
    </View>
  )
}

/**
 * A day that may not be picked at all, which is ''. The calendar always shows some day, so while
 * there is none it isn't shown: a button (`pick`) starts from `start` instead. With `clear`, a day
 * that was picked can be taken away again.
 */
export function OptionalDateField({
  label,
  value,
  start,
  pick,
  clear,
  onChange,
}: {
  label: string
  value: string
  start: string
  pick: string
  clear?: string
  onChange: (day: string) => void
}) {
  if (value === '') return <Button size="sm" label={pick} style={styles.start} onPress={() => onChange(start)} />
  return (
    <View style={styles.row}>
      <DateField label={label} value={value} onChange={onChange} />
      {clear !== undefined && <Button variant="ghost" size="sm" label={clear} onPress={() => onChange('')} />}
    </View>
  )
}

const styles = StyleSheet.create({
  // The picker is as wide as its text, and sits where a field's text would start.
  box: { minHeight: 50, flexDirection: 'row', alignItems: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  start: { alignSelf: 'flex-start' },
})
