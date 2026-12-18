import { createSupabase, sessionKey } from '@kit/auth-core'
import { AppState } from 'react-native'

/*
 * The same two clients the web app makes, from the same code, set up for a phone: the session is
 * kept in SQLite through expo-sqlite's localStorage, there's no address to read a sign-in from, and
 * tokens are refreshed only while the app is in front.
 */

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim()
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim()

export const supabase =
  url && anonKey
    ? createSupabase(url, anonKey, {
        storage: globalThis.localStorage,
        storageKey: sessionKey(url),
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      })
    : null

if (supabase) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh()
    else void supabase.auth.stopAutoRefresh()
  })
}
