import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { fileURLToPath } from 'node:url'

import { addUser, startDatabase, type PGlite } from '@kit/testing'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'

import { addBudget, everyRow, restore, SECRET, supabaseApi, PROJECT_URL } from './supabase.ts'

// The Worker itself, in the runtime Cloudflare runs it in, with a real export from a test database.
// Only Supabase's API and the monitor are stand-ins, and the bucket is Cloudflare's simulator.

const HEARTBEAT = 'https://monitor.test/ping/abc'
const night = { cron: '17 7,10 * * *', scheduledTime: new Date('2026-11-30T07:17:00Z') }

let source: PGlite
let user: string
let mf: Miniflare
let worker: Awaited<ReturnType<Miniflare['getWorker']>>
let bucket: Awaited<ReturnType<Miniflare['getR2Bucket']>>
let sent: string
let pings: number
/** Set by a test to answer for Supabase. */
let supabase: ((request: Request) => Promise<Response>) | undefined

const moduleFrom = (path: string) => ({ type: 'ESModule' as const, path, contents: stripTypeScriptTypes(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')) })

beforeAll(async () => {
  source = await startDatabase()
  user = await addBudget(source)
  const api = supabaseApi(source)
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: [moduleFrom('src/index.ts'), moduleFrom('src/backup.ts')],
      modulesRoot: fileURLToPath(new URL('..', import.meta.url)),
      compatibilityDate: '2026-12-01',
      r2Buckets: ['BACKUPS'],
      bindings: { SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET, HEARTBEAT_URL: HEARTBEAT },
      // Everything the Worker fetches comes here.
      async outboundService(request: Request) {
        if (request.url === HEARTBEAT) return (pings++, new Response('OK'))
        if (supabase) return supabase(request)
        const response = await api(request)
        if (response.ok && request.url.endsWith('/export_all')) sent = await response.clone().text()
        // Compressed on the way, as an API behind a CDN may send it. Miniflare does the compressing.
        if (response.body) response.headers.set('content-encoding', 'gzip')
        return response
      },
    }),
  )
  worker = await mf.getWorker()
  bucket = await mf.getR2Bucket('BACKUPS')
})
afterAll(() => Promise.all([source.close(), mf.dispose()]))

beforeEach(async () => {
  await bucket.delete((await bucket.list()).objects.map((o) => o.key))
  pings = 0
  supabase = undefined
})

it('stores a backup that restores to the same budget', async () => {
  expect(await worker.scheduled(night)).toMatchObject({ outcome: 'ok' })
  expect((await bucket.list()).objects.map((o) => o.key)).toEqual(['daily/2026-11-30.json', 'monthly/2026-11.json'])
  const copy = await (await bucket.get('daily/2026-11-30.json'))!.text()
  expect(copy).toBe(sent)
  expect(pings).toBe(1)

  const target = await startDatabase()
  await addUser(target, user)
  const counts = await restore(target, copy)
  // The export ran inside the source, so its own row in export_log is in the copy too. But the copy
  // was made before anyone could know that it would be stored.
  const rows = await everyRow(source)
  expect(rows['budget.export_log']).toEqual([expect.stringMatching(/"stored_at": "\d{4}-/)])
  rows['budget.export_log'] = rows['budget.export_log']!.map((row) => row.replace(/"stored_at": "[^"]+"/, '"stored_at": null'))
  expect(await everyRow(target)).toEqual(rows)
  expect(counts).toEqual(Object.fromEntries(Object.entries(rows).map(([name, r]) => [name, r.length])))
  expect(rows['budget.txn_line']).toHaveLength(2)
  await target.close()
})

it('does nothing more on the second run of a night, and still reports in', async () => {
  await worker.scheduled(night)
  const first = (await bucket.head('daily/2026-11-30.json'))!.uploaded
  const asked: string[] = []
  supabase = async (request) => (asked.push(new URL(request.url).pathname), new Response(null, { status: 204 }))
  expect(await worker.scheduled(night)).toMatchObject({ outcome: 'ok' })
  expect((await bucket.head('daily/2026-11-30.json'))!.uploaded).toEqual(first)
  // It only says again that the copy is there.
  expect(asked).toEqual(['/rest/v1/rpc/confirm_export'])
  expect(pings).toBe(2)
})

it('keeps a copy it could not confirm, and confirms it on the second run', async () => {
  const api = supabaseApi(source)
  const lastRun = async () => (await source.query<{ stored_at: Date | null }>('select stored_at from budget.export_log order by exported_at desc limit 1')).rows[0]!
  supabase = async (request) => (request.url.endsWith('/confirm_export') ? new Response('busy', { status: 503 }) : api(request))
  expect(await worker.scheduled(night)).toMatchObject({ outcome: 'exception' })
  expect((await bucket.list()).objects).toHaveLength(2)
  expect(await lastRun()).toEqual({ stored_at: null })
  expect(pings).toBe(0)

  supabase = undefined
  expect(await worker.scheduled(night)).toMatchObject({ outcome: 'ok' })
  expect((await lastRun()).stored_at).toBeInstanceOf(Date)
  expect(pings).toBe(1)
})

it.each([
  ['an error', async () => Response.json({ message: 'canceling statement due to statement timeout' }, { status: 500 })],
  ['an answer that stops partway', async () => new Response(sent.slice(0, sent.length - 1), { headers: { 'content-type': 'application/json' } })],
  [
    'a connection that drops',
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(sent.slice(0, 100)))
            controller.error(new Error('dropped'))
          },
        }),
      ),
  ],
])('marks the run as failed after %s, with nothing stored and no heartbeat', async (_, answer) => {
  supabase = answer
  expect(await worker.scheduled(night)).toMatchObject({ outcome: 'exception' })
  expect((await bucket.list()).objects).toEqual([])
  expect(pings).toBe(0)
})

it('has no address: no fetch handler, and no workers.dev or preview URL', async () => {
  await expect(worker.fetch('https://anything.test/')).rejects.toThrow(/does not export a fetch\(\) function/)
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''))
  expect(config).toMatchObject({ workers_dev: false, preview_urls: false })
  expect(config).not.toHaveProperty('routes')
  expect(config).not.toHaveProperty('route')
})
