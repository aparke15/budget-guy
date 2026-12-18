import { createContext, use } from 'react'
import type { Theme } from './tokens.ts'

export const ThemeContext = createContext<Theme | null>(null)

export function useTheme(): Theme {
  const theme = use(ThemeContext)
  if (!theme) throw new Error('this has to be inside a <ThemeProvider>.')
  return theme
}
