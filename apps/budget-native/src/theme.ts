import schemes from '@kit/theme/schemes.json'
import themes from '@kit/theme/themes.json'
import { useColorScheme } from 'react-native'

/*
 * The web app's palettes, read from the same JSON. This test app follows the phone's light or dark
 * mode with one theme of each; picking a theme comes later.
 */

const DARK = 'midnight'
const LIGHT = 'paper'

export type Colors = Record<string, string>

function colorsOf(id: string, scheme: 'dark' | 'light'): Colors {
  const theme = themes.find((each) => each.id === id)
  if (!theme) throw new Error(`no theme called ${id}`)
  return { ...theme.tokens, ...schemes[scheme] }
}

const dark = colorsOf(DARK, 'dark')
const light = colorsOf(LIGHT, 'light')

export function useColors(): Colors & { scheme: 'dark' | 'light' } {
  const scheme = useColorScheme() === 'light' ? 'light' : 'dark'
  return { ...(scheme === 'dark' ? dark : light), scheme }
}
