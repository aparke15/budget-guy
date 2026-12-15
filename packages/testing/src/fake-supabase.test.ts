import { createClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { googleIdToken, remoteControl, serveFakeSupabase, startFakeSupabase, storedSession, type FakeSupabase } from './index.ts'

/*
 * Everything here goes through the real supabase-js client, so what's checked is what the app will
 * get. One fake is shared by the whole file: each test brings its own people.
 */

let fake: FakeSupabase

beforeAll(async () => {
  fake = await startFakeSupabase()
})
afterAll(() => fake.pg.close())

let people = 0
const newEmail = () => `person-${++people}@example.test`
const newId = () => crypto.randomUUID()

// Without generated types, as the fake has to work for whatever the migrations hold.
type Budget = ReturnType<typeof clientFor>
const clientFor = (url = fake.url, fetch: typeof globalThis.fetch | undefined = fake.fetch) =>
  createClient(url, fake.anonKey, { db: { schema: 'budget' }, auth: { persistSession: false, autoRefreshToken: false }, global: { fetch } })

/** Signs in the way a person does: asks for a code, reads the email, types it in. */
async function signIn(email = newEmail(), client = clientFor()) {
  expect((await client.auth.signInWithOtp({ email })).error).toBeNull()
  const code = await fake.sentCode(email)
  const { data, error } = await client.auth.verifyOtp({ email, token: code!, type: 'email' })
  expect(error).toBeNull()
  return { client, email, session: data.session!, user: data.user! }
}

/** Someone signed in, with a ledger. */
async function withLedger() {
  const person = await signIn()
  const { data } = await person.client.rpc('ensure_ledger', { time_zone: 'UTC' })
  return { ...person, ledger: (data as { ledger: { id: string } }).ledger.id }
}

const saveAccount = (client: Budget, ledger: string, over: Record<string, unknown> = {}) =>
  client.rpc('save_account', { command_id: newId(), ledger_id: ledger, id: newId(), name: 'checking', type: 'checking', credit_limit_cents: null, sort: null, expected_version: null, ...over })

describe('signing in', () => {
  it('sends a code and signs in with it, once', async () => {
    const client = clientFor()
    const email = newEmail()
    await client.auth.signInWithOtp({ email })
    const code = await fake.sentCode(email)
    expect(code).toMatch(/^\d{6}$/)

    const wrong = await client.auth.verifyOtp({ email, token: code === '000000' ? '000001' : '000000', type: 'email' })
    expect(wrong.error).toMatchObject({ status: 403, code: 'otp_expired' })

    const { data, error } = await client.auth.verifyOtp({ email, token: code!, type: 'email' })
    expect(error).toBeNull()
    expect(data.user).toMatchObject({ email, role: 'authenticated' })
    expect(data.session?.expires_in).toBe(3600)
    expect((await client.auth.getUser()).data.user?.id).toBe(data.user?.id)

    expect(await fake.sentCode(email)).toBeNull()
    expect((await clientFor().auth.verifyOtp({ email, token: code!, type: 'email' })).error?.code).toBe('otp_expired')
  })

  it('gives the same person the same login each time', async () => {
    const first = await signIn()
    const again = await signIn(first.email)
    expect(again.user.id).toBe(first.user.id)
    expect(again.session.access_token).not.toBe(first.session.access_token)
  })

  it("doesn't make a login when the app says not to", async () => {
    const { error } = await clientFor().auth.signInWithOtp({ email: newEmail(), options: { shouldCreateUser: false } })
    expect(error).toMatchObject({ status: 422, code: 'otp_disabled' })
  })

  it("takes Google's id token when it's for this app and this page", async () => {
    const client = clientFor()
    const email = newEmail()
    const nonce = 'made by the page'
    const hashed = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))).toString('hex')

    const elsewhere = await client.auth.signInWithIdToken({ provider: 'google', token: googleIdToken({ email, nonce: hashed, clientId: 'another-app' }), nonce })
    expect(elsewhere.error?.message).toMatch(/audience/)
    const replayed = await client.auth.signInWithIdToken({ provider: 'google', token: googleIdToken({ email, nonce: hashed }), nonce: 'another page' })
    expect(replayed.error?.message).toMatch(/nonce/i)

    const { data, error } = await client.auth.signInWithIdToken({ provider: 'google', token: googleIdToken({ email, nonce: hashed }), nonce })
    expect(error).toBeNull()
    expect(data.user).toMatchObject({ email, app_metadata: { provider: 'google' } })
    expect((await client.rpc('ensure_ledger', { time_zone: 'UTC' })).error).toBeNull()
  })

  it('refreshes a token that has run out', async () => {
    const { client, email, ledger, session } = await withLedger()
    await fake.expireTokens(email)
    expect(await saveAccount(client, ledger)).toMatchObject({ status: 401, error: { message: 'JWT expired' } })

    const refreshed = await client.auth.refreshSession()
    expect(refreshed.error).toBeNull()
    expect(refreshed.data.session?.refresh_token).not.toBe(session.refresh_token)
    expect((await saveAccount(client, ledger)).data).toHaveProperty('account')
  })

  it('takes the last refresh token again for a moment, then only the newest', async () => {
    const { client, session } = await signIn()
    const first = await client.auth.refreshSession()
    // As when the reply to the first refresh was lost and the app asks again.
    const again = await clientFor().auth.refreshSession({ refresh_token: session.refresh_token })
    expect(again.data.session?.refresh_token).toBe(first.data.session?.refresh_token)
    expect((await clientFor().auth.refreshSession({ refresh_token: 'made-up' })).error?.code).toBe('refresh_token_not_found')
  })

  it('signs out: the session is gone and nothing refreshes it', async () => {
    const { client, session } = await signIn()
    expect((await client.auth.signOut()).error).toBeNull()
    expect((await client.auth.getSession()).data.session).toBeNull()

    const other = clientFor()
    expect((await other.auth.refreshSession({ refresh_token: session.refresh_token })).error?.code).toBe('refresh_token_not_found')
    expect((await other.auth.getUser(session.access_token)).error?.name).toBe('AuthSessionMissingError')
  })

  it('ends sessions on demand, so the app has to sign in again', async () => {
    const { client, email, ledger } = await withLedger()
    await fake.endSessions(email)
    expect((await saveAccount(client, ledger)).status).toBe(401)
    expect((await client.auth.refreshSession()).error?.code).toBe('refresh_token_not_found')
  })

  it('signs someone in for a test without the code', async () => {
    const email = newEmail()
    const session = await fake.signIn(email)
    const client = clientFor()
    expect((await client.auth.setSession(session)).error).toBeNull()
    expect((await client.auth.getUser()).data.user?.email).toBe(email)
    expect(storedSession('http://127.0.0.1:54331', session)).toEqual({ key: 'sb-127-auth-token', value: JSON.stringify(session) })
  })

  it('refuses a token it never issued', async () => {
    const forged = `${btoa('{"alg":"HS256"}')}.${btoa(JSON.stringify({ sub: newId(), role: 'authenticated', exp: 9_999_999_999 }))}.nope`
    const client = clientFor()
    const { status, error } = await client.rpc('ensure_ledger', { time_zone: 'UTC' }).setHeader('Authorization', `Bearer ${forged}`)
    expect([status, error?.code]).toEqual([401, 'PGRST301'])
  })
})

describe('commands and reads', () => {
  it('runs a command and reads what it made', async () => {
    const { client, ledger } = await withLedger()
    const id = newId()
    const saved = await saveAccount(client, ledger, { id, name: '  everyday  ' })
    expect(saved.error).toBeNull()
    expect(saved.data).toMatchObject({ account: { id, name: 'everyday', version: 1, archived_at: null } })

    const { data } = await client.from('account').select('*').eq('ledger_id', ledger).order('sort').order('id')
    expect(data).toEqual([(saved.data as { account: unknown }).account])
    expect((await client.from('account').select('version').eq('id', id).single()).data).toEqual({ version: 1 })
  })

  it('returns a refusal as the result, with nothing changed', async () => {
    const { client, ledger } = await withLedger()
    const { data, error, status } = await saveAccount(client, ledger, { name: ' ' })
    expect([status, error]).toEqual([200, null])
    expect(data).toEqual({ issues: [{ code: 'invalid-input', message: 'an account needs a name.', path: ['name'] }] })
    expect((await client.from('account').select('id').eq('ledger_id', ledger)).data).toEqual([])
  })

  it('reads the way the app does: filters, order, pages, and lines inside their transactions', async () => {
    const { client, ledger } = await withLedger()
    const [checking, savings] = [newId(), newId()]
    await saveAccount(client, ledger, { id: checking, name: 'checking' })
    await saveAccount(client, ledger, { id: savings, name: 'savings', type: 'savings' })
    const txns: string[] = []
    for (const [i, cents] of [5000, -1200, -300].entries()) {
      const id = newId()
      txns.push(id)
      const lines = [{ id: newId(), account_id: checking, category_id: null, amount_cents: cents, memo: null }]
      const saved = await client.rpc('save_transaction', {
        command_id: newId(), ledger_id: ledger, id, kind: i === 0 ? 'opening' : 'adjustment', date: '2026-01-0' + (i + 1), lines, cleared: i < 2, payee: null, memo: null, expected_version: null,
      }) // prettier-ignore
      expect(saved.data).toHaveProperty('txn')
    }

    const balances = await client.from('account_balance').select('account_id, current_cents, cleared_cents').eq('ledger_id', ledger)
    expect(balances.data).toEqual(expect.arrayContaining([{ account_id: checking, current_cents: 3500, cleared_cents: 3800 }, { account_id: savings, current_cents: 0, cleared_cents: 0 }])) // prettier-ignore

    const register = () => client.from('account_register').select('txn_id, amount_cents, balance_cents, position').eq('account_id', checking)
    const page = await register().order('position', { ascending: false }).limit(2)
    expect(page.data).toEqual([
      { txn_id: txns[2], amount_cents: -300, balance_cents: 3500, position: 3 },
      { txn_id: txns[1], amount_cents: -1200, balance_cents: 3800, position: 2 },
    ])
    const next = await register().lt('position', 2).order('position', { ascending: false }).limit(2)
    expect(next.data).toEqual([{ txn_id: txns[0], amount_cents: 5000, balance_cents: 5000, position: 1 }])

    const withLines = await client.from('txn').select('*, txn_line(*)').in('id', [txns[0]!, txns[2]!, newId()]).order('date')
    expect(withLines.error).toBeNull()
    expect(withLines.data).toMatchObject([
      { id: txns[0], date: '2026-01-01', cleared: true, txn_line: [{ account_id: checking, amount_cents: 5000 }] },
      { id: txns[2], date: '2026-01-03', cleared: false, txn_line: [{ account_id: checking, amount_cents: -300 }] },
    ])

    expect((await client.from('account').select('name').eq('ledger_id', ledger).neq('type', 'savings').is('archived_at', null)).data).toEqual([{ name: 'checking' }])
    expect((await client.from('account').select('id').eq('id', newId()).maybeSingle()).data).toBeNull()
    expect((await client.from('account').select('id').eq('id', newId()).single()).error).toMatchObject({ code: 'PGRST116' })
  })

  it('filters, orders and limits the rows a function returns', async () => {
    const { client, ledger } = await withLedger()
    const ids = [newId(), newId(), newId()].sort()
    for (const [i, id] of ids.entries()) await saveAccount(client, ledger, { id, name: `account ${i}` })
    const projections = () => client.rpc('account_projection', { days: 30 }).eq('ledger_id', ledger)
    expect((await projections()).data).toHaveLength(3)
    expect((await projections().neq('account_id', ids[2]!).order('account_id', { ascending: false }).limit(1)).data).toMatchObject([
      { account_id: ids[1], projected_cents: 0 },
    ])
    expect((await client.rpc('account_projection', { days: 30 }).eq('ledger_id', newId())).data).toEqual([])
    // One value has nothing to filter.
    expect((await client.rpc('ensure_ledger', { time_zone: 'UTC' }).eq('id', ledger)).status).toBe(501)
  })

  it("answers in PostgREST's words when the database is behind the app", async () => {
    const { client } = await withLedger()
    const failed = async (query: PromiseLike<{ status: number; error: { code: string } | null }>) => {
      const { status, error } = await query
      return [status, error?.code]
    }
    expect(await failed(client.rpc('not_yet_a_command', { command_id: newId() }))).toEqual([404, 'PGRST202'])
    expect(await failed(client.rpc('ensure_ledger', { time_zone: 'UTC', new_argument: 1 }))).toEqual([404, 'PGRST202'])
    expect(await failed(client.rpc('save_account', { command_id: newId() }))).toEqual([404, 'PGRST202'])
    expect(await failed(client.from('not_yet_a_table').select('*'))).toEqual([404, 'PGRST205'])
    expect(await failed(client.schema('elsewhere').from('account').select('*'))).toEqual([406, 'PGRST106'])
    expect(await failed(client.from('account').select('not_yet_a_column'))).toEqual([400, '42703'])
    expect(await failed(client.from('account').select('*, ledger_member(*)'))).toEqual([400, 'PGRST200'])
    expect(await failed(client.rpc('ensure_ledger', { time_zone: 'UTC' }).setHeader('apikey', 'wrong'))).toEqual([401, undefined])
  })

  it('turns down what it has not been taught, loudly', async () => {
    const { client, email } = await withLedger()
    const like = await client.from('account').select('*').like('name', 'check%')
    expect(like.status).toBe(501)
    expect(like.error?.message).toMatch(/doesn't support the filter name=like\.check%/)
    expect((await client.from('account').select('*', { count: 'exact' })).status).toBe(501)
    expect((await client.from('account').insert({ name: 'x' })).status).toBe(501)
    expect((await client.from('txn').select('id, ledger(*)')).status).toBe(501)
    expect((await fake.requests({ email })).filter((r) => r.problem).map((r) => r.outcome)).toEqual([501, 501, 501, 501])
  })
})

describe("other people's data", () => {
  it('is out of reach', async () => {
    const owner = await withLedger()
    const account = newId()
    await saveAccount(owner.client, owner.ledger, { id: account })
    const other = await withLedger()

    expect((await other.client.from('account').select('*').eq('ledger_id', owner.ledger)).data).toEqual([])
    expect((await other.client.from('account_balance').select('*').eq('account_id', account)).data).toEqual([])
    expect((await other.client.from('ledger').select('id')).data).toEqual([{ id: other.ledger }])

    const intoTheirs = await saveAccount(other.client, owner.ledger)
    expect(intoTheirs.data).toMatchObject({ issues: [{ code: 'not-found', path: ['ledger_id'] }] })
    const archive = await other.client.rpc('archive_account', { command_id: newId(), id: account, expected_version: 1, archived: true })
    expect(archive.data).toMatchObject({ issues: [{ code: 'not-found' }] })
    expect((await owner.client.from('account').select('id, archived_at').eq('ledger_id', owner.ledger)).data).toEqual([{ id: account, archived_at: null }])
  })

  it('is out of reach without signing in, and so are the commands', async () => {
    const owner = await withLedger()
    const anon = clientFor()
    expect(await anon.from('account').select('*')).toMatchObject({ status: 401, error: { code: '42501' } })
    expect(await saveAccount(anon, owner.ledger)).toMatchObject({ status: 401, error: { code: '42501' } })
  })

  it('stays out of reach after the login is deleted, while its token still looks good', async () => {
    const { client, ledger } = await withLedger()
    expect((await client.schema('public').rpc('delete_account')).status).toBe(204)
    expect(await saveAccount(client, ledger)).toMatchObject({ status: 403, error: { code: '42501', message: 'this login no longer exists.' } })
    expect((await client.auth.getUser()).error?.code).toBe('user_not_found')
  })
})

describe('trouble', () => {
  it('loses the reply to a command, and the resend gets the first answer', async () => {
    const { client, email, ledger } = await withLedger()
    const args = { command_id: newId(), ledger_id: ledger, id: newId(), name: 'once', type: 'cash', credit_limit_cents: null, sort: null, expected_version: null }
    await fake.trouble({ kind: 'lose-reply', email, path: '/rpc/save_account', times: 1 })

    const lost = await client.rpc('save_account', args)
    expect(lost.data).toBeNull()
    expect(lost.error?.message).toMatch(/fetch failed/)
    // It was saved all the same.
    expect((await client.from('account').select('name, version').eq('ledger_id', ledger)).data).toEqual([{ name: 'once', version: 1 }])

    const resent = await client.rpc('save_account', args)
    expect(resent.data).toMatchObject({ account: { id: args.id, name: 'once', version: 1 } })
    expect((await client.from('account').select('name, version').eq('ledger_id', ledger)).data).toEqual([{ name: 'once', version: 1 }])
    expect((await fake.requests({ email, path: '/rpc/save_account' })).map((r) => r.outcome)).toEqual(['lost', 200])

    // The same id with something else in it is not a resend.
    const reused = await client.rpc('save_account', { ...args, name: 'twice' })
    expect(reused.data).toMatchObject({ issues: [{ code: 'invalid-input', path: ['command_id'] }] })
  })

  it('goes offline for one person and not the next', async () => {
    const [down, up] = [await withLedger(), await withLedger()]
    const id = await fake.trouble({ kind: 'offline', email: down.email })
    expect((await saveAccount(down.client, down.ledger)).error?.message).toMatch(/fetch failed/)
    expect((await saveAccount(up.client, up.ledger)).error).toBeNull()

    await fake.clearTrouble(id)
    // Nothing arrived while it was down.
    expect((await down.client.from('account').select('id').eq('ledger_id', down.ledger)).data).toEqual([])
    expect((await fake.requests({ email: down.email, path: '/rpc/save_account' })).map((r) => r.outcome)).toEqual(['offline'])
  })

  it('answers with a server error without doing the work', async () => {
    const { client, email, ledger } = await withLedger()
    await fake.trouble({ kind: 'error', email, method: 'POST', times: 1 })
    expect((await saveAccount(client, ledger)).status).toBe(500)
    await fake.trouble({ kind: 'error', email, status: 429, body: { message: 'slow down' }, times: 1 })
    expect(await saveAccount(client, ledger)).toMatchObject({ status: 429, error: { message: 'slow down' } })
    expect((await client.from('account').select('id').eq('ledger_id', ledger)).data).toEqual([])
  })

  it('holds a request until the trouble is cleared', async () => {
    const { client, email, ledger } = await withLedger()
    await fake.trouble({ kind: 'hold', email, path: '/rpc/' })
    let answered = false
    const saving = saveAccount(client, ledger).then((result) => {
      answered = true
      return result
    })
    await expect.poll(() => fake.requests({ email, path: '/rpc/save_account' })).toHaveLength(1)
    expect((await client.from('account').select('id').eq('ledger_id', ledger)).data).toEqual([])
    expect(answered).toBe(false)

    await fake.clearTrouble({ email })
    expect((await saving).data).toHaveProperty('account')
  })

  it('answers slowly', async () => {
    const { client, email, ledger } = await withLedger()
    await fake.trouble({ kind: 'slow', ms: 150, email, times: 1 })
    const started = performance.now()
    expect((await saveAccount(client, ledger)).error).toBeNull()
    expect(performance.now() - started).toBeGreaterThanOrEqual(140)
  })

  it('makes trouble for sign-in too', async () => {
    const client = clientFor()
    const email = newEmail()
    await fake.trouble({ kind: 'error', email, path: '/auth/v1/otp', times: 1 })
    expect((await client.auth.signInWithOtp({ email })).error?.status).toBe(500)
    expect(await fake.sentCode(email)).toBeNull()
    expect((await client.auth.signInWithOtp({ email })).error).toBeNull()
  })
})

describe('as a server', () => {
  let server: Awaited<ReturnType<typeof serveFakeSupabase>>
  beforeAll(async () => {
    server = await serveFakeSupabase(fake)
  })
  afterAll(() => server.close())

  it('works over HTTP, with the fake controlled from outside', async () => {
    const control = remoteControl(server.url)
    const client = clientFor(server.url, undefined)
    const email = newEmail()
    await client.auth.signInWithOtp({ email })
    await client.auth.verifyOtp({ email, token: (await control.sentCode(email))!, type: 'email' })
    const { data } = await client.rpc('ensure_ledger', { time_zone: 'UTC' })
    const ledger = (data as { ledger: { id: string } }).ledger.id

    await control.trouble({ kind: 'lose-reply', email, path: '/rpc/save_account', times: 1 })
    const args = { command_id: newId(), ledger_id: ledger, id: newId(), name: 'over the wire', type: 'cash' }
    expect((await client.rpc('save_account', args)).error?.message).toMatch(/fetch failed/)
    expect((await client.rpc('save_account', args)).data).toMatchObject({ account: { version: 1 } })
    expect((await control.requests({ email, path: '/rpc/save_account' })).map((r) => r.outcome)).toEqual(['lost', 200])
    await expect(control.trouble(null as never)).rejects.toThrow(/fake supabase: trouble failed/)
  })

  it('lets a page on another origin ask', async () => {
    const preflight = await fetch(`${server.url}/rest/v1/rpc/save_account`, {
      method: 'OPTIONS',
      headers: { origin: 'http://app.test', 'access-control-request-method': 'POST', 'access-control-request-headers': 'apikey,authorization,content-profile' },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://app.test')
    expect(preflight.headers.get('access-control-allow-headers')).toBe('apikey,authorization,content-profile')
    expect((await fetch(`${server.url}/health`)).ok).toBe(true)
  })
})
