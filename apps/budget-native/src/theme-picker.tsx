import { BUILT_IN_THEMES, builtInTheme, customTokens, systemTheme, type Scheme, type Tokens } from '@kit/palettes'
import { Group, Segmented, Txt, useTheme } from '@kit/ui-native'
import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { setThemeChoice, useThemeChoice } from './theme-choice.ts'

type SwatchColors = Pick<Tokens, 'base' | 'panel' | 'ink' | 'accent'>

/** A theme in miniature: the page, a card on it with text, and a bar of the accent. */
function Swatch({ base, panel, ink, accent }: SwatchColors) {
  const { colors } = useTheme()
  return (
    <View style={[styles.swatch, { backgroundColor: base, borderColor: colors.line }]}>
      <View style={[styles.card, { backgroundColor: panel }]}>
        <Text style={[styles.letters, { color: ink }]}>Aa</Text>
      </View>
      <View style={[styles.bar, { backgroundColor: accent }]} />
    </View>
  )
}

/** "system": half the dark default, half the light one. */
function SystemSwatch() {
  const { colors } = useTheme()
  return (
    <View style={[styles.swatch, styles.halves, { borderColor: colors.line }]}>
      {[systemTheme('dark'), systemTheme('light')].map(({ id, tokens }) => (
        <View key={id} style={[styles.half, { backgroundColor: tokens.base }]}>
          <Text style={[styles.letters, { color: tokens.ink }]}>A</Text>
        </View>
      ))}
    </View>
  )
}

/**
 * The app's colors: follow the phone, or one of the built-in themes, dark or light at a time. A pick
 * applies at once. Three colors of your own can be made in the web app; this phone doesn't know them.
 */
export function ThemePicker() {
  const { colors, scheme: current } = useTheme()
  const choice = useThemeChoice()
  // It opens on the kind in use.
  const [scheme, setScheme] = useState<Scheme>(current)
  const count = (kind: Scheme) => BUILT_IN_THEMES.filter((theme) => theme.scheme === kind).length

  const row = (name: string, label: string, note: string, swatch: ReactNode) => {
    const selected = choice.name === name
    return (
      <Pressable
        key={name}
        accessibilityRole="radio"
        accessibilityState={{ selected }}
        accessibilityLabel={`${label}, ${note}`}
        onPress={() => setThemeChoice({ ...choice, name })}
        style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.pressed }]}
      >
        {swatch}
        <View style={styles.fill}>
          <Txt size={selected ? 'strong' : 'body'}>{label}</Txt>
          <Txt size="small" tone="dim">
            {note}
          </Txt>
        </View>
        {selected && <Txt tone="accent">✓</Txt>}
      </Pressable>
    )
  }
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="theme" style={styles.picker}>
      <Segmented
        label="dark or light themes"
        value={scheme}
        onChange={setScheme}
        options={[
          { value: 'dark', label: `dark (${count('dark')})` },
          { value: 'light', label: `light (${count('light')})` },
        ]}
      />
      <Group>
        {row('system', 'system', 'follows this phone', <SystemSwatch />)}
        {choice.name === 'custom' && choice.custom && row('custom', 'custom', 'your own colors', <Swatch {...customTokens(choice.custom)} />)}
        {BUILT_IN_THEMES.filter((theme) => theme.scheme === scheme).map((theme) => row(theme.id, builtInTheme(theme.id)?.label ?? theme.id, theme.scheme, <Swatch {...theme.tokens} />))}
      </Group>
    </View>
  )
}

const styles = StyleSheet.create({
  picker: { gap: 8 },
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 8 },
  fill: { flex: 1 },
  swatch: { width: 48, height: 28, borderWidth: 1, borderRadius: 6, padding: 3, flexDirection: 'row', gap: 3 },
  card: { flex: 1, borderRadius: 3, alignItems: 'center', justifyContent: 'center' },
  bar: { width: 6, borderRadius: 3 },
  letters: { fontSize: 11, lineHeight: 13, fontWeight: '700' },
  halves: { padding: 0, gap: 0, overflow: 'hidden' },
  half: { flex: 1, alignItems: 'center', justifyContent: 'center' },
})
