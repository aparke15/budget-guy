import type { Page } from '@playwright/test'
import { FAKE_ANON_KEY } from '@kit/testing/control'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'

import { SUPABASE_URL } from './addresses.ts'
import { expect, test as base } from './fixtures.ts'

/*
 * The fake Supabase, used from a real browser by the real supabase-js. The app doesn't talk to
 * Supabase yet, so a blank page on a site of its own stands in for it: these show that a browser
 * will let the app reach the fake, and that the fixtures' person and trouble work from a page.
 * Once the app's own tests cover that, these can go.
 */

const library = readFileSync(createRequire(import.meta.url).resolve('@supabase/supabase-js/dist/umd/supabase.js'))

const test = base.extend({
  // A real server and not a page made up by Playwright: Chromium only lets a page that came from
  // this machine talk to another server on this machine.
  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's needs from this pattern
  baseURL: async ({}, provide) => {
    const server = createServer((request, response) => {
      const script = request.url === '/supabase.js'
      response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html' })
      response.end(script ? library : '<!doctype html><title>blank</title><script src="/supabase.js"></script>')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    await provide(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
    server.closeAllConnections()
    server.close()
  },
})

type Outcome = { data: unknown; error: { message: string } | null; status?: number }
type Client = {
  auth: { getUser(): Promise<{ data: { user: { email: string } | null } }>; signInWithOtp(a: object): Promise<Outcome>; verifyOtp(a: object): Promise<Outcome> }
  rpc(fn: string, args: object): Promise<Outcome>
  from(table: string): { select(columns: string): { eq(column: string, value: string): Promise<Outcome> } }
}
declare const supabase: { createClient(url: string, key: string, options: object): Client }

/** A page with supabase-js and nothing else, and a client on it as the app would make one. */
async function openBlankPage(page: Page) {
  await page.goto('/')
  await page.evaluate(([url, key]) => Object.assign(window, { client: supabase.createClient(url!, key!, { db: { schema: 'budget' } }) }), [SUPABASE_URL, FAKE_ANON_KEY])
}
declare const client: Client

test('a test starts with its person signed in', async ({ page, person }) => {
  await openBlankPage(page)
  expect(await page.evaluate(async () => (await client.auth.getUser()).data.user?.email)).toBe(person.email)

  const ledger = await page.evaluate(async () => (await client.rpc('ensure_ledger', { time_zone: 'UTC' })).data as { ledger: { id: string } })
  expect(ledger.ledger.id).toMatch(/^[0-9a-f-]{36}$/)
})

test.describe('signed out', () => {
  test.use({ signedIn: false })

  test('a page signs in with the code from the email', async ({ page, person, problems }) => {
    // The browser logs every request that's refused, and the first one here is.
    problems.expectSome()
    await openBlankPage(page)
    expect(await page.evaluate(async () => (await client.auth.getUser()).data.user)).toBeNull()
    expect(await page.evaluate(async () => (await client.from('account').select('*').eq('id', crypto.randomUUID())).status)).toBe(401)

    await page.evaluate((email) => client.auth.signInWithOtp({ email }), person.email)
    const code = await person.sentCode()
    const signedIn = await page.evaluate(([email, token]) => client.auth.verifyOtp({ email, token, type: 'email' }), [person.email, code])
    expect(signedIn.error).toBeNull()
    expect(await page.evaluate(async () => (await client.auth.getUser()).data.user?.email)).toBe(person.email)
  })
})

test('a command whose reply is lost was still done, and the resend gets the first answer', async ({ page, person, problems }) => {
  // The browser logs the dropped connection.
  problems.expectSome()
  await openBlankPage(page)
  const ledger = await page.evaluate(async () => ((await client.rpc('ensure_ledger', { time_zone: 'UTC' })).data as { ledger: { id: string } }).ledger.id)
  const args = { command_id: crypto.randomUUID(), ledger_id: ledger, id: crypto.randomUUID(), name: 'checking', type: 'checking' }
  const save = () => page.evaluate(async (args) => client.rpc('save_account', args), args)

  await person.trouble({ kind: 'lose-reply', path: '/rpc/save_account', times: 1 })
  const lost = await save()
  expect(lost.data).toBeNull()
  expect(lost.error).not.toBeNull()

  expect((await save()).data).toMatchObject({ account: { id: args.id, version: 1 } })
  expect((await person.requests('/rpc/save_account')).map((request) => request.outcome)).toEqual(['lost', 200])
  const accounts = await page.evaluate(async (ledger) => (await client.from('account').select('name').eq('ledger_id', ledger)).data, ledger)
  expect(accounts).toEqual([{ name: 'checking' }])
})

test("one person's trouble is not another's", async ({ page, person, fake, problems }) => {
  problems.expectSome()
  await openBlankPage(page)
  const other = await fake.signIn(`other-${person.email}`)
  await person.trouble({ kind: 'error', status: 503 })
  expect(await page.evaluate(async () => (await client.rpc('ensure_ledger', { time_zone: 'UTC' })).status)).toBe(503)

  const response = await page.request.post(`${SUPABASE_URL}/rest/v1/rpc/ensure_ledger`, {
    headers: { apikey: FAKE_ANON_KEY, authorization: `Bearer ${other.access_token}`, 'content-profile': 'budget' },
    data: { time_zone: 'UTC' },
  })
  expect(response.status()).toBe(200)
})
