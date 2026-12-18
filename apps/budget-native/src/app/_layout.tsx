import { Notice, ThemeProvider, useTheme } from '@kit/ui-native'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useSyncExternalStore } from 'react'
import { View } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { deviceData } from '../platform.ts'
import { auth, useRound } from '../supabase.ts'
import { useThemeChoice } from '../theme-choice.ts'

// Before the first render: someone already signed in on this phone goes straight in.
auth?.start(deviceData)

export default function Root() {
  // A new key takes everything down and puts it back with nothing in memory. See supabase.ts.
  const round = useRound()
  const theme = useThemeChoice()
  return (
    <SafeAreaProvider>
      <ThemeProvider choice={theme}>
        <Gate key={round} />
      </ThemeProvider>
    </SafeAreaProvider>
  )
}

const signedOutState = { status: 'signedOut' } as const

/** Nothing in the app shows or stores anything until someone has signed in. */
function Gate() {
  const { colors, scheme } = useTheme()
  const state = useSyncExternalStore(auth?.subscribe ?? (() => () => undefined), () => auth?.getState() ?? signedOutState)
  const signedIn = state.status === 'signedIn'

  if (!auth) {
    return (
      <Notice title="sign-in isn't set up">
        this build has no Supabase project. set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY, then start it again.
      </Notice>
    )
  }
  return (
    <View style={{ flex: 1, backgroundColor: colors.base }}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {/* Not known yet, or the phone is being cleared: nothing of anyone's shows meanwhile. */}
      {state.status === 'loading' || state.status === 'leaving' ? null : (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.base } }}>
          <Stack.Protected guard={signedIn}>
            <Stack.Screen name="(app)" />
          </Stack.Protected>
          <Stack.Protected guard={!signedIn}>
            <Stack.Screen name="sign-in" />
          </Stack.Protected>
        </Stack>
      )}
    </View>
  )
}
