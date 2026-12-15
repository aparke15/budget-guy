import { addUser, asAnon, asService, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { call, ensureLedger, everyRow, newId, read } from './helpers.ts'

type Backup = { schema_version: number; exported_at: string; tables: Record<string, unknown[]> }

const exportAll = (pg: PGlite) => asService(pg, (tx) => rpc<Backup>(tx, 'budget.export_all'))
const restoreAll = (pg: PGlite, payload: unknown) => asService(pg, (tx) => rpc<Record<string, number>>(tx, 'budget.restore_all', { payload }))

let source: PGlite
let target: PGlite
let me: string
let her: string
let deletion: string
let backup: Backup

beforeAll(async () => {
  source = await startDatabase()
  ;[me, her] = [await addUser(source), await addUser(source)]
  await ensureLedger(source, me, 'America/New_York')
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

it('only service_role can back up or restore', async () => {
  for (const fn of ['budget.export_all', 'budget.restore_all'] as const) {
    const args = fn === 'budget.restore_all' ? { payload: backup } : {}
    await expect(asUser(source, me, (tx) => rpc(tx, fn, args))).rejects.toThrow(/permission denied/)
    await expect(asAnon(source, (tx) => rpc(tx, fn, args))).rejects.toThrow(/permission denied/)
  }
})
