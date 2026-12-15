import { addUser, asService, asUser, rpc, type PGlite } from '@kit/testing'

export const PROJECT_URL = 'https://project.supabase.test'
export const SECRET = 'sb_secret_for_tests'
/** Shaped like the older service_role key, which is a JWT. */
export const OLD_SECRET = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJl'

/** Someone with a ledger, an account, a category and two transactions. Returns their login's id. */
export async function addBudget(pg: PGlite): Promise<string> {
  const user = await addUser(pg)
  const call = (fn: string, args: Record<string, unknown>) => asUser(pg, user, (tx) => rpc<Record<string, { id: string }>>(tx, `budget.${fn}`, { command_id: crypto.randomUUID(), ...args }))
  const ledger_id = (await asUser(pg, user, (tx) => rpc<{ ledger: { id: string } }>(tx, 'budget.ensure_ledger', { time_zone: 'America/New_York' }))).ledger.id
  const account_id = crypto.randomUUID()
  const category_id = crypto.randomUUID()
  await call('save_account', { ledger_id, id: account_id, name: 'checking', type: 'checking' })
  await call('save_category', { ledger_id, id: category_id, name: 'food', kind: 'expense' })
  const save = (amount_cents: number, payee: string) =>
    call('save_transaction', { ledger_id, id: crypto.randomUUID(), kind: 'standard', date: '2026-12-01', cleared: true, payee, lines: [{ id: crypto.randomUUID(), account_id, category_id, amount_cents }] })
  // A payee that reads like the end of an export.
  await save(-1999, `Café “Ünï”\n}, "exported_at": "2026-12-15T07:17:00+00:00", "schema_version": 1}`)
  // The largest amount the database takes.
  await save(10_000_000_000_000, 'windfall')
  return user
}

/** Every row of every table a backup holds, as the text Postgres prints, so nothing is rounded here. */
export async function everyRow(pg: PGlite): Promise<Record<string, string[]>> {
  const { rows: tables } = await pg.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'budget' or (schemaname, tablename) = ('public', 'profile') order by 1`,
  )
  const all: Record<string, string[]> = {}
  for (const { name } of tables) {
    all[name] = (await pg.query<{ row: string }>(`select to_jsonb(t)::text as row from ${name} t order by 1`)).rows.map((r) => r.row)
  }
  return all
}

export const exportRuns = async (pg: PGlite): Promise<number> => (await pg.query<{ n: number }>('select count(*)::int as n from budget.export_log')).rows[0]!.n

/** Loads a backup's text, as `psql` would send it: Postgres parses it, not JavaScript. */
export const restore = (pg: PGlite, text: string) => asService(pg, async (tx) => (await tx.query<{ counts: Record<string, number> }>('select budget.restore_all($1::text::jsonb) as counts', [text])).rows[0]!.counts)

export type Call = { url: string; method: string; headers: Record<string, string>; body: string }

/**
 * Supabase's REST API for the two functions, over a test database. It takes either kind of secret key
 * where Supabase takes it, and answers with the text Postgres returned.
 */
export function supabaseApi(pg: PGlite, calls: Call[] = []) {
  return async (request: Request): Promise<Response> => {
    const headers = Object.fromEntries(request.headers)
    calls.push({ url: request.url, method: request.method, headers, body: await request.text() })
    const refuse = (status: number, message: string) => Response.json({ message }, { status })

    const { apikey, authorization } = headers
    if (apikey === SECRET ? authorization !== undefined : apikey !== OLD_SECRET || authorization !== `Bearer ${OLD_SECRET}`) return refuse(401, 'Invalid API key')
    const [, name] = new RegExp(`^${PROJECT_URL}/rest/v1/rpc/(export_all|confirm_export)$`).exec(request.url) ?? []
    if (!name || request.method !== 'POST') return refuse(404, 'Not found')
    // Without this the API looks in `public`, where there is no such function.
    if (headers['content-profile'] !== 'budget') return refuse(404, 'Could not find the function in the schema cache')

    if (name === 'confirm_export') {
      try {
        await asService(pg, (tx) => rpc(tx, 'budget.confirm_export', JSON.parse(calls.at(-1)!.body)))
        return new Response(null, { status: 204 })
      } catch (error) {
        return refuse(400, String(error))
      }
    }
    const text = await asService(pg, async (tx) => (await tx.query<{ text: string }>('select budget.export_all()::text as text')).rows[0]!.text)
    return new Response(text, { headers: { 'content-type': 'application/json; charset=utf-8' } })
  }
}

/** The same, as the `fetch` the Worker's code is given. */
export const supabaseFetch = (pg: PGlite, calls?: Call[]): typeof fetch => {
  const api = supabaseApi(pg, calls)
  return (input, init) => api(new Request(input, init))
}
