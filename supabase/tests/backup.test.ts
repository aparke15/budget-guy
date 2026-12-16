import { addUser, asAnon, asService, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { call, day, ensureLedger, everyRow, month, newId, openBudget, read, rows } from './helpers.ts'

type Backup = { schema_version: number; exported_at: string; tables: Record<string, unknown[]> }

const exportAll = (pg: PGlite) => asService(pg, (tx) => rpc<Backup>(tx, 'budget.export_all'))
const restoreAll = (pg: PGlite, payload: unknown) => asService(pg, (tx) => rpc<Record<string, number>>(tx, 'budget.restore_all', { payload }))

let source: PGlite
let target: PGlite
let me: string
let her: string
let deletion: string
let backup: Backup

/** What the app shows `user`: every balance, the register, and what is coming. */
const numbers = async (pg: PGlite, user: string) => ({
  balances: await read(pg, user, 'select * from budget.account_balance order by account_id'),
  register: await read(pg, user, 'select * from budget.account_register order by account_id, position'),
  coming: await rows(pg, user, 'coming_up($1, $2)', ['-infinity', day(60)]),
  projection: await rows(pg, user, 'account_projection()'),
  plan: await rows(pg, user, 'plan_vs_actual($1)', [month(0)]),
  dashboard: await read(pg, user, 'select budget.dashboard(id) as dashboard from budget.ledger'),
})

beforeAll(async () => {
  source = await startDatabase()
  // Not the default time zone, and never on another date than UTC, which is what `day` counts from.
  const b = await openBudget(source, 'Atlantic/Reykjavik')
  me = b.user
  // A deleted opening balance next to the one that replaced it: only one of them counts.
  const replaced = await b.save({ kind: 'opening', date: day(-40), lines: [b.line(b.checking, 1)] })
  await call(source, me, 'delete_transaction', { command_id: newId(), id: replaced.txn.id, expected_version: 1 })
  await b.save({ kind: 'opening', date: day(-40), lines: [b.line(b.checking, 123_456)], cleared: true })
  await b.save({ payee: 'Café “Ünï”', memo: 'two\nlines', lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
  await b.save({ kind: 'transfer', lines: [b.line(b.checking, -5000), b.line(b.savings, 5000)] })
  await b.save({ date: day(9), lines: [b.line(b.savings, 10_000_000_000_000, b.food)] })
  const { txn } = await b.save()
  await call(source, me, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })
  await call(source, me, 'archive_category', { command_id: newId(), id: b.home, expected_version: 1 })
  // A rule with one occurrence posted, one skipped and the rest pending, next to one that was removed.
  const weekday = new Date(day(0)).getUTCDay()
  const pay = await b.rule({ name: 'pay', amount_cents: 250_000, payee: 'Café “Ünï”', posting: 'auto', frequency: 'biweekly', day_of_month: undefined, day_of_week: weekday, start_date: day(-28), end_date: day(200) })
  await b.post(pay.id, day(-28), { amount_cents: 251_200, date: day(-27) })
  await b.skip(pay.id, day(-14))
  const gone = await b.rule({ name: 'gone', kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5 })
  await b.plan(month(0), [{ category_id: b.food, planned_cents: 40_000 }, { category_id: b.home, planned_cents: 0 }])
  await b.plan(month(0), [{ category_id: b.food, planned_cents: 10_000_000_000_000, expected_version: 1 }])
  await call(source, me, 'remove_rule', { command_id: newId(), id: gone.id, expected_version: 1 })

  her = await addUser(source)
  await ensureLedger(source, her, 'Asia/Tokyo')
  await source.query(`insert into public.profile (user_id, theme) values ($1, '{"mode":"dark"}'), ($2, null)`, [me, her])
  deletion = newId()
  await call(source, her, 'delete_budget_data', { command_id: deletion })
  await ensureLedger(source, her, 'Asia/Tokyo')
  backup = await exportAll(source)
  target = await startDatabase()
})
afterAll(() => Promise.all([source.close(), target.close()]))

it(`exports every budget table, so a new one can't be forgotten`, async () => {
  expect(Object.keys(backup.tables).sort()).toEqual(Object.keys(await everyRow(source)))
})

it('lists parents before children, so a restore can insert in that order', async () => {
  const order = (await source.query<{ name: string }>(`select unnest(budget.backup_tables()) as name`)).rows.map((r) => r.name)
  const { rows } = await source.query<{ child: string; parent: string }>(
    `select distinct conrelid::regclass::text as child, confrelid::regclass::text as parent from pg_constraint
     where contype = 'f' and connamespace = 'budget'::regnamespace and confrelid <> 'auth.users'::regclass`,
  )
  expect(rows.length).toBeGreaterThan(0)
  for (const { child, parent } of rows) expect(order.indexOf(parent), `${parent} before ${child}`).toBeLessThan(order.indexOf(child))
})

it('records each run, where the app can read the last backup time', async () => {
  const runs = await read<{ exported_at: Date }>(source, me, 'select exported_at from budget.export_log')
  expect(runs.map((r) => r.exported_at)).toEqual([new Date(backup.exported_at)])
})

describe('restoring', () => {
  it('asks for the logins it needs', async () => {
    await expect(restoreAll(target, backup)).rejects.toThrow(/create these logins first/)
    await addUser(target, me)
    await expect(restoreAll(target, backup)).rejects.toThrow(new RegExp(`same ids: ${her}\\.`))
    await addUser(target, her)
  })

  it('refuses a backup from another schema version, or with tables missing or unknown', async () => {
    await expect(restoreAll(target, { ...backup, schema_version: 999 })).rejects.toThrow(/schema version 999/)
    const { 'budget.ledger': _, ...rest } = backup.tables
    await expect(restoreAll(target, { ...backup, tables: rest })).rejects.toThrow(/doesn't hold the tables/)
    await expect(restoreAll(target, { ...backup, tables: { ...backup.tables, 'budget.other': [] } })).rejects.toThrow(/doesn't hold the tables/)
  })

  it('refuses rows whose columns are not the ones the table has now', async () => {
    const before = await everyRow(target)
    const withLedger = (change: (row: Record<string, unknown>) => void) => {
      const copy = structuredClone(backup)
      change(copy.tables['budget.ledger']![0] as Record<string, unknown>)
      return copy
    }
    const mismatch = /rows of budget\.ledger that don't match its columns/
    await expect(restoreAll(target, withLedger((row) => (row.colour = 'red')))).rejects.toThrow(mismatch)
    await expect(restoreAll(target, withLedger((row) => delete row.currency))).rejects.toThrow(mismatch)
    expect(await everyRow(target)).toEqual(before)
  })

  it('brings every row back exactly', async () => {
    // Through text, as a file would be.
    const counts = await restoreAll(target, JSON.parse(JSON.stringify(backup)))
    const rows = await everyRow(source)
    expect(counts).toEqual(Object.fromEntries(Object.entries(rows).map(([name, r]) => [name, r.length])))
    expect(await everyRow(target)).toEqual(rows)
    expect(Object.entries(rows).filter(([, r]) => r.length === 0)).toEqual([]) // nothing was trivially equal
  })

  it('brings every balance back exactly', async () => {
    const before = await numbers(source, me)
    expect(before.balances).toHaveLength(2)
    expect(before.register).toHaveLength(6)
    expect(before.coming).toHaveLength(6)
    expect(before.plan).toHaveLength(2)
    expect(before.dashboard).toMatchObject([{ dashboard: { accounts: [{}, {}], recent: expect.any(Array) } }])
    expect(before.projection).toMatchObject([{ overdue_count: 0 }, { overdue_count: 0 }])
    expect(await numbers(target, me)).toEqual(before)
  })

  it('still knows the commands that already ran', async () => {
    const before = await everyRow(target)
    await call(target, her, 'delete_budget_data', { command_id: deletion })
    expect(await everyRow(target)).toEqual(before)
  })

  it('refuses a database that has rows', async () => {
    const before = await everyRow(target)
    await expect(restoreAll(target, backup)).rejects.toThrow(/empty database, and public\.profile has rows/)
    expect(await everyRow(target)).toEqual(before)

    // Any of the tables counts, not just the first.
    await target.query('delete from public.profile')
    await expect(restoreAll(target, backup)).rejects.toThrow(/empty database, and budget\.ledger has rows/)
  })
})

it('knows which exports were stored', async () => {
  const log = () => read<{ exported_at: Date; stored_at: Date | null }>(source, me, 'select exported_at, stored_at from budget.export_log order by exported_at')
  const confirm = (exported_at: string | null) => asService(source, (tx) => rpc(tx, 'budget.confirm_export', { exported_at }))
  const later = await exportAll(source)
  expect((await log()).map((run) => run.stored_at)).toEqual([null, null])

  await confirm(later.exported_at)
  const [first, second] = await log()
  expect(first?.stored_at).toBeNull()
  expect(second?.exported_at).toEqual(new Date(later.exported_at))
  expect(second?.stored_at).toBeInstanceOf(Date)

  // A second time it keeps the first answer.
  await confirm(later.exported_at)
  expect(await log()).toEqual([first, second])

  await expect(confirm('2026-01-01T00:00:00Z')).rejects.toThrow(/no export was made at 2026-01-01/)
  await expect(confirm(null)).rejects.toThrow(/no export was made/)
})

it('only service_role can back up, confirm or restore', async () => {
  const calls = { 'budget.export_all': {}, 'budget.confirm_export': { exported_at: backup.exported_at }, 'budget.restore_all': { payload: backup } }
  for (const [fn, args] of Object.entries(calls) as [keyof typeof calls, Record<string, unknown>][]) {
    await expect(asUser(source, me, (tx) => rpc(tx, fn, args))).rejects.toThrow(/permission denied/)
    await expect(asAnon(source, (tx) => rpc(tx, fn, args))).rejects.toThrow(/permission denied/)
  }
})
