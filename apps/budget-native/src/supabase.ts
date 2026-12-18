import { createAuth, createSupabase, sessionKey } from '@kit/auth-core'
import { deleteItemAsync, getItem, setItem } from 'expo-secure-store'
import Storage from 'expo-sqlite/kv-store'
import { useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { mirroredStore, type Removed } from './mirrored-store.ts'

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

// Kept outside the keychain, for when the keychain is what isn't working. See mirrored-store.ts.
const REMOVED_KEY = 'removed-session-keys'
const readRemoved = (): string[] => {
  const keys: unknown = JSON.parse(Storage.getItemSync(REMOVED_KEY) ?? '[]')
  if (!Array.isArray(keys)) throw new Error("the list of removed keys can't be read.")
  return keys.filter((key) => typeof key === 'string')
}
const removedKeys: Removed = {
  has: (key) => readRemoved().includes(key),
  add: (key) => Storage.setItemSync(REMOVED_KEY, JSON.stringify([...new Set([...readRemoved(), key])])),
  delete(key) {
    const keys = readRemoved()
    if (keys.includes(key)) Storage.setItemSync(REMOVED_KEY, JSON.stringify(keys.filter((each) => each !== key)))
  },
}

function connect(url: string, anonKey: string) {
  const store = mirroredStore({ get: getItem, set: setItem, remove: deleteItemAsync }, removedKeys)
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
