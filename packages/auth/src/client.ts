import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createAuth, type Auth, type AuthOptions } from './auth.ts'
import { takeRedirectError } from './redirect.ts'
import { chooseStore, sessionKey } from './session-store.ts'

export interface ConnectOptions extends Pick<AuthOptions, 'redirectTo' | 'navigate' | 'reload'> {
  /** The Supabase project's address and its anon (publishable) key. */
  url: string | undefined
  anonKey: string | undefined
  /** Stands in for the network in tests. */
  fetch?: typeof fetch
}

export interface Connection {
  /** The one client for the app: its requests carry the session. */
  supabase: SupabaseClient
  auth: Auth
}

/**
 * Makes the Supabase client and the sign-in that goes with it, or nothing when the build has no
 * project set. Call it once, as the page loads: it reads a failed sign-in out of the address first.
 */
export function connect({ url, anonKey, fetch, ...options }: ConnectOptions): Connection | null {
  url = url?.trim()
  anonKey = anonKey?.trim()
  if (!url || !anonKey) return null

  // Before the client exists, so it starts from a clean address.
  const notice = takeRedirectError() ?? undefined
  const store = chooseStore()
  const key = sessionKey(url)
  const supabase = createClient(url, anonKey, {
    auth: {
      // A sign-in that leaves the page comes back with a one-time code, never with tokens.
      flowType: 'pkce',
      detectSessionInUrl: true,
      persistSession: true,
      autoRefreshToken: true,
      storage: store,
      storageKey: key,
    },
    ...(fetch ? { global: { fetch } } : {}),
  })
  return { supabase, auth: createAuth({ client: supabase, store, sessionKey: key, notice, ...options }) }
}
