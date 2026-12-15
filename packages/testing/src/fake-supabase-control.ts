/*
 * What a test can ask of the fake Supabase, apart from what the app asks of it: read the code that
 * was "sent", sign someone in without the screens, and make trouble.
 *
 * A unit test has the fake in its own process and calls these on it. A browser test doesn't, so
 * `remoteControl` makes the same calls over HTTP. Nothing here loads Postgres.
 */

/** Which requests trouble applies to. Leave everything out for all of them. */
type Where = {
  /** Part of the path, such as `/rpc/save_account` or `/auth/v1/`. */
  path?: string
  method?: string
  /** Only this person's requests. Tests that run side by side share one fake, so a browser test should always set it. */
  email?: string
  /** How many requests it applies to before it clears itself. Without it, it stays until cleared. */
  times?: number
}

export type Trouble = Where &
  (
    | /** No answer, and nothing happens: the request never arrived. */ { kind: 'offline' }
    | /** Nothing happens until the trouble is cleared, then the request goes ahead. */ { kind: 'hold' }
    | { kind: 'slow'; ms: number }
    | /** Answers with an error, 500 unless told otherwise, without doing the work. */ { kind: 'error'; status?: number; body?: unknown }
    | /** Does the work, then drops the connection, so the app never hears that it worked. */ { kind: 'lose-reply' }
  )

/** A request the fake received. Preflights aren't listed. */
export type SeenRequest = {
  method: string
  path: string
  /** Who sent it, as far as the request shows. */
  email: string | null
  /** The status it was answered with, or why it wasn't answered. */
  outcome: number | 'offline' | 'lost'
  /** Set when the fake couldn't do what was asked: something it doesn't support, or a bug in it. */
  problem?: string
}

/** A session as Supabase returns it, and as supabase-js keeps it. */
export type FakeSession = {
  access_token: string
  token_type: 'bearer'
  expires_in: number
  expires_at: number
  refresh_token: string
  user: { id: string; email: string; [key: string]: unknown }
}

export type FakeControl = {
  /** The code from the last email to this address, until it's used. */
  sentCode(email: string): Promise<string | null>
  /** Signs someone in without sending a code, making their login if it's new. */
  signIn(email: string): Promise<FakeSession>
  /** Starts trouble, and returns its id for `clearTrouble`. */
  trouble(trouble: Trouble): Promise<string>
  /** Ends one trouble, one person's, or all of it. Held requests go ahead. */
  clearTrouble(which?: string | { email: string }): Promise<void>
  /** Their access tokens stop working, as they do after an hour. Refreshing gets a new one. */
  expireTokens(email: string): Promise<void>
  /** As `expireTokens`, and refreshing is refused too: they have to sign in again. */
  endSessions(email: string): Promise<void>
  /** What the fake has received, oldest first. */
  requests(filter?: { email?: string; path?: string }): Promise<SeenRequest[]>
}

export const CONTROL_METHODS = ['sentCode', 'signIn', 'trouble', 'clearTrouble', 'expireTokens', 'endSessions', 'requests'] as const satisfies readonly (keyof FakeControl)[]

/** Where the fake takes control calls. No real Supabase path starts like this. */
export const CONTROL_PATH = '/_fake/'

/** The public key the fake accepts, where a real project has its publishable key. */
export const FAKE_ANON_KEY = 'fake-anon-key'
/** The secret key, which only servers have. Requests with it skip row-level security. */
export const FAKE_SERVICE_KEY = 'fake-service-key'
/** The Google client id the fake expects an id token to be for. */
export const FAKE_GOOGLE_CLIENT_ID = 'fake-client-id.apps.googleusercontent.com'

/** Controls a fake that runs somewhere else (see serve-fake-supabase.ts). */
export function remoteControl(url: string): FakeControl {
  const call = async (name: string, args: unknown[]): Promise<unknown> => {
    const response = await fetch(new URL(`${CONTROL_PATH}${name}`, url), { method: 'POST', body: JSON.stringify(args) })
    const body = (await response.json()) as { result?: unknown; message?: string }
    if (!response.ok) throw new Error(`fake supabase: ${name} failed: ${body.message}`)
    return body.result
  }
  return Object.fromEntries(CONTROL_METHODS.map((name) => [name, (...args: unknown[]) => call(name, args)])) as FakeControl
}

/**
 * Where supabase-js keeps the session in the browser's localStorage, and what it keeps there. Put
 * this in place before the app loads and it opens signed in.
 */
export function storedSession(supabaseUrl: string, session: FakeSession): { key: string; value: string } {
  return { key: `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`, value: JSON.stringify(session) }
}

const base64url = (value: unknown) => btoa(JSON.stringify(value)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

/**
 * An id token like the one Google's button hands the app, unsigned. `nonce` is what the app gave
 * Google, which is the SHA-256 of the one it sends Supabase.
 */
export function googleIdToken({ email, nonce, clientId = FAKE_GOOGLE_CLIENT_ID }: { email: string; nonce?: string; clientId?: string }): string {
  const claims = { iss: 'https://accounts.google.com', aud: clientId, sub: `google-${email}`, email, email_verified: true, nonce }
  return `${base64url({ alg: 'none' })}.${base64url(claims)}.unsigned`
}
