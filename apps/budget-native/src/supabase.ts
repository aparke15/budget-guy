import { AuthClient } from '@supabase/auth-js'
import { PostgrestClient } from '@supabase/postgrest-js'
import { AppState } from 'react-native'

/*
 * The same two clients the web app makes (createSupabase in packages/auth/src/client.ts), set up for
 * a phone: the session is kept in SQLite through expo-sqlite's localStorage, there's no address to
 * read a sign-in from, and tokens are refreshed only while the app is in front.
 *
 * It isn't imported from @kit/auth because that package brings the web's React and react-dom with
 * it, and React Native needs its own exact React. Splitting @kit/auth into a core and a web UI is
 * the first step of the real app.
 */

export interface Supabase {
  auth: InstanceType<typeof AuthClient>
  rest: PostgrestClient
}

const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim()
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim()

function createSupabase(url: string, anonKey: string): Supabase {
  const at = (path: string) => new URL(path, url.endsWith('/') ? url : `${url}/`).href
  return {
    auth: new AuthClient({
      url: at('auth/v1'),
      headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
      storage: globalThis.localStorage,
      storageKey: `sb-${new URL(url).hostname.split('.')[0]}-auth-token`,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    }),
    rest: new PostgrestClient(at('rest/v1'), { headers: { apikey: anonKey } }),
  }
}

export const supabase = url && anonKey ? createSupabase(url, anonKey) : null

if (supabase) {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh()
    else void supabase.auth.stopAutoRefresh()
  })
}
