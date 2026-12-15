/*
 * The data half of the fake Supabase: the part of PostgREST the app uses. Commands and functions
 * are `POST /rest/v1/rpc/<name>`, and reads are `GET /rest/v1/<table or view>`.
 *
 * Postgres writes the JSON, as it does for PostgREST, so dates, big numbers and nulls come out the
 * way the app will see them from a real project. Filter values go into the SQL as quoted literals
 * for the same reason: Postgres then reads `id=eq.5` as whatever type the column has.
 *
 * Anything not handled here is refused with a 501 that says what was asked. Add it then, rather
 * than let a query run without a filter the app was counting on.
 */
import { asAnon, asService, asUser, type PGlite, type Transaction } from './database.ts'

/** One request, with its body already read. */
export type Call = { method: string; url: URL; headers: Headers; body: string }

/** Who a request runs as. */
export type Caller = { role: 'anon' } | { role: 'service_role' } | { role: 'authenticated'; userId: string }

/** The request asked for something the fake doesn't do. */
export class Unsupported extends Error {
  constructor(what: string) {
    super(`the fake supabase doesn't support ${what}. add it in packages/testing/src/fake-supabase-*.ts if the app needs it.`)
  }
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } })

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/
const identifier = (name: string, what: string): string => {
  if (!IDENTIFIER.test(name)) throw new Unsupported(`${what} "${name}": only plain lowercase names`)
  return `"${name}"`
}
// Safe because Postgres reads backslashes in a quoted literal as plain characters (standard_conforming_strings).
const literal = (value: string): string => {
  if (value.includes('\0')) throw new Unsupported('a null character in a value')
  return `'${value.replaceAll("'", "''")}'`
}

const COMPARISONS: Record<string, string> = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }

/** `a,"b,c",d` to its parts, as PostgREST reads the inside of `in.(...)`. */
function listItems(list: string): string[] {
  const items: string[] = []
  for (const [, quoted, plain] of list.matchAll(/"((?:[^"\\]|\\.)*)"(?:,|$)|([^,]*)(?:,|$)/g)) {
    if (quoted !== undefined) items.push(quoted.replaceAll(/\\(.)/g, '$1'))
    else if (plain !== undefined && (plain !== '' || items.length === 0)) items.push(plain)
    if (items.length > 1000) throw new Unsupported('more than 1000 values in a list')
  }
  return items
}

function condition(column: string, filter: string): string {
  const dot = filter.indexOf('.')
  if (dot < 0) throw new Unsupported(`the filter ${column}=${filter}`)
  const [operator, value] = [filter.slice(0, dot), filter.slice(dot + 1)]
  const name = identifier(column, 'the filter column')
  const comparison = COMPARISONS[operator]
  if (comparison) return `${name} ${comparison} ${literal(value)}`
  if (operator === 'is' && ['null', 'true', 'false'].includes(value)) return `${name} is ${value}`
  const list = operator === 'in' ? /^\((.*)\)$/s.exec(value)?.[1] : undefined
  if (list === '') return 'false'
  if (list !== undefined) return `${name} in (${listItems(list).map(literal).join(', ')})`
  throw new Unsupported(`the filter ${column}=${filter}`)
}

function ordering(order: string): string {
  return order
    .split(',')
    .map((part) => {
      const [column = '', ...words] = part.split('.')
      const allowed = ['asc', 'desc', 'nullsfirst', 'nullslast']
      const unknown = words.find((word) => !allowed.includes(word))
      if (unknown) throw new Unsupported(`ordering by ${part}`)
      return [identifier(column, 'the order column'), ...words.map((word) => word.replace('nulls', 'nulls '))].join(' ')
    })
    .join(', ')
}

const wholeNumber = (value: string, what: string): number => {
  if (!/^\d+$/.test(value)) throw new Unsupported(`${what}=${value}`)
  return Number(value)
}

/** A reply in PostgREST's own words, for the errors the app tells apart by code. */
class Refused extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

const columnList = (columns: string, what: string): string =>
  columns
    .split(',')
    .map((column) => (column.trim() === '*' ? '*' : identifier(column.trim(), what)))
    .join(', ')

/**
 * `txn_line(*)` in a select: each row gets a `txn_line` list of the rows that point at it. Only
 * that direction, and only when one foreign key joins the two tables.
 */
async function embedded(pg: PGlite, schemaName: string, parent: string, child: string, columns: string): Promise<string> {
  identifier(child, 'the embedded table')
  const { rows: keys } = await pg.query<{ ours: string[]; theirs: string[] }>(
    `select array(select a.attname::text from unnest(c.conkey) with ordinality k (attnum, n) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum order by n) as theirs,
       array(select a.attname::text from unnest(c.confkey) with ordinality k (attnum, n) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum order by n) as ours
     from pg_constraint c
     where c.contype = 'f' and c.conrelid = to_regclass(format('%I.%I', $1::text, $3::text)) and c.confrelid = to_regclass(format('%I.%I', $1::text, $2::text))`,
    [schemaName, parent, child],
  )
  const [key, another] = keys
  if (!key) {
    const reverse = await pg.query(
      `select from pg_constraint c where c.contype = 'f' and c.confrelid = to_regclass(format('%I.%I', $1::text, $3::text)) and c.conrelid = to_regclass(format('%I.%I', $1::text, $2::text))`,
      [schemaName, parent, child],
    )
    if (reverse.rows.length) throw new Unsupported(`embedding ${child} in ${parent}: only rows that point at ${parent} can be embedded`)
    throw new Refused(400, 'PGRST200', `Could not find a relationship between '${parent}' and '${child}' in the schema cache`)
  }
  if (another) throw new Refused(300, 'PGRST201', `Could not embed because more than one relationship was found for '${parent}' and '${child}'`)
  const joined = key.theirs.map((column, i) => `c."${column}" = "${schemaName}"."${parent}"."${key.ours[i]}"`).join(' and ')
  return `coalesce((select json_agg(e) from (select ${columnList(columns, 'the embedded column')} from "${schemaName}"."${child}" c where ${joined}) e), '[]'::json) as "${child}"`
}

/** A request's filters, order and limit, to go after a `from`. `select` is left to whoever asks. */
function clauses(params: URLSearchParams): string {
  const where: string[] = []
  let tail = ''
  let limit = ''
  for (const [key, value] of params) {
    if (key === 'select') continue
    else if (key === 'order') tail = ` order by ${ordering(value)}`
    else if (key === 'limit') limit += ` limit ${wholeNumber(value, 'limit')}`
    else if (key === 'offset') limit += ` offset ${wholeNumber(value, 'offset')}`
    else where.push(condition(key, value))
  }
  return `${where.length ? ` where ${where.join(' and ')}` : ''}${tail}${limit}`
}

/** The SQL for `GET /rest/v1/<relation>?select=...&<column>=<filter>&order=...&limit=...&offset=...`. */
async function readSql(pg: PGlite, schemaName: string, relation: string, params: URLSearchParams): Promise<string> {
  const table = `"${schemaName}".${identifier(relation, 'the table')}`
  const exists = await pg.query<{ found: boolean }>(`select to_regclass($1) is not null as found`, [table])
  if (!exists.rows[0]?.found) throw new Refused(404, 'PGRST205', `Could not find the table '${schemaName}.${relation}' in the schema cache`)

  // Commas inside the brackets of an embedded table belong to it.
  const parts = (params.get('select') ?? '*').match(/[^,(]+(\([^)]*\))?/g) ?? []
  const selected = await Promise.all(
    parts.map((part) => {
      const embed = /^(\w+)\(([^)]*)\)$/.exec(part.trim())
      return embed ? embedded(pg, schemaName, relation, embed[1]!, embed[2]!) : columnList(part, 'the selected column')
    }),
  )
  return `select ${selected.join(', ')} from ${table}${clauses(params)}`
}

/** What a query answers with: a list of rows, a list of plain values, or one value. */
type Shape = 'rows' | 'values' | 'value'
type Query = { sql: string; shape: Shape; nothing: boolean }
type FunctionRow = { returns: string; set: boolean; composite: boolean; names: string[] | null; types: string[]; modes: string[] | null; required: number }

/**
 * The SQL that calls a function with the request's JSON body as its named arguments. Postgres
 * converts each one to the argument's type, as it does for PostgREST.
 */
async function callSql(pg: PGlite, schemaName: string, fn: string, body: string): Promise<Query> {
  let args: unknown
  try {
    args = body === '' ? {} : JSON.parse(body)
  } catch {
    args = null
  }
  if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Unsupported('a function call whose body is not a JSON object')
  const given = Object.keys(args)
  given.forEach((name) => identifier(name, 'the argument'))

  const { rows: candidates } = await pg.query<FunctionRow>(
    `select p.prorettype::regtype::text as returns, p.proretset as set, t.typtype = 'c' as composite, p.proargnames as names, p.proargmodes::text[] as modes,
       array(select format_type(a, null) from unnest(p.proargtypes) with ordinality x (a, n) order by n) as types,
       p.pronargs - p.pronargdefaults as required
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_type t on t.oid = p.prorettype
     where n.nspname = $1 and p.proname = $2 and p.prokind = 'f'`,
    [schemaName, fn],
  )
  const matches = candidates.flatMap((candidate) => {
    // Named arguments in, by position. Columns of `returns table` are in the names too, after them.
    const names = (candidate.names ?? []).filter((_, i) => ['i', 'b'].includes(candidate.modes?.[i] ?? 'i'))
    if (names.length !== candidate.types.length || candidate.modes?.includes('v')) return []
    const takesAll = given.every((name) => names.includes(name))
    const hasAll = names.slice(0, candidate.required).every((name) => given.includes(name))
    return takesAll && hasAll ? [{ ...candidate, names }] : []
  })
  const [found, another] = matches
  if (!found) throw new Refused(404, 'PGRST202', `Could not find the function ${schemaName}.${fn}(${given.join(', ')}) in the schema cache`)
  if (another) throw new Unsupported(`choosing between functions that are both named ${schemaName}.${fn}`)

  const record = given.map((name) => `"${name}" ${found.types[found.names.indexOf(name)]}`).join(', ')
  const from = given.length ? `json_to_record(${literal(body)}::json) as args (${record})` : ''
  const call = `"${schemaName}"."${fn}"(${given.map((name) => `"${name}" => args."${name}"`).join(', ')})`
  const nothing = found.returns === 'void'
  // `returns table` and `setof record` have their columns in the modes; a set of anything else is plain values.
  if (found.composite || found.modes) return { nothing, shape: 'rows', sql: `select r.* from ${from ? `${from}, lateral ` : ''}${call} r` }
  if (found.set) return { nothing, shape: 'values', sql: `select r as value from ${from ? `${from}, lateral ` : ''}${call} r` }
  return { nothing, shape: 'value', sql: `select ${call} as value${from ? ` from ${from}` : ''}` }
}

/** A Postgres error as PostgREST reports it. */
function postgresError(error: unknown, caller: Caller): Response {
  const { code, message, detail, hint } = error as { code?: unknown; message?: string; detail?: string; hint?: string }
  if (typeof code !== 'string' || code.length !== 5) throw error
  const status =
    code === '42501' ? (caller.role === 'anon' ? 401 : 403)
    : code === '23505' || code === '23503' ? 409
    : code === '42883' || code === '42P01' ? 404
    : code.startsWith('08') || code.startsWith('53') ? 503
    : code.startsWith('XX') ? 500
    : 400 // prettier-ignore
  return json(status, { code, message, details: detail ?? null, hint: hint ?? null })
}

export function createRest({ pg, schemas }: { pg: PGlite; schemas: string[] }) {
  const runAs = <T>(caller: Caller, fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    caller.role === 'authenticated' ? asUser(pg, caller.userId, fn) : caller.role === 'service_role' ? asService(pg, fn) : asAnon(pg, fn)

  return async function rest(call: Call, caller: Caller): Promise<Response> {
    const { method, url, headers } = call
    const path = url.pathname.slice('/rest/v1/'.length)
    const isCall = path.startsWith('rpc/')
    if (isCall ? method !== 'POST' : method !== 'GET') {
      throw new Unsupported(isCall ? `${method} for a function: call it with POST` : `${method} on a table: the app writes through commands`)
    }
    const prefer = headers.get('prefer')
    if (prefer) throw new Unsupported(`the header "Prefer: ${prefer}"`)

    // GET names its schema in Accept-Profile and POST in Content-Profile. Neither means the first one.
    const schemaName = headers.get(isCall ? 'content-profile' : 'accept-profile') ?? schemas[0]!
    if (!schemas.includes(schemaName)) {
      return json(406, { code: 'PGRST106', message: `Invalid schema: ${schemaName}`, details: null, hint: `Only the following schemas are exposed: ${schemas.join(', ')}` })
    }
    identifier(schemaName, 'the schema')

    let query: Query
    try {
      if (isCall) {
        const fn = path.slice('rpc/'.length)
        identifier(fn, 'the function')
        query = await callSql(pg, schemaName, fn, call.body)
        if (url.search) {
          if (query.shape !== 'rows') throw new Unsupported(`filters on a function that doesn't return rows (${url.search})`)
          if (url.searchParams.has('select')) throw new Unsupported('picking columns of what a function returns')
          query.sql = `select * from (${query.sql}) f${clauses(url.searchParams)}`
        }
      } else {
        query = { sql: await readSql(pg, schemaName, path, url.searchParams), shape: 'rows', nothing: false }
      }
    } catch (error) {
      if (!(error instanceof Refused)) throw error
      return json(error.status, { code: error.code, message: error.message, details: null, hint: null })
    }

    const item = query.shape === 'rows' ? 't' : 't.value'
    const sql =
      query.shape === 'value'
        ? `select coalesce(to_json(t.value), 'null')::text as body, null as first, 1 as n from (${query.sql}) t`
        : `select coalesce(json_agg(${item}), '[]')::text as body, (json_agg(${item}) -> 0)::text as first, count(*)::int as n from (${query.sql}) t`
    let result: { body: string; first: string | null; n: number }
    try {
      result = (await runAs(caller, (tx) => tx.query<typeof result>(sql))).rows[0]!
    } catch (error) {
      return postgresError(error, caller)
    }
    if (query.nothing) return new Response(null, { status: 204 })

    const reply = (body: string) => new Response(body, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })
    // .single() asks for one object rather than a list.
    if (query.shape === 'rows' && headers.get('accept')?.includes('vnd.pgrst.object')) {
      if (result.n === 1 && result.first !== null) return reply(result.first)
      return json(406, { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: `The result contains ${result.n} rows`, hint: null })
    }
    return reply(result.body)
  }
}
