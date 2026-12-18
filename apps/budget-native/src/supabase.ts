import { createAuth, createSupabase, sessionKey } from '@kit/auth-core'
import { deleteItemAsync, getItem, setItem } from 'expo-secure-store'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { mirroredStore } from './mirrored-store.ts'

/*
 * The app's one connection to its Supabase project, from the same code as the web app's, set up for
 * a phone: the session is a credential, so it's kept in the keychain; there's no address to read a
 * sign-in from; and tokens are refreshed only while the app is in front. A build without the two
 * settings has no connection: it still opens, and says that sign-in isn't set up.
 */

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim()
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim()

// Starting again: everything under the root is taken down and put back, with nothing in memory.
let round = 0
const restarts = new Set<() => void>()
/** Goes up each time the app has to start again. The root uses it as its key. */
export const useRound = (): number =>
  useSyncExternalStore(
    (listener) => {
      restarts.add(listener)
      return () => restarts.delete(listener)
    },
    () => round,
  )

function connect(url: string, anonKey: string) {
  const store = mirroredStore({ get: getItem, set: setItem, remove: deleteItemAsync })
  const key = sessionKey(url)
  const supabase = createSupabase(url, anonKey, {
    storage: store,
    storageKey: key,
    persistSession: true,
    // Started and stopped with the app, below.
    autoRefreshToken: false,
    detectSessionInUrl: false,
  })
  const auth = createAuth({
    client: supabase,
    store,
    sessionKey: key,
    reload: () => {
      round++
      for (const listener of [...restarts]) listener()
    },
    // What the client can't tell an app that was in the background: its session may have run out.
    watch: (look) => {
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') look()
      })
      return () => subscription.remove()
    },
  })

  const refreshWhile = (state: string) => void (state === 'active' ? supabase.auth.startAutoRefresh() : supabase.auth.stopAutoRefresh())
  refreshWhile(AppState.currentState ?? 'active')
  AppState.addEventListener('change', refreshWhile)
  return { supabase, auth }
}

const connection = url && anonKey ? connect(url, anonKey) : null

/** The client every request goes through, carrying the session. */
export const supabase = connection?.supabase ?? null
/** Who is signed in, and the ways in and out. */
export const auth = connection?.auth ?? null
