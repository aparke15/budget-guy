import { startDatabase, type PGlite } from '@kit/testing'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { backUp, confirm, keysFor, ping, type Bucket, type Options, type Upload } from '../src/backup.ts'
import { addBudget, exportRuns, OLD_SECRET, SECRET, supabaseFetch, PROJECT_URL, type Call } from './supabase.ts'

const NIGHT = Date.parse('2026-12-15T07:17:00Z')
const DAILY = 'daily/2026-12-15.json'
const MONTHLY = 'monthly/2026-12.json'
const MiB = 1024 * 1024

let pg: PGlite
let mf: Miniflare
// Cloudflare's own simulator, so R2's rules about parts and unfinished uploads are theirs, not ours.
let r2: Awaited<ReturnType<Miniflare['getR2Bucket']>>
let bucket: Bucket
/** Every upload that was started, to see that none is left unfinished. */
let uploads: { key: string; ended: 'completed' | 'aborted' | null }[]
/** Set by a test to make R2 refuse something. */
let refuse: (step: 'create' | 'part' | 'complete', key: string) => boolean

beforeAll(async () => {
  pg = await startDatabase()
  await addBudget(pg)
  mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: 'export default {}', r2Buckets: ['BACKUPS'] }))
  r2 = await mf.getR2Bucket('BACKUPS')
})
afterAll(() => Promise.all([pg.close(), mf.dispose()]))

beforeEach(async () => {
  await r2.delete((await r2.list()).objects.map((o) => o.key))
  uploads = []
  refuse = () => false
  const guard = (step: Parameters<typeof refuse>[0], key: string) => {
    if (refuse(step, key)) throw new Error(`R2 refused to ${step} ${key}`)
  }
  bucket = {
    head: (key) => r2.head(key),
    get: (key, options) => r2.get(key, options),
    delete: (key) => r2.delete(key),
    async createMultipartUpload(key, options) {
      guard('create', key)
      const upload = await r2.createMultipartUpload(key, options)
      const record: (typeof uploads)[number] = { key, ended: null }
      uploads.push(record)
      return {
        async uploadPart(n, bytes) {
          guard('part', key)
          return upload.uploadPart(n, bytes)
        },
        async complete(parts) {
          guard('complete', key)
          const object = await upload.complete(parts)
          record.ended = 'completed'
          return object
        },
        async abort() {
          await upload.abort()
          record.ended ??= 'aborted'
        },
      } satisfies Upload
    },
  }
})

const settings = { SUPABASE_URL: PROJECT_URL, SUPABASE_SECRET_KEY: SECRET }
const run = (over: Partial<Options> = {}) => backUp({ bucket, settings, scheduledTime: NIGHT, fetch: supabaseFetch(pg), ...over })
const stored = async () => Object.fromEntries((await r2.list()).objects.map((o) => [o.key, o.size]))
const text = async (key: string) => (await r2.get(key))!.text()

/** What Supabase would answer right now. */
const exportText = async () => (await supabaseFetch(pg)(`${PROJECT_URL}/rest/v1/rpc/export_all`, { method: 'POST', headers: { apikey: SECRET, 'Content-Profile': 'budget' } })).text()
const answer = (body: string | ReadableStream | null, init: ResponseInit = {}): typeof fetch => async () => new Response(body, { headers: { 'content-type': 'application/json' }, ...init })
/** An answer that arrives in pieces and may then break off. */
const pieces = (chunks: string[], then: 'end' | 'break' | 'hang' = 'end', headers: Record<string, string> = {}): typeof fetch =>
  answer(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunks.shift()
        if (next !== undefined) controller.enqueue(new TextEncoder().encode(next))
        else if (then === 'end') controller.close()
        else if (then === 'break') controller.error(new Error('connection lost'))
        else return new Promise(() => {})
      },
    }),
    { headers: { 'content-type': 'application/json', ...headers } },
  )

/** A run that fails, with nothing stored and no upload left unfinished. */
async function expectNothingStored(over: Partial<Options>, message: RegExp) {
  await expect(run(over)).rejects.toThrow(message)
  expect(await stored()).toEqual({})
  expect(uploads.map((u) => u.ended)).not.toContain(null)
  expect(uploads.map((u) => u.ended)).not.toContain('completed')
}

describe('a good night', () => {
  it('stores what Supabase sent, byte for byte, as the daily and the monthly copy', async () => {
    let sent = ''
    const fetch: typeof globalThis.fetch = async (...args) => {
      const response = await supabaseFetch(pg)(...args)
      sent = await response.clone().text()
      return response
    }
    const outcome = await run({ fetch })
    expect(await text(DAILY)).toBe(sent)
    expect(await text(MONTHLY)).toBe(sent)
    expect(outcome).toEqual({ stored: [DAILY, MONTHLY], bytes: new TextEncoder().encode(sent).length, exportedAt: JSON.parse(sent).exported_at, schemaVersion: JSON.parse(sent).schema_version })
    // It holds the amount in full, and the payee that looks like the end of an export.
    expect(sent).toContain('"amount_cents": 10000000000000')
    expect(JSON.parse(sent).tables['budget.txn'].map((t: { payee: string }) => t.payee)).toContainEqual(expect.stringContaining('"schema_version": 1}'))
    expect((await r2.head(DAILY))!.httpMetadata).toEqual({ contentType: 'application/json' })
  })

  it('names copies by the night the cron was due, in UTC', () => {
    expect(keysFor(Date.parse('2027-01-01T00:00:00Z'))).toEqual(['daily/2027-01-01.json', 'monthly/2027-01.json'])
    expect(keysFor(Date.parse('2026-12-31T23:59:59Z'))).toEqual(['daily/2026-12-31.json', 'monthly/2026-12.json'])
  })

  it('keeps the first copy of a month as the monthly one', async () => {
    await run()
    const first = await text(MONTHLY)
    expect(await run({ scheduledTime: NIGHT + 86_400_000 })).toMatchObject({ stored: ['daily/2026-12-16.json'] })
    expect(Object.keys(await stored())).toEqual([DAILY, 'daily/2026-12-16.json', MONTHLY])
    expect(await text(MONTHLY)).toBe(first)
  })

  it('sends a budget bigger than one part in several, with nothing lost at the joins', async () => {
    const rows = Array.from({ length: 150_000 }, (_, i) => `{"id": ${i}, "memo": "${'é'.repeat(30)}"}`).join(', ')
    const big = `{"tables": {"budget.txn": [${rows}]}, "exported_at": "2026-12-15T07:17:00+00:00", "schema_version": 1}`
    const size = new TextEncoder().encode(big).length
    expect(size).toBeGreaterThan(11 * MiB)
    // In uneven pieces, so parts start and end in the middle of them.
    const chunks = Array.from({ length: Math.ceil(big.length / 70_001) }, (_, i) => big.slice(i * 70_001, (i + 1) * 70_001))
    await run({ fetch: pieces(chunks), partBytes: 5 * MiB })
    expect(await stored()).toEqual({ [DAILY]: size, [MONTHLY]: size })
    expect(await text(DAILY)).toBe(big)
  })

  it('takes an answer in pieces of any size', async () => {
    const whole = await exportText()
    await run({ fetch: pieces(whole.match(/.{1,7}/gsu)!) })
    expect(await text(DAILY)).toBe(whole)
  })

  it('takes a compressed answer, whose declared length is of the compressed bytes', async () => {
    const whole = await exportText()
    // Read as the Workers runtime hands it over: already decompressed, with the headers as sent.
    await run({ fetch: pieces([whole], 'end', { 'content-encoding': 'gzip', 'content-length': '512' }) })
    expect(await text(DAILY)).toBe(whole)
  })

  it('sends a new secret key as the API key only, and an old one as the bearer token too', async () => {
    const calls: Call[] = []
    await run({ fetch: supabaseFetch(pg, calls) })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: `${PROJECT_URL}/rest/v1/rpc/export_all`, method: 'POST', body: '{}', headers: { apikey: SECRET, 'content-profile': 'budget' } })
    expect(calls[0]!.headers).not.toHaveProperty('authorization')

    await run({ fetch: supabaseFetch(pg, calls), scheduledTime: NIGHT + 86_400_000, settings: { ...settings, SUPABASE_SECRET_KEY: OLD_SECRET } })
    expect(calls[1]!.headers).toMatchObject({ apikey: OLD_SECRET, authorization: `Bearer ${OLD_SECRET}` })
  })
})

describe('a run for a night that is already stored', () => {
  it(`doesn't ask Supabase again, on a retry or when the cron fires twice`, async () => {
    await run()
    const before = { copy: await text(DAILY), runs: await exportRuns(pg) }
    const calls: Call[] = []
    const { exported_at, schema_version } = JSON.parse(await text(DAILY))
    expect(await run({ fetch: supabaseFetch(pg, calls) })).toEqual({ stored: [], exportedAt: exported_at, schemaVersion: schema_version })
    expect(calls).toEqual([])
    expect({ copy: await text(DAILY), runs: await exportRuns(pg) }).toEqual(before)
  })

  it('leaves two whole copies when both runs start at once', async () => {
    const outcomes = await Promise.all([run(), run()])
    expect(outcomes.map((o) => o.stored)).toEqual([[DAILY, MONTHLY], [DAILY, MONTHLY]])
    for (const key of [DAILY, MONTHLY]) expect(Object.keys(JSON.parse(await text(key)))).toEqual(['tables', 'exported_at', 'schema_version'])
  })
})

describe('a failed run stores nothing', () => {
  it.each([
    ['a refused key', { settings: { ...settings, SUPABASE_SECRET_KEY: 'sb_secret_wrong' } }, /Supabase answered 401: \{"message":"Invalid API key"\}/],
    ['an error status', { fetch: answer('{"code":"57014","message":"canceling statement due to statement timeout"}', { status: 500 }) }, /Supabase answered 500: .*statement timeout/],
    ['an error with status 200', { fetch: answer('{"code":"57014","message":"canceling statement due to statement timeout"}') }, /isn't an export/],
    ['a page with status 200', { fetch: answer('<!DOCTYPE html><title>Web server is down</title>') }, /isn't an export/],
    ['null', { fetch: answer('null') }, /isn't an export/],
    ['an empty answer', { fetch: answer('') }, /answered with nothing/],
    ['no body at all', { fetch: answer(null) }, /answered with nothing/],
    ['an answer that only ends like an export', { fetch: answer('{"message": "no", "tables": []}, "exported_at": "2026-12-15T07:17:00+00:00", "schema_version": 1}') }, /isn't an export/],
    ['an export with the wrong end', { fetch: answer('{"tables": {}, "exported_at": "2026-12-15T07:17:00+00:00"}') }, /isn't a whole export/],
  ] as [string, Partial<Options>, RegExp][])('%s', async (_, over, message) => {
    await expectNothingStored(over, message)
  })

  it('an answer that stops partway, wherever it stops', async () => {
    const whole = await exportText()
    // After a row of export_log, and after the payee that looks like the end of an export: both
    // end just as a whole export does.
    const logRow = /"schema_version": \d+\}/.exec(whole)!
    const afterLogRow = logRow.index + logRow[0].length
    const afterPayee = whole.indexOf('\\"schema_version\\": 1}') + '\\"schema_version\\": 1}'.length
    expect(afterLogRow).toBeLessThan(whole.length)
    expect(whole.slice(0, afterPayee)).toMatch(/\\"exported_at\\": .*1\}$/)
    for (const cut of [1, 20, afterLogRow, afterPayee, whole.length - 1]) {
      await expectNothingStored({ fetch: pieces([whole.slice(0, cut)]) }, /isn't (an|a whole) export/)
    }
  })

  it('an answer shorter than the length it declared', async () => {
    const whole = await exportText()
    const length = String(new TextEncoder().encode(whole).length + 10)
    await expectNothingStored({ fetch: pieces([whole], 'end', { 'content-length': length }) }, new RegExp(`stopped after \\d+ of ${length} bytes`))
  })

  it('a connection that breaks partway, after parts have been sent', async () => {
    const filler = 'x'.repeat(6 * MiB)
    await expectNothingStored({ fetch: pieces(['{"tables": {"t": ["', filler, filler], 'break'), partBytes: 5 * MiB }, /connection lost/)
    expect(uploads).toHaveLength(2)
  })

  it('an answer that takes too long to start, or to finish', async () => {
    const never: typeof fetch = () => new Promise(() => {})
    await expectNothingStored({ fetch: never, timeoutMs: 50 }, /hadn't finished answering after 0.05 s/)
    await expectNothingStored({ fetch: pieces(['{"tables": {'], 'hang'), timeoutMs: 50 }, /hadn't finished answering after 0.05 s/)
  })

  it.each(['create', 'part', 'complete'] as const)('R2 refusing to %s the upload', async (step) => {
    refuse = (s) => s === step
    await expectNothingStored({}, new RegExp(`R2 refused to ${step} daily`))
  })

  it('R2 refusing to start the second upload, which leaves the first to be dropped', async () => {
    refuse = (step, key) => step === 'create' && key === MONTHLY
    await expectNothingStored({}, /R2 refused to create monthly/)
    expect(uploads).toEqual([{ key: DAILY, ended: 'aborted' }])
  })

  it('R2 storing a different number of bytes than were sent', async () => {
    const short: Bucket = {
      ...bucket,
      createMultipartUpload: async (key, options) => {
        const upload = await bucket.createMultipartUpload(key, options)
        return { ...upload, complete: async (parts) => ({ size: (await upload.complete(parts)).size - 1 }) }
      },
    }
    await expect(run({ bucket: short })).rejects.toThrow(/R2 stored \d+ bytes of daily\/2026-12-15\.json, not the \d+ that were sent/)
    expect(await stored()).toEqual({})
  })

  it('settings that are missing', async () => {
    await expectNothingStored({ settings: { ...settings, SUPABASE_SECRET_KEY: '' } }, /have to be set/)
  })
})

describe('after a failure', () => {
  it('the next run stores the copy', async () => {
    await expect(run({ fetch: answer('', { status: 503 }) })).rejects.toThrow(/503/)
    expect(await run()).toMatchObject({ stored: [DAILY, MONTHLY] })
  })

  it('the next run stores only what is missing, when R2 took the daily copy and refused the monthly', async () => {
    refuse = (step, key) => step === 'complete' && key === MONTHLY
    await expect(run()).rejects.toThrow(/R2 refused to complete monthly/)
    expect(Object.keys(await stored())).toEqual([DAILY])
    expect(uploads.map((u) => u.ended)).toEqual(['completed', 'aborted'])
    const daily = await text(DAILY)

    refuse = () => false
    expect(await run()).toMatchObject({ stored: [MONTHLY] })
    expect(await text(DAILY)).toBe(daily)
    expect(Object.keys(JSON.parse(await text(MONTHLY)))).toEqual(['tables', 'exported_at', 'schema_version'])
  })
})

describe('confirming', () => {
  const unconfirmed = async () => (await pg.query<{ n: number }>('select count(*)::int as n from budget.export_log where stored_at is null')).rows[0]!.n

  it('tells the database which export was stored, with either kind of key', async () => {
    const before = await unconfirmed()
    const first = await run()
    const second = await run({ scheduledTime: NIGHT + 86_400_000 })
    expect(await unconfirmed()).toBe(before + 2)
    await confirm(settings, first.exportedAt, supabaseFetch(pg))
    expect(await unconfirmed()).toBe(before + 1)
    await confirm({ ...settings, SUPABASE_SECRET_KEY: OLD_SECRET }, second.exportedAt, supabaseFetch(pg))
    expect(await unconfirmed()).toBe(before)
  })

  it('fails the run when the database does not know the export', async () => {
    await expect(confirm(settings, '2020-01-01T00:00:00+00:00', supabaseFetch(pg))).rejects.toThrow(/the copy is stored, but .* 400: .*no export was made/)
  })

  it('never takes a file that is not an export for one', async () => {
    for (const key of [DAILY, MONTHLY]) await r2.put(key, 'something else')
    await expect(run()).rejects.toThrow(/daily\/2026-12-15\.json is there, but it doesn't end like an export/)
  })
})

describe('the heartbeat', () => {
  it('fails the run when the monitor refuses it', async () => {
    const calls: string[] = []
    await ping('https://monitor.test/abc', async (url) => (calls.push(String(url)), new Response('OK')))
    expect(calls).toEqual(['https://monitor.test/abc'])
    await expect(ping('https://monitor.test/abc', async () => new Response('gone', { status: 404 }))).rejects.toThrow(/heartbeat answered 404/)
  })
})
