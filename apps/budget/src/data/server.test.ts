import { createClient, type Session } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import { supabaseServer, Trouble } from './server.ts'

const ME = '00000000-0000-4000-8000-000000000001'
const LEDGER = '00000000-0000-4000-8000-00000000000a'

/** The real client library with a network that answers as told. */
function connect(answer: (url: URL, init: RequestInit) => Response | Promise<Response>, session: unknown = { user: { id: ME }, access_token: 'my-token' }) {
  const requests: { url: URL; method: string; headers: Headers; body: unknown }[] = []
  const client = createClient('https://project.example.test', 'public-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init = {}) => {
        const url = new URL(String(input))
        requests.push({ url, method: init.method ?? 'GET', headers: new Headers(init.headers), body: init.body && JSON.parse(String(init.body)) })
        return answer(url, init)
      },
    },
  })
  const getSession = vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: session as Session }, error: null })
  return { server: supabaseServer(client, ME), requests, getSession }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const kind = (request: Promise<unknown>) =>
  request.then(
    () => 'answered',
    (error: unknown) => (error instanceof Trouble ? error.kind : error),
  )

it('sends commands to the budget schema as the person signed in', async () => {
  const { server, requests } = connect(() => json({ account: { id: 'a' } }))
  expect(await server.command('save_account', { command_id: 'c', name: 'checking' })).toEqual({ account: { id: 'a' } })
  const [request] = requests
  expect(request).toMatchObject({ method: 'POST', body: { command_id: 'c', name: 'checking' } })
  expect(request!.url.pathname).toBe('/rest/v1/rpc/save_account')
  expect(request!.headers.get('content-profile')).toBe('budget')
  expect(request!.headers.get('authorization')).toBe('Bearer my-token')
})

it('reads a page of a register, then its transactions', async () => {
  const { server, requests } = connect((url) =>
    url.pathname.endsWith('/account_register')
      ? json([
          { txn_id: 't2', amount_cents: -5, balance_cents: 10, position: 2 },
          { txn_id: 'gone', amount_cents: 15, balance_cents: 15, position: 1 },
        ])
      : json([{ id: 't2', payee: 'coffee', txn_line: [{ id: 'l' }] }]),
  )
  expect(await server.register('acc', 40)).toEqual([
    { amount_cents: -5, balance_cents: 10, position: 2, transaction: { id: 't2', payee: 'coffee', lines: [{ id: 'l' }] } },
  ])
  expect(requests.map(({ url }) => Object.fromEntries(url.searchParams))).toEqual([
    { select: 'txn_id,amount_cents,balance_cents,position', account_id: 'eq.acc', position: 'lt.40', order: 'position.desc', limit: '100' },
    { select: '*,txn_line(*)', id: 'in.(t2,gone)' },
  ])
  expect(requests[0]!.headers.get('accept-profile')).toBe('budget')
})

it("reads every account's latest transactions", async () => {
  const { server, requests } = connect(() => json([{ id: 't', payee: 'coffee', txn_line: [{ id: 'l' }] }]))
  expect(await server.latest(LEDGER, '2027-01-14')).toEqual([{ id: 't', payee: 'coffee', lines: [{ id: 'l' }] }])
  expect(requests[0]!.url.pathname).toBe('/rest/v1/txn')
  expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({
    ...{ select: '*,txn_line(*)', ledger_id: `eq.${LEDGER}`, deleted_at: 'is.null', date: 'lte.2027-01-14' },
    ...{ order: 'date.desc,id.desc', limit: '50' },
  })
})

it('reads what is pending, the latest first', async () => {
  const { server, requests } = connect(() => json([]))
  await server.pending(LEDGER, '2027-01-14')
  expect(requests[0]).toMatchObject({ method: 'POST', body: { from_date: '-infinity', to_date: '2027-01-14' } })
  expect(requests[0]!.url.pathname).toBe('/rest/v1/rpc/pending_occurrences')
  expect(Object.fromEntries(requests[0]!.url.searchParams)).toEqual({ ledger_id: `eq.${LEDGER}`, order: 'occurrence_date.desc', limit: '500' })
})

it("reads a month's plan and what happened in it", async () => {
  const { server, requests } = connect(() => json([]))
  await server.plan(LEDGER, '2026-12-01')
  await server.actuals(LEDGER, '2026-12-01')
  const [plan, actuals] = requests
  expect(plan!.url.pathname).toBe('/rest/v1/plan')
  expect(Object.fromEntries(plan!.url.searchParams)).toEqual({ select: '*', ledger_id: `eq.${LEDGER}`, month: 'eq.2026-12-01' })
  expect(actuals).toMatchObject({ method: 'POST', body: { month: '2026-12-01' } })
  expect(actuals!.url.pathname).toBe('/rest/v1/rpc/plan_vs_actual')
  expect(Object.fromEntries(actuals!.url.searchParams)).toEqual({ ledger_id: `eq.${LEDGER}` })
})

it("never sends one person's changes as someone else, or as nobody", async () => {
  for (const session of [null, { user: { id: 'someone else' }, access_token: 'their-token' }]) {
    const { server, requests } = connect(() => json({}), session)
    expect(await kind(server.command('save_account', {}))).toBe('signed-out')
    expect(requests).toEqual([])
  }
})

it('tells apart what is worth trying again', async () => {
  const answers: [string, () => Response | Promise<Response>][] = [
    ['unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['unreachable', () => json({ message: 'try later' }, 503)],
    ['unreachable', () => json({ message: 'slow down' }, 429)],
    // An app that is newer than the database.
    ['unreachable', () => json({ code: 'PGRST202', message: 'no such function' }, 404)],
    ['unreachable', () => json({ code: 'PGRST106', message: 'no such schema' }, 406)],
    ['signed-out', () => json({ code: 'PGRST303', message: 'JWT expired' }, 401)],
    ['signed-out', () => json({ code: '42501', message: 'sign in first.' }, 403)],
    ['broken', () => json({ code: '22P02', message: 'not a uuid' }, 400)],
  ]
  for (const [expected, answer] of answers) expect(await kind(connect(answer).server.command('save_account', {}))).toBe(expected)
})

it("doesn't take being offline with an old token for being signed out", async () => {
  const { server, getSession } = connect(() => json({}))
  const error = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError' })
  getSession.mockResolvedValue({ data: { session: null }, error } as never)
  expect(await kind(server.accounts(LEDGER))).toBe('unreachable')
})

it('gives up on an answer that takes too long', async () => {
  const abort = new AbortController()
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(abort.signal)
  const { server } = connect(() => new Promise(() => undefined))
  const answer = kind(server.command('save_account', {}))
  abort.abort()
  expect(await answer).toBe('unreachable')
  vi.restoreAllMocks()
})
