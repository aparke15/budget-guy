import { useColorScheme } from 'react-native'
import { colorsFor } from './colors.ts'

export type { Colors } from './colors.ts'

export const useColors = () => colorsFor(useColorScheme())
