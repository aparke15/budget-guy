import { builtInTokens, systemTheme, type Scheme, type Tokens } from '@kit/palettes'

/*
 * The web app's palettes, from the same data. This test app follows the phone's light or dark mode
 * with the theme "system" means in each; picking a theme comes later.
 */

export type Colors = Tokens

const colors: Record<Scheme, Colors> = { dark: builtInTokens(systemTheme('dark')), light: builtInTokens(systemTheme('light')) }

/** Every color token, for the phone's mode. Anything but light is dark, as on the web. */
export const colorsFor = (mode: string | null | undefined): Colors & { scheme: Scheme } => {
  const scheme: Scheme = mode === 'light' ? 'light' : 'dark'
  return { ...colors[scheme], scheme }
}
