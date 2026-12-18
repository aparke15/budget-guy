import type { MoneyToken, ThemeToken } from '@kit/palettes'
import { Text, type TextProps, type TextStyle } from 'react-native'
import { useTheme } from './use-theme.ts'

const SIZES = {
  /** A screen's name. */
  title: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  /** The figure a screen is about. */
  figure: { fontSize: 34, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  heading: { fontSize: 20, lineHeight: 26, fontWeight: '700' },
  body: { fontSize: 17, lineHeight: 22 },
  strong: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 19 },
  /** Over a group of rows. */
  label: { fontSize: 14, lineHeight: 19, fontWeight: '600' },
} satisfies Record<string, TextStyle>

export type Tone = Extract<ThemeToken, 'ink' | 'dim' | 'faint' | 'bad' | 'accent' | 'on-ink' | 'on-accent'> | MoneyToken

/**
 * Text in a theme color. Sizes follow the phone's text size setting. `amount` lines figures up under
 * each other.
 */
export function Txt({
  size = 'body',
  tone = 'ink',
  amount = false,
  style,
  ...rest
}: TextProps & { size?: keyof typeof SIZES; tone?: Tone; amount?: boolean }) {
  const { colors } = useTheme()
  return <Text {...rest} style={[SIZES[size], { color: colors[tone] }, amount && { fontVariant: ['tabular-nums'] }, style]} />
}
