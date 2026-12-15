/*
 * The sign-in half of the fake Supabase: the part of its auth server the app uses. A code by
 * email, Google's id token, refreshing, reading the user and signing out.
 *
 * Logins are rows in auth.users, so the migrations' foreign keys and `on delete cascade` apply to
 * them. Sessions and codes are kept here in memory. Access tokens are signed, so a made-up one is
 * refused, and they carry what a real one does.
 */
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'

import type { PGlite } from './database.ts'
import type { FakeSession } from './fake-supabase-control.ts'
import { json, Unsupported, type Call } from './fake-supabase-rest.ts'

export type AuthOptions = {
  pg: PGlite
  googleClientId: string
  /** How long an access token lasts. Supabase's default is an hour. */
  tokenSeconds: number
}

type Session = { id: string; userId: string; email: string; provider: string; refreshToken: string; earlier: { token: string; until: number } | null; generation: number }
type Claims = { sub: string; email: string; session_id: string; generation: number; exp: number }
export type TokenCheck = { ok: true; claims: Claims } | { ok: false; why: 'expired' | 'invalid' }

/** Supabase accepts the refresh token before the newest for this long, in case the reply with the newest was lost. */
const REUSE_SECONDS = 10

const now = () => Math.floor(Date.now() / 1000)
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const parse = (text: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}
/** One part of a token. */
const decode = (part: string | undefined) => parse(Buffer.from(part ?? '', 'base64url').toString('utf8'))

/** An auth error, in both the shape supabase-js reads now and the one it read before. */
const refuse = (status: number, code: string, message: string): Response => json(status, { code, message, error_code: code, msg: message })

export function createAuth({ pg, googleClientId, tokenSeconds }: AuthOptions) {
  const secret = randomBytes(32)
  const sessions = new Map<string, Session>()
  const codes = new Map<string, string>()
  /** Sessions whose tokens stopped working without a refresh to replace them. */
  const ended = new Set<string>()

  const sign = (payload: object): string => {
    const head = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}`
    return `${head}.${createHmac('sha256', secret).update(head).digest('base64url')}`
  }

  function check(token: string): TokenCheck {
    const [head, payload, signature, ...more] = token.split('.')
    const expected = createHmac('sha256', secret).update(`${head}.${payload}`).digest()
    const given = Buffer.from(signature ?? '', 'base64url')
    const claims = decode(payload) as Claims | null
    if (more.length || !claims || given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, why: 'invalid' }
    const session = sessions.get(claims.session_id)
    const replaced = session !== undefined && claims.generation < session.generation
    if (claims.exp <= now() || replaced || ended.has(claims.session_id)) return { ok: false, why: 'expired' }
    return { ok: true, claims }
  }

  const findUser = async (by: 'id' | 'email', value: string) =>
    (await pg.query<{ id: string; email: string; created_at: Date }>(`select id, email, created_at from auth.users where ${by} = $1`, [value])).rows[0]

  async function ensureUser(email: string) {
    await pg.query('insert into auth.users (id, email) values ($1, $2) on conflict (email) do nothing', [randomUUID(), email])
    return (await findUser('email', email))!
  }

  const userJson = (user: { id: string; email: string; created_at: Date }, provider: string) => {
    const at = user.created_at.toISOString()
    return {
      id: user.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: user.email,
      email_confirmed_at: at,
      confirmed_at: at,
      last_sign_in_at: at,
      phone: '',
      app_metadata: { provider, providers: [provider] },
      user_metadata: { email: user.email, email_verified: true },
      identities: [],
      created_at: at,
      updated_at: at,
      is_anonymous: false,
    }
  }

  /** The session as the app receives it, with a new access token. */
  async function issue(session: Session): Promise<FakeSession | null> {
    const user = await findUser('id', session.userId)
    if (!user) return null
    const at = now()
    const access_token = sign({
      iss: 'fake-supabase/auth/v1',
      sub: user.id,
      aud: 'authenticated',
      exp: at + tokenSeconds,
      iat: at,
      email: user.email,
      phone: '',
      app_metadata: { provider: session.provider, providers: [session.provider] },
      user_metadata: {},
      role: 'authenticated',
      aal: 'aal1',
      amr: [{ method: session.provider === 'email' ? 'otp' : 'oauth', timestamp: at }],
      session_id: session.id,
      is_anonymous: false,
      // Not in a real token. It's how expireTokens tells an old token from the one that replaced it.
      generation: session.generation,
    })
    return { access_token, token_type: 'bearer', expires_in: tokenSeconds, expires_at: at + tokenSeconds, refresh_token: session.refreshToken, user: userJson(user, session.provider) }
  }

  async function start(email: string, provider: string): Promise<FakeSession> {
    const user = await ensureUser(email)
    const session: Session = { id: randomUUID(), userId: user.id, email: user.email, provider, refreshToken: randomUUID(), earlier: null, generation: 0 }
    sessions.set(session.id, session)
    return (await issue(session))!
  }

  const sessionsOf = (email: string) => [...sessions.values()].filter((session) => session.email === email.toLowerCase())
  const bearer = (call: Call) => /^Bearer (.+)$/i.exec(call.headers.get('authorization') ?? '')?.[1] ?? ''
  const fields = (call: Call): Record<string, unknown> => parse(call.body) ?? {}
  const text = (value: unknown): string => (typeof value === 'string' ? value : '')

  /** The signed-in session behind a request, or the refusal to send instead. */
  function signedIn(call: Call): Session | Response {
    const checked = check(bearer(call))
    if (!checked.ok) return refuse(403, 'bad_jwt', checked.why === 'expired' ? 'invalid JWT: token is expired' : 'invalid JWT: unable to parse or verify signature')
    return sessions.get(checked.claims.session_id) ?? refuse(403, 'session_not_found', 'Session from session_id claim in JWT does not exist')
  }

  async function refresh(token: string): Promise<Response> {
    const session = [...sessions.values()].find((s) => s.refreshToken === token || s.earlier?.token === token)
    if (!session) return refuse(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
    if (session.refreshToken === token) {
      session.earlier = { token, until: Date.now() + REUSE_SECONDS * 1000 }
      session.refreshToken = randomUUID()
    } else if (Date.now() > session.earlier!.until) {
      return refuse(400, 'refresh_token_already_used', 'Invalid Refresh Token: Already Used')
    }
    const issued = await issue(session)
    if (issued) return json(200, issued)
    // The login was deleted, and its sessions went with it.
    sessions.delete(session.id)
    return refuse(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found')
  }

  async function google(body: Record<string, unknown>): Promise<Response> {
    const claims = decode(text(body['id_token']).split('.')[1])
    if (body['provider'] !== 'google') throw new Unsupported(`signing in with an id token from "${text(body['provider'])}"`)
    if (!claims) return refuse(400, 'bad_jwt', 'Bad ID token')
    if (claims['aud'] !== googleClientId) return refuse(400, 'bad_jwt', 'Unacceptable audience in id_token')
    // The app gives Google the hash of a nonce and Supabase the nonce itself, which ties the token to this page.
    const nonce = text(body['nonce'])
    const hashed = nonce ? createHash('sha256').update(nonce).digest('hex') : ''
    if (text(claims['nonce']) !== hashed) return refuse(400, 'bad_jwt', nonce ? 'Nonces mismatch' : 'Passed nonce and nonce in id_token should either both exist or not.')
    const email = text(claims['email']).toLowerCase()
    if (!email) return refuse(400, 'bad_jwt', 'Bad ID token: no email')
    return json(200, await start(email, 'google'))
  }

  async function handle(call: Call): Promise<Response> {
    const route = `${call.method} ${call.url.pathname.slice('/auth/v1'.length)}`
    const body = fields(call)
    const email = text(body['email']).trim().toLowerCase()

    if (route === 'POST /otp') {
      if (!email) return refuse(400, 'validation_failed', 'An email address is required')
      if (body['create_user'] === false && !(await findUser('email', email))) return refuse(422, 'otp_disabled', 'Signups not allowed for otp')
      await ensureUser(email)
      codes.set(email, String(randomInt(1_000_000)).padStart(6, '0'))
      return json(200, {})
    }

    if (route === 'POST /verify') {
      if (body['type'] !== 'email') throw new Unsupported(`verifying a code of type "${text(body['type'])}"`)
      // A wrong guess leaves the code in place, as it does on Supabase until the code runs out.
      if (!codes.has(email) || codes.get(email) !== body['token']) return refuse(403, 'otp_expired', 'Token has expired or is invalid')
      codes.delete(email)
      return json(200, await start(email, 'email'))
    }

    if (route === 'POST /token') {
      const grant = call.url.searchParams.get('grant_type')
      if (grant === 'refresh_token') return refresh(text(body['refresh_token']))
      if (grant === 'id_token') return google(body)
      throw new Unsupported(`signing in with grant_type=${grant}`)
    }

    if (route === 'GET /user') {
      const session = signedIn(call)
      if (session instanceof Response) return session
      const user = await findUser('id', session.userId)
      return user ? json(200, userJson(user, session.provider)) : refuse(403, 'user_not_found', 'User from sub claim in JWT does not exist')
    }

    if (route === 'POST /logout') {
      const session = signedIn(call)
      if (session instanceof Response) return session
      const scope = call.url.searchParams.get('scope') ?? 'global'
      for (const other of sessionsOf(session.email)) {
        // The access token keeps working until it expires, as it does on Supabase. Only refreshing stops.
        if (scope === 'global' || (scope === 'local') === (other.id === session.id)) sessions.delete(other.id)
      }
      return new Response(null, { status: 204 })
    }

    throw new Unsupported(`the auth request ${route}`)
  }

  /** Who a request is from, as far as it says, whether or not its token is any good. For matching trouble to a person. */
  function emailOf(call: Call): string | null {
    const body = fields(call)
    const fromToken = decode(bearer(call).split('.')[1])?.['email'] ?? decode(text(body['id_token']).split('.')[1])?.['email']
    const refreshToken = text(body['refresh_token'])
    const fromRefresh = refreshToken ? [...sessions.values()].find((s) => s.refreshToken === refreshToken || s.earlier?.token === refreshToken)?.email : undefined
    const email = text(fromToken) || text(body['email']) || fromRefresh
    return email ? email.trim().toLowerCase() : null
  }

  return {
    handle,
    check,
    emailOf,
    sentCode: (email: string) => codes.get(email.toLowerCase()) ?? null,
    signIn: (email: string) => start(email.toLowerCase(), 'email'),
    expireTokens(email: string) {
      for (const session of sessionsOf(email)) session.generation += 1
    },
    endSessions(email: string) {
      for (const session of sessionsOf(email)) {
        sessions.delete(session.id)
        ended.add(session.id)
      }
    },
  }
}
