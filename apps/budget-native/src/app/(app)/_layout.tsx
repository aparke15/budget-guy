import { BudgetProvider, type Stopped } from '@kit/budget-core/data/provider'
import { useOfflineCopies } from '@kit/budget-core/data/hooks'
import { supabaseServer } from '@kit/budget-core/data/server'
import { Notice, Toaster, useTheme } from '@kit/ui-native'
import { Stack } from 'expo-router'
import { useMemo, useSyncExternalStore } from 'react'
import { nativePlatform } from '../../platform.ts'
import { auth, supabase } from '../../supabase.ts'

// A sheet opened by a link still has the tabs under it to go back to.
export const unstable_settings = { anchor: '(tabs)' }

/**
 * Everything behind the sign-in screen, with the budget of whoever is signed in. The root only shows
 * it to someone signed in, and takes it down when they leave.
 */
export default function SignedIn() {
  const state = useSyncExternalStore(auth!.subscribe, auth!.getState)
  const userId = state.status === 'signedIn' ? state.session.userId : undefined
  const server = useMemo(() => (userId ? supabaseServer(supabase!, userId) : undefined), [userId])
  if (!userId || !server) return null
  return (
    // A key each, so one person's screens never outlive them.
    <BudgetProvider key={userId} userId={userId} server={server} platform={nativePlatform} stopped={stopped}>
      <Screens />
    </BudgetProvider>
  )
}

function Screens() {
  const { colors } = useTheme()
  useOfflineCopies()
  return (
    <>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.base } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="add" options={{ presentation: 'modal' }} />
        <Stack.Screen name="sheet" options={{ presentation: 'modal' }} />
      </Stack>
      {/* Over the add button, which is over the tab bar. */}
      <Toaster above={136} />
    </>
  )
}

function stopped(why: Stopped) {
  if (why.why === 'failed') {
    return <Notice title="your budget couldn't be opened">this phone isn't letting the app keep anything. it may be out of space.</Notice>
  }
  // Signing out is what clears a phone, and that takes this screen down too.
  if (why.why === 'cleared') return null
  const offline = why.why === 'offline'
  return (
    <Notice title={offline ? "you're offline" : "your budget can't be reached"} action={{ label: 'try again', run: why.retry }}>
      {offline ? '' : "the server isn't answering the way it should. "}the first time on a phone, the app needs a connection to get your budget. after
      that it opens without one.
    </Notice>
  )
}
