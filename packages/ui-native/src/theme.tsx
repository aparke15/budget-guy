import { DEFAULT_CHOICE, type ThemeChoice } from '@kit/palettes'
import { useMemo, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import { themeFor } from './tokens.ts'
import { ThemeContext } from './use-theme.ts'

/** Gives everything inside the colors of a theme. Without a choice, it follows the phone. */
export function ThemeProvider({ choice = DEFAULT_CHOICE, children }: { choice?: ThemeChoice; children: ReactNode }) {
  const mode = useColorScheme()
  const theme = useMemo(() => themeFor(choice, mode), [choice, mode])
  return <ThemeContext value={theme}>{children}</ThemeContext>
}
