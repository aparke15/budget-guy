/*
 * A fake Supabase project: its HTTP API in front of the real migrations, running in PGlite. Give
 * `@supabase/supabase-js` its URL, or its `fetch`, and the client works against it unchanged. Every
 * request runs as the person in its token, so row-level security applies as it does on Supabase.
 *
 * The core is `handle`, a function from a Request to a Response, so a unit test needs no port.
 * serve-fake-supabase.ts puts a server around it for browser tests.
 *
 * It does what the app needs and no more: see fake-supabase-rest.ts for data and
 * fake-supabase-auth.ts for sign-in. Anything else is answered with a 501 that says what was
 * asked, and is listed with a `problem` in `requests()`.
 */
import { startDatabase, type PGlite, type StartOptions } from './database.ts'
import { createAuth } from './fake-supabase-auth.ts'
import {
  CONTROL_METHODS,
  CONTROL_PATH,
  FAKE_ANON_KEY,
  FAKE_GOOGLE_CLIENT_ID,
  FAKE_SERVICE_KEY,
  type FakeControl,
  type SeenRequest,
  type Trouble,
} from './fake-supabase-control.ts'
import { createRest, json, Unsupported, type Call, type Caller } from './fake-supabase-rest.ts'

export type FakeSupabaseOptions = {
  /** The schemas the API serves, as in the project's API settings. The first is the default. */
  schemas?: string[]
  /** How long an access token lasts, in seconds. An hour, like Supabase. */
  tokenSeconds?: number
  googleClientId?: string
}

export type FakeSupabase = FakeControl & {
  /**
   * Answers one request. Rejects with `ConnectionLost` when trouble says there is no answer:
   * offline, or a reply that was lost.
   */
  handle(request: Request): Promise<Response>
  /** `handle` as a `fetch`, for `createClient(fake.url, fake.anonKey, { global: { fetch: fake.fetch } })`. */
  fetch: typeof fetch
  /** A URL for the client when it uses `fetch`. Nothing listens there. */
  url: string
  anonKey: string
  serviceKey: string
  googleClientId: string
  /** The database, as the superuser: for setting a test up and for looking at what it left. */
  pg: PGlite
}

/** The request got no answer. A server drops the connection; `fetch` fails the way it does offline. */
export class ConnectionLost extends Error {
  constructor(why: 'offline' | 'lost') {
    super(why === 'offline' ? 'the fake supabase is offline' : 'the fake supabase did the work and lost the reply')
  }
}

type Active = { id: string; trouble: Trouble; left: number; release: () => void; released: Promise<void> }

/** A fake Supabase on a new database with every migration applied. */
export async function startFakeSupabase(options: FakeSupabaseOptions & { database?: StartOptions } = {}): Promise<FakeSupabase> {
  return createFakeSupabase(await startDatabase(options.database), options)
}

/** A fake Supabase in front of a database that's already running. */
export function createFakeSupabase(pg: PGlite, options: FakeSupabaseOptions = {}): FakeSupabase {
  const { schemas = ['public', 'budget'], tokenSeconds = 3600, googleClientId = FAKE_GOOGLE_CLIENT_ID } = options
  const auth = createAuth({ pg, googleClientId, tokenSeconds })
  const rest = createRest({ pg, schemas })
  const seen: SeenRequest[] = []
  let active: Active[] = []
  let lastId = 0

  const control: FakeControl = {
    sentCode: async (email) => auth.sentCode(email),
    signIn: (email) => auth.signIn(email),
    async trouble(trouble) {
      let release = () => {}
      const released = new Promise<void>((resolve) => (release = resolve))
      const id = `trouble-${++lastId}`
      active.push({ id, trouble, left: trouble.times ?? Infinity, release, released })
      return id
    },
    async clearTrouble(which) {
      const goes = (a: Active) => which === undefined || (typeof which === 'string' ? a.id === which : a.trouble.email?.toLowerCase() === which.email.toLowerCase())
      active.filter(goes).forEach((a) => a.release())
      active = active.filter((a) => !goes(a))
    },
    expireTokens: async (email) => auth.expireTokens(email),
    endSessions: async (email) => auth.endSessions(email),
    requests: async ({ email, path } = {}) =>
      seen.filter((request) => (email === undefined || request.email === email.toLowerCase()) && (path === undefined || request.path.includes(path))),
  }

  /** The trouble that applies to a request, counting it against each one's `times`. */
  function troubleFor(call: Call, email: string | null): Active[] {
    const preflight = call.method === 'OPTIONS'
    const matching = active.filter(({ trouble }) => {
      // A preflight carries no token, so it can't be matched to a person. It only fails when everyone is offline.
      if (preflight) return trouble.kind === 'offline' && trouble.email === undefined && trouble.method === undefined && call.url.pathname.includes(trouble.path ?? '')
      return (
        call.url.pathname.includes(trouble.path ?? '') &&
        (trouble.method === undefined || trouble.method.toUpperCase() === call.method) &&
        (trouble.email === undefined || trouble.email.toLowerCase() === email)
      )
    })
    if (!preflight) {
      for (const a of matching) a.left -= 1
      active = active.filter((a) => a.left > 0)
    }
    return matching
  }

  /** Who a data request runs as, or the refusal to send instead. */
  function callerOf(call: Call): Caller | Response {
    const token = /^Bearer (.+)$/i.exec(call.headers.get('authorization') ?? '')?.[1] ?? call.headers.get('apikey')
    if (token === FAKE_ANON_KEY) return { role: 'anon' }
    if (token === FAKE_SERVICE_KEY) return { role: 'service_role' }
    const checked = auth.check(token ?? '')
    if (checked.ok) return { role: 'authenticated', userId: checked.claims.sub }
    return checked.why === 'expired'
      ? json(401, { code: 'PGRST303', message: 'JWT expired', details: null, hint: null })
      : json(401, { code: 'PGRST301', message: 'JWSError JWSInvalidSignature', details: null, hint: null })
  }

  async function route(call: Call): Promise<Response> {
    const { pathname } = call.url
    if (pathname === '/health') return json(200, { ok: true })
    // Supabase's gateway turns away a request without the project's key before anything else sees it.
    const key = call.headers.get('apikey')
    if (key !== FAKE_ANON_KEY && key !== FAKE_SERVICE_KEY) {
      return json(401, { message: key ? 'Invalid API key' : 'No API key found in request', hint: 'the fake supabase takes FAKE_ANON_KEY or FAKE_SERVICE_KEY as the apikey.' })
    }
    if (pathname.startsWith('/auth/v1/')) {
      const response = await auth.handle(call)
      // With this header, supabase-js reads an error's code from `code`.
      response.headers.set('x-supabase-api-version', '2024-01-01')
      return response
    }
    if (pathname.startsWith('/rest/v1/')) {
      const caller = callerOf(call)
      return caller instanceof Response ? caller : rest(call, caller)
    }
    throw new Unsupported(`${call.method} ${pathname}`)
  }

  async function answer(call: Call, entry: SeenRequest, signal: AbortSignal): Promise<Response> {
    const trouble = troubleFor(call, entry.email)
    const kinds = new Map(trouble.map((a) => [a.trouble.kind, a] as const))
    if (kinds.has('offline')) {
      entry.outcome = 'offline'
      throw new ConnectionLost('offline')
    }
    if (call.method === 'OPTIONS') return new Response(null, { status: 204 })
    for (const { trouble: t, released } of trouble) {
      if (t.kind === 'hold') await released
      if (t.kind === 'slow') await new Promise((resolve) => setTimeout(resolve, t.ms))
    }
    signal.throwIfAborted()

    let response: Response
    const error = kinds.get('error')?.trouble
    if (error?.kind === 'error') {
      response = json(error.status ?? 500, error.body ?? { code: 'FAKE', message: 'the fake supabase was told to fail this request.' })
    } else {
      try {
        response = await route(call)
      } catch (cause) {
        entry.problem = cause instanceof Error ? cause.message : String(cause)
        response = json(cause instanceof Unsupported ? 501 : 500, { code: 'FAKE', message: entry.problem, details: null, hint: null })
      }
    }
    if (kinds.has('lose-reply')) {
      entry.outcome = 'lost'
      throw new ConnectionLost('lost')
    }
    entry.outcome = response.status
    return response
  }

  async function controlCall(request: Request, name: string): Promise<Response> {
    const method = CONTROL_METHODS.find((known) => known === name)
    if (!method) return json(404, { message: `there's no control call named "${name}"` })
    try {
      const args = JSON.parse(await request.text()) as never[]
      return json(200, { result: await (control[method] as (...args: never[]) => Promise<unknown>)(...args) })
    } catch (error) {
      return json(500, { message: error instanceof Error ? error.message : String(error) })
    }
  }

  async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    if (url.pathname.startsWith(CONTROL_PATH)) return controlCall(request, url.pathname.slice(CONTROL_PATH.length))

    const hasBody = !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
    const call: Call = { method: request.method, url, headers: request.headers, body: hasBody ? await request.text() : '' }
    const entry: SeenRequest = { method: call.method, path: url.pathname, email: auth.emailOf(call), outcome: 0 }
    if (call.method !== 'OPTIONS') seen.push(entry)

    const response = await answer(call, entry, request.signal)
    // The app is on another origin, so a browser asks first and checks these before it shows the app the reply.
    response.headers.set('access-control-allow-origin', request.headers.get('origin') ?? '*')
    response.headers.set('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    response.headers.set('access-control-allow-headers', request.headers.get('access-control-request-headers') ?? '*')
    response.headers.set('access-control-expose-headers', 'content-range, x-supabase-api-version')
    return response
  }

  return {
    ...control,
    handle,
    fetch: async (input, init) => {
      try {
        return await handle(new Request(input, init))
      } catch (error) {
        if (error instanceof ConnectionLost) throw new TypeError('fetch failed', { cause: error })
        throw error
      }
    },
    url: 'http://supabase.test',
    anonKey: FAKE_ANON_KEY,
    serviceKey: FAKE_SERVICE_KEY,
    googleClientId,
    pg,
  }
}
