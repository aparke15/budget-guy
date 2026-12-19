/*
 * Stands in for a Supabase project's sign-in, as a `fetch`. It answers the requests supabase-js
 * makes in the shapes Supabase Auth answers them, so tests run the real client against it and
 * nothing leaves the machine.
 */

export const FAKE_URL = 'https://supabase.test'
export const FAKE_ANON_KEY = 'anon-key'
/** Where supabase-js keeps the session for FAKE_URL. */
export const FAKE_SESSION_KEY = 'sb-supabase-auth-token'

interface FakeUser {
  id: string
  email: string
}

export interface FakeServer {
  fetch: typeof fetch
  /** Every request so far, as "METHOD /path?query". */
  requests: string[]
  /** The JSON body of the last request to a path starting with this. */
  lastBody(pathStart: string): Record<string, unknown> | undefined
  /** No request gets through, as on a device with no connection. */
  offline: boolean
  /** The code the next email will carry. */
  code: string
  /** Emailing a code needs this captcha token. */
  captcha: string | undefined
  /** Ends every session: the next refresh is refused, as after "sign out everywhere". */
  revokeSessions(): void
  /** The code a sign-in on Google's own page comes back with. */
  oauthCode(email: string): string
  /** An ID token as Google's button returns it: unsigned, carrying the hashed nonce it was given. */
  googleToken(email: string, hashedNonce: string): string
  /** A session as supabase-js stores it, for a device that is already signed in. */
  storedSession(email: string, options?: { expired?: boolean }): string
  deletedUsers: string[]
}

const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const unb64 = (text: string) => JSON.parse(atob(text.replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function fakeServer(): FakeServer {
  const users = new Map<string, FakeUser>()
  const refreshTokens = new Map<string, FakeUser>()
  const oauthCodes = new Map<string, FakeUser>()
  const bodies: { path: string; body: Record<string, unknown> }[] = []
  let emailed: { email: string; code: string } | undefined
  let serial = 0

  const userFor = (email: string): FakeUser => {
    const known = users.get(email)
    if (known) return known
    const user = { id: `user-${users.size + 1}`, email }
    users.set(email, user)
    return user
  }

  const session = (user: FakeUser, expiresIn = 3600) => {
    const now = Math.floor(Date.now() / 1000)
    const refresh = `refresh-${++serial}`
    refreshTokens.set(refresh, user)
    return {
      access_token: [b64({ alg: 'none' }), b64({ sub: user.id, email: user.email, exp: now + expiresIn }), 'sig'].join('.'),
      token_type: 'bearer',
      expires_in: expiresIn,
      expires_at: now + expiresIn,
      refresh_token: refresh,
      user: { id: user.id, email: user.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
    }
  }

  const json = (status: number, body: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
    })
  const refuse = (status: number, code: string, message: string) => json(status, { code, error_code: code, message })

  const server: FakeServer = {
    requests: [],
    offline: false,
    code: '123456',
    captcha: undefined,
    deletedUsers: [],
    lastBody: (pathStart) => bodies.findLast((b) => b.path.startsWith(pathStart))?.body,
    revokeSessions: () => refreshTokens.clear(),
    oauthCode(email) {
      const code = `oauth-${++serial}`
      oauthCodes.set(code, userFor(email))
      return code
    },
    googleToken: (email, hashedNonce) =>
      [b64({ alg: 'none' }), b64({ iss: 'https://accounts.google.com', sub: email, email, nonce: hashedNonce }), 'sig'].join('.'),
    storedSession: (email, { expired = false } = {}) => JSON.stringify(session(userFor(email), expired ? -3600 : 3600)),

    async fetch(input, init) {
      const request = new Request(input, init)
      const url = new URL(request.url)
      const path = url.pathname + url.search
      server.requests.push(`${request.method} ${path}`)
      if (server.offline) throw new TypeError('Failed to fetch')
      const text = await request.text()
      const body = (text ? JSON.parse(text) : {}) as Record<string, unknown>
      bodies.push({ path, body })

      switch (`${request.method} ${url.pathname}`) {
        case 'POST /auth/v1/otp': {
          const captcha = (body['gotrue_meta_security'] as { captcha_token?: string } | undefined)?.captcha_token
          if (server.captcha && captcha !== server.captcha)
            return refuse(400, 'captcha_failed', 'captcha protection: request disallowed')
          if (!/^\S+@\S+\.\S+$/.test(String(body['email'])))
            return refuse(400, 'validation_failed', 'Unable to validate email address: invalid format')
          emailed = { email: String(body['email']), code: server.code }
          return json(200, {})
        }
        case 'POST /auth/v1/verify': {
          if (!emailed || body['email'] !== emailed.email || body['token'] !== emailed.code)
            return refuse(403, 'otp_expired', 'Token has expired or is invalid')
          // A code works once.
          emailed = undefined
          return json(200, session(userFor(String(body['email']))))
        }
        case 'POST /auth/v1/token': {
          const grant = url.searchParams.get('grant_type')
          if (grant === 'refresh_token') {
            const user = refreshTokens.get(String(body['refresh_token']))
            if (!user) return refuse(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
            refreshTokens.delete(String(body['refresh_token']))
            return json(200, session(user))
          }
          if (grant === 'id_token') {
            const claims = unb64(String(body['id_token']).split('.')[1] ?? '')
            if (claims['nonce'] !== (await sha256(String(body['nonce']))))
              return refuse(400, 'validation_failed', 'Nonces mismatch')
            return json(200, session(userFor(String(claims['email']))))
          }
          if (grant === 'pkce') {
            const user = oauthCodes.get(String(body['auth_code']))
            if (!user || !body['code_verifier']) return refuse(404, 'flow_state_not_found', 'invalid flow state')
            oauthCodes.delete(String(body['auth_code']))
            return json(200, session(user))
          }
          return refuse(400, 'validation_failed', 'unsupported grant type')
        }
        case 'POST /auth/v1/logout':
          return json(204, null)
        case 'POST /rest/v1/rpc/delete_account': {
          const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
          const id = token.includes('.') ? unb64(token.split('.')[1] ?? '')['sub'] : undefined
          if (typeof id !== 'string') return json(401, { code: 'PGRST301', message: 'JWT is missing' })
          server.deletedUsers.push(id)
          for (const [refresh, user] of refreshTokens) if (user.id === id) refreshTokens.delete(refresh)
          return json(204, null)
        }
      }
      return refuse(404, 'not_found', `the fake server has no ${request.method} ${url.pathname}`)
    },
  }
  return server
}
