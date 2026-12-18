import { ActivityIndicator, Pressable, StyleSheet, Text, type PressableProps, type ViewStyle } from 'react-native'
import { useTheme } from './use-theme.ts'

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger'

const SIZES = {
  sm: { minHeight: 44, paddingHorizontal: 12, fontSize: 15 },
  md: { minHeight: 50, paddingHorizontal: 16, fontSize: 17 },
  lg: { minHeight: 64, paddingHorizontal: 20, fontSize: 20 },
}

/** A button. `busy` shows that it's working, and takes no more presses until it's done. */
export function Button({
  label,
  variant = 'secondary',
  size = 'md',
  busy = false,
  disabled = false,
  style,
  ...rest
}: Omit<PressableProps, 'children' | 'style'> & {
  label: string
  variant?: ButtonVariant
  size?: keyof typeof SIZES
  busy?: boolean
  style?: ViewStyle
}) {
  const { colors } = useTheme()
  const look = {
    primary: { background: colors.ink, pressed: colors['ink-pressed'], text: colors['on-ink'], border: colors.ink },
    accent: { background: colors.accent, pressed: colors.accent, text: colors['on-accent'], border: colors.accent },
    secondary: { background: colors.raised, pressed: colors.pressed, text: colors.ink, border: colors.line },
    ghost: { background: 'transparent', pressed: colors.raised, text: colors.ink, border: 'transparent' },
    danger: { background: colors.raised, pressed: colors['bad-pressed'], text: colors.bad, border: colors['bad-line'] },
  }[variant]
  const { fontSize, ...box } = SIZES[size]
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      style={({ pressed }) => [
        styles.button,
        box,
        { backgroundColor: pressed ? look.pressed : look.background, borderColor: look.border, opacity: disabled ? 0.4 : pressed && variant === 'accent' ? 0.85 : 1 },
        style,
      ]}
      {...rest}
    >
      {busy ? <ActivityIndicator color={look.text} /> : <Text style={[styles.label, { color: look.text, fontSize }]}>{label}</Text>}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  button: { borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  label: { fontWeight: '600', textAlign: 'center' },
})
