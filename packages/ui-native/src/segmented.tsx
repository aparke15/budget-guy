import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from './use-theme.ts'

/** A short row of choices, one at a time. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  const { colors } = useTheme()
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.group, { borderColor: colors.line, backgroundColor: colors.base }]}>
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.value)}
            style={[styles.option, selected && { backgroundColor: colors.ink }]}
          >
            <Text style={[styles.label, { color: selected ? colors['on-ink'] : colors.dim }]}>{option.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, padding: 4 },
  option: { flex: 1, minHeight: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  label: { fontSize: 15, fontWeight: '600', textAlign: 'center' },
})
