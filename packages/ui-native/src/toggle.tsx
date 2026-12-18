import { StyleSheet, Switch, View } from 'react-native'
import { Txt } from './text.tsx'
import { useTheme } from './use-theme.ts'

/** Something that's either so or not, with what it is beside it. */
export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  const { colors } = useTheme()
  return (
    <View style={styles.row}>
      <Txt style={styles.label}>{label}</Txt>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.accent, false: colors.line }} />
    </View>
  )
}

const styles = StyleSheet.create({
  row: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12 },
  label: { flex: 1 },
})
