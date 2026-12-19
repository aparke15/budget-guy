import { AuthClient } from '@supabase/auth-js'
import { PostgrestClient } from '@supabase/postgrest-js'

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

export type AuthSettings = Omit<NonNullable<ConstructorParameters<typeof AuthClient>[0]>, 'url' | 'headers' | 'fetch'>

export function createSupabase(url: string, anonKey: string, { fetch: send, ...auth }: AuthSettings & { fetch?: typeof fetch | undefined } = {}): Supabase {
  const at = (path: string) => new URL(path, url.endsWith('/') ? url : `${url}/`).href
  // Looked up for each request, and never called as a method of something else.
  const request: typeof fetch = (input, init) => (send ?? fetch)(input, init)
  return {
    auth: new AuthClient({ ...auth, url: at('auth/v1'), headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` }, fetch: request }),
    rest: new PostgrestClient(at('rest/v1'), { headers: { apikey: anonKey }, fetch: request }),
  }
}
