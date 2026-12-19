import { createAuth, createSupabase, memoryStore, sessionKey, type Auth, type AuthOptions, type KeyValueStore, type Supabase } from '@kit/auth-core'
import { takeRedirectError, takeUnusedCode } from './redirect.ts'

export interface ConnectOptions extends Partial<Pick<AuthOptions, 'redirectTo' | 'navigate' | 'reload'>> {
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
 * The storage the session lives in, chosen the way supabase-js chooses it: localStorage if a write
 * to it works now, and memory if it's full or refused. The client and the sign-in read the same
 * one, so they never disagree about who is signed in.
 */
function chooseStore(): KeyValueStore {
  try {
    const probe = `kit-auth-probe-${Math.random()}`
    globalThis.localStorage.setItem(probe, probe)
    globalThis.localStorage.removeItem(probe)
    return globalThis.localStorage
  } catch {
    return memoryStore()
  }
}

/** One tab at a time on the device: two tabs working out whose data is here would otherwise clear what the other had just fetched. */
async function oneTabAtATime<T>(name: string, step: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks
  if (!locks) return step()
  let started = false
  try {
    return await locks.request(name, () => {
      started = true
      return step()
    })
  } catch (error) {
    // The browser refused the lock itself, as some do in private windows. Go without it.
    if (started) throw error
    return step()
  }
}

/** What supabase-js can't tell a tab: one that was frozen, or whose storage another tab changed. */
const watchTab = (key: string) => (look: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(key)) look()
  }
  const onVisible = () => {
    if (document.visibilityState === 'visible') look()
  }
  globalThis.addEventListener?.('storage', onStorage)
  globalThis.document?.addEventListener('visibilitychange', onVisible)
  return () => {
    globalThis.removeEventListener?.('storage', onStorage)
    globalThis.document?.removeEventListener('visibilitychange', onVisible)
  }
}

/**
 * Makes the Supabase client and the sign-in that goes with it, or nothing when the build has no
 * project set. Call it once, as the page loads: it reads a failed sign-in out of the address first.
 */
export function connect({ url, anonKey, fetch, redirectTo, navigate, reload }: ConnectOptions): Connection | null {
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
  const auth = createAuth({
    client: supabase,
    store,
    sessionKey: key,
    notice,
    redirectTo: redirectTo ?? `${location.origin}/`,
    navigate: navigate ?? ((to) => location.assign(to)),
    reload: reload ?? (() => location.reload()),
    alone: oneTabAtATime,
    watch: watchTab(key),
    takeUnusedCode,
  })
  return { supabase, auth }
}
