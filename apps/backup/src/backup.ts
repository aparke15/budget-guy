/*
 * The nightly backup: asks Supabase for budget.export_all() and stores the answer in R2, byte for
 * byte. The answer is never parsed, so amounts can't change on the way.
 *
 * It goes up as a multipart upload, cut into parts as it arrives. Memory stays at one part however
 * big the budget gets, and R2 shows nothing under the key until the upload is completed, which
 * happens only once the answer has passed `check`.
 */

/** What this uses of an R2 bucket. The real binding fits it. */
export type Bucket = {
  head(key: string): Promise<object | null>
  get(key: string, options: { range: { suffix: number } }): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>
  createMultipartUpload(key: string, options?: { httpMetadata?: { contentType?: string } }): Promise<Upload>
  delete(key: string): Promise<void>
}
export type Upload = {
  uploadPart(partNumber: number, value: Uint8Array): Promise<Part>
  complete(parts: Part[]): Promise<{ size: number }>
  abort(): Promise<void>
}
type Part = { partNumber: number; etag: string }

export type Settings = {
  /** https://<project>.supabase.co */
  SUPABASE_URL: string
  /** An sb_secret_ key, or the older service_role one. */
  SUPABASE_SECRET_KEY: string
}

export type Options = {
  bucket: Bucket
  settings: Settings
  /** When the cron was due, which names the copy: a second run for the same night finds it there. */
  scheduledTime: number
  fetch?: typeof fetch
  timeoutMs?: number
  /** R2 wants every part but the last to be the same size, and at least 5 MiB. */
  partBytes?: number
}

/** `stored` is empty when the night's copy was already there. The rest is about the copy either way. */
export type Outcome = { stored: string[]; bytes?: number } & Envelope
type Envelope = { exportedAt: string; schemaVersion: number }

/** The keys for one night. Each prefix has its own lifecycle rule, so R2 does the deleting. */
export function keysFor(scheduledTime: number): string[] {
  const day = new Date(scheduledTime).toISOString().slice(0, 10)
  return [`daily/${day}.json`, `monthly/${day.slice(0, 7)}.json`]
}

/**
 * Stores tonight's copy, and this month's if there isn't one yet. Throws if anything goes wrong,
 * and then the bucket is as it was.
 */
export async function backUp({ bucket, settings, scheduledTime, fetch = globalThis.fetch, timeoutMs = 5 * 60_000, partBytes = 8 * 1024 * 1024 }: Options): Promise<Outcome> {
  if (!settings.SUPABASE_URL || !settings.SUPABASE_SECRET_KEY) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY have to be set')

  // Nothing to do on a retry, or when the cron fires twice. Not asking also keeps export_log honest.
  const missing: string[] = []
  for (const key of keysFor(scheduledTime)) if (!(await bucket.head(key))) missing.push(key)
  if (missing.length === 0) return { stored: [], ...(await envelopeOf(bucket, keysFor(scheduledTime)[0]!)) }

  const signal = AbortSignal.timeout(timeoutMs)
  const late = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error(`Supabase hadn't finished answering after ${timeoutMs / 1000} s`)), { once: true })
  })
  late.catch(() => {})
  const inTime = <T>(work: Promise<T>) => Promise.race([work, late])

  const response = await inTime(fetch(...callTo(settings, 'export_all', {}, signal)))
  if (!response.ok) throw new Error(`Supabase answered ${response.status}: ${(await inTime(response.text())).slice(0, 300)}`)
  if (!response.body) throw new Error('Supabase answered with nothing')

  const uploads: Upload[] = []
  const parts: Part[][] = missing.map(() => [])
  const send = async (bytes: Uint8Array) => {
    const sent = await Promise.all(uploads.map((upload) => upload.uploadPart(parts[0]!.length + 1, bytes)))
    sent.forEach((part, i) => parts[i]!.push(part))
  }

  const reader = response.body.getReader()
  try {
    for (const name of missing) uploads.push(await bucket.createMultipartUpload(name, { httpMetadata: { contentType: 'application/json' } }))
    const part = new Uint8Array(partBytes)
    let filled = 0
    let total = 0
    let head = new Uint8Array(0)
    let tail = new Uint8Array(0)
    for (;;) {
      const { done, value } = await inTime(reader.read())
      if (done) break
      total += value.length
      if (head.length < EDGE) head = join(head, value).slice(0, EDGE)
      tail = value.length >= EDGE ? value.slice(-EDGE) : join(tail, value).slice(-EDGE)
      for (let taken = 0; taken < value.length; ) {
        // A full part waits here until more arrives, so the last one is never sent before the check.
        if (filled === partBytes) {
          await send(part)
          filled = 0
        }
        const n = Math.min(partBytes - filled, value.length - taken)
        part.set(value.subarray(taken, taken + n), filled)
        filled += n
        taken += n
      }
    }

    const envelope = check(head, tail, total, response.headers)
    await send(part.subarray(0, filled))
    for (const [i, upload] of uploads.entries()) {
      const stored = await upload.complete(parts[i]!)
      if (stored.size !== total) {
        await bucket.delete(missing[i]!)
        throw new Error(`R2 stored ${stored.size} bytes of ${missing[i]}, not the ${total} that were sent`)
      }
    }
    return { stored: missing, bytes: total, ...envelope }
  } catch (error) {
    void reader.cancel().catch(() => {})
    // Aborting one that was completed fails, and that's fine: it is a good copy.
    await Promise.allSettled(uploads.map((upload) => upload.abort()))
    throw error
  }
}

/** One call to a function in the budget schema, as arguments for `fetch`. */
function callTo({ SUPABASE_URL, SUPABASE_SECRET_KEY: key }: Settings, name: string, args: object, signal: AbortSignal): [URL, RequestInit] {
  const headers: Record<string, string> = { apikey: key, 'Content-Profile': 'budget', 'Content-Type': 'application/json', Accept: 'application/json' }
  // The older key is a JWT, and PostgREST reads it from here. An sb_secret_ key is refused here.
  if (!key.startsWith('sb_')) headers.Authorization = `Bearer ${key}`
  return [new URL(`/rest/v1/rpc/${name}`, SUPABASE_URL), { method: 'POST', headers, body: JSON.stringify(args), signal }]
}

/**
 * Tells the database that the export made at `exportedAt` is stored. The app's "last backup" goes by
 * this. Safe to repeat.
 */
export async function confirm(settings: Settings, exportedAt: string, fetch: typeof globalThis.fetch = globalThis.fetch): Promise<void> {
  const response = await fetch(...callTo(settings, 'confirm_export', { exported_at: exportedAt }, AbortSignal.timeout(30_000)))
  if (!response.ok) throw new Error(`the copy is stored, but Supabase couldn't record that. it answered ${response.status}: ${(await response.text()).slice(0, 300)}`)
}

const EDGE = 256

// jsonb puts shorter keys first, so an export starts with its tables and ends with the other two.
const START = /^\s*\{\s*"tables"\s*:\s*\{/
const END = /\}\s*,\s*"exported_at"\s*:\s*"([^"\\]+)"\s*,\s*"schema_version"\s*:\s*(\d+)\s*\}\s*$/

/**
 * Tells a whole export from an error page, an empty answer or one that stopped partway, from its
 * two ends and its length. The end can't be found earlier in the answer: inside a string its quotes
 * would be escaped, and no row has those two keys straight after a nested object.
 *
 * It can't tell that the middle is intact, or that what Postgres sent was right. Only a restore can.
 */
function check(head: Uint8Array, tail: Uint8Array, total: number, headers: Headers): Envelope {
  if (total === 0) throw new Error('Supabase answered with nothing')
  // A compressed answer's length is of the compressed bytes, and the runtime checks that one.
  const declared = headers.get('content-length')
  if (declared !== null && !headers.get('content-encoding') && Number(declared) !== total) {
    throw new Error(`the answer stopped after ${total} of ${declared} bytes`)
  }
  const text = new TextDecoder()
  if (!START.test(text.decode(head))) throw new Error(`the answer isn't an export: it has no tables at the start`)
  const end = END.exec(text.decode(tail))
  if (!end) throw new Error(`the answer isn't a whole export: after ${total} bytes it doesn't end with exported_at and schema_version`)
  return { exportedAt: end[1]!, schemaVersion: Number(end[2]) }
}

/** When a stored copy was exported, and its schema version. It passed `check` before it was stored. */
async function envelopeOf(bucket: Bucket, key: string): Promise<Envelope> {
  const tail = await (await bucket.get(key, { range: { suffix: EDGE } }))?.arrayBuffer()
  const end = tail && END.exec(new TextDecoder().decode(tail))
  if (!end) throw new Error(`${key} is there, but it doesn't end like an export`)
  return { exportedAt: end[1]!, schemaVersion: Number(end[2]) }
}

function join(a: Uint8Array, b: Uint8Array): Uint8Array {
  const both = new Uint8Array(a.length + b.length)
  both.set(a)
  both.set(b, a.length)
  return both
}

/** Tells a monitor that last night's copy is there. The monitor raises the alarm when this stops. */
export async function ping(url: string, fetch: typeof globalThis.fetch = globalThis.fetch): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`the heartbeat answered ${response.status}`)
}
