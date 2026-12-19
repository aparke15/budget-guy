import { useTheme } from '@kit/ui-native'
import { Stack } from 'expo-router'

// An account opened from another tab, or by a link, still has the list to go back to.
export const unstable_settings = { anchor: 'index' }

/** The list of accounts, and one account over it, with iOS' own bar and swipe to go back. */
export default function AccountsStack() {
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
      <Stack.Screen name="index" options={{ headerShown: false, title: 'accounts' }} />
      <Stack.Screen name="[accountId]" options={{ title: '' }} />
      <Stack.Screen name="recurring/[accountId]" options={{ title: 'recurring transactions' }} />
    </Stack>
  )
}
