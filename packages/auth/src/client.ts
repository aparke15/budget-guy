import { AuthClient } from '@supabase/auth-js'
import { PostgrestClient } from '@supabase/postgrest-js'
import { createAuth, type Auth, type AuthOptions } from './auth.ts'
import { takeRedirectError } from './redirect.ts'
import { chooseStore, sessionKey } from './session-store.ts'

/**
 * A Supabase project, as much of it as apps use: who is signed in, and the database. These are the
 * parts supabase-js is made of. With the rest of it, realtime, storage and functions, there would be
 * a hundred kilobytes more to load before anything shows.
 */
export interface Supabase {
  auth: InstanceType<typeof AuthClient>
  /** Its requests are nobody's. Set an `Authorization` header to send one as a person. */
  rest: PostgrestClient
}

type AuthSettings = Omit<NonNullable<ConstructorParameters<typeof AuthClient>[0]>, 'url' | 'headers' | 'fetch'>

export function createSupabase(url: string, anonKey: string, { fetch: send, ...auth }: AuthSettings & { fetch?: typeof fetch | undefined } = {}): Supabase {
  const at = (path: string) => new URL(path, url.endsWith('/') ? url : `${url}/`).href
  // Looked up for each request, and never called as a method of something else.
  const request: typeof fetch = (input, init) => (send ?? fetch)(input, init)
  return {
    auth: new AuthClient({ ...auth, url: at('auth/v1'), headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }, fetch: request }),
    rest: new PostgrestClient(at('rest/v1'), { headers: { apikey: anonKey }, fetch: request }),
  }
}

export interface ConnectOptions extends Pick<AuthOptions, 'redirectTo' | 'navigate' | 'reload'> {
  /** The Supabase project's address and its anon (publishable) key. */
  url: string | undefined
  anonKey: string | undefined
  /** Stands in for the network in tests. */
  fetch?: typeof fetch
}

export interface Connection {
  supabase: Supabase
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
  const supabase = createSupabase(url, anonKey, {
    // A sign-in that leaves the page comes back with a one-time code, never with tokens.
    flowType: 'pkce',
    detectSessionInUrl: true,
    persistSession: true,
    autoRefreshToken: true,
    storage: store,
    storageKey: key,
    fetch,
  })
  return { supabase, auth: createAuth({ client: supabase, store, sessionKey: key, notice, ...options }) }
}
