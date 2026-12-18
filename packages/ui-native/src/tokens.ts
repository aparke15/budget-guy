import { builtInTheme, builtInTokens, customTokens, schemeOf, systemTheme, TINT_PERCENT, type Scheme, type ThemeChoice, type Tokens } from '@kit/palettes'

/** Every color a screen can use, and whether they make a light or a dark theme. */
export interface Theme {
  colors: Tokens
  scheme: Scheme
}

/**
 * What a choice means on this phone right now: their own colors, a built-in theme, or the one that
 * goes with the phone's light or dark mode. Anything but light is dark, as on the web.
 */
export function themeFor(choice: ThemeChoice, mode: string | null | undefined): Theme {
  if (choice.name === 'custom' && choice.custom) return { colors: customTokens(choice.custom), scheme: schemeOf(choice.custom) }
  const theme = builtInTheme(choice.name) ?? systemTheme(mode === 'light' ? 'light' : 'dark')
  return { colors: builtInTokens(theme), scheme: theme.scheme }
}

/** A color at part strength, as #rrggbbaa: the background of a chip or a row about money. */
export const tint = (color: string, percent = TINT_PERCENT): string =>
  `${color.slice(0, 7)}${Math.round((percent / 100) * 255)
    .toString(16)
    .padStart(2, '0')}`
