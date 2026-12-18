import { useTheme } from '@kit/ui-native'
import { Stack } from 'expo-router'

// A screen opened by a link still has the more tab's own screen to go back to.
export const unstable_settings = { anchor: 'index' }

/** The more tab, and the screens that open from it, with iOS' own bar and swipe to go back. */
export default function MoreStack() {
  const { colors } = useTheme()
  return (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.base },
        headerStyle: { backgroundColor: colors.base },
        headerShadowVisible: false,
        headerTintColor: colors.ink,
      }}
    >
      {/* The title is what the back button on the next screen says. */}
      <Stack.Screen name="index" options={{ headerShown: false, title: 'more' }} />
      <Stack.Screen name="categories" options={{ title: 'categories' }} />
      <Stack.Screen name="recurring" options={{ title: 'recurring transactions' }} />
    </Stack>
  )
}
