import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { afterAll, beforeAll, expect, it } from 'vitest'

import { addUser, asAnon, asOwner, asService, asUser, rpc, startDatabase, type PGlite, type Transaction } from './index.ts'

let pg: PGlite

beforeAll(async () => {
  pg = await startDatabase()
})
afterAll(() => pg.close())

const whoAmI = async (tx: Transaction) => (await tx.query<{ role: string; id: string | null }>('select current_user::text as role, auth.uid() as id')).rows[0]

it('runs requests as the role and user the API would', async () => {
  const user = await addUser(pg)
  expect(await asUser(pg, user, whoAmI)).toEqual({ role: 'authenticated', id: user })
  expect(await asAnon(pg, whoAmI)).toEqual({ role: 'anon', id: null })
  expect(await asService(pg, whoAmI)).toEqual({ role: 'service_role', id: null })
})

it('runs migrations without superuser rights, like Supabase does', async () => {
  await asOwner(pg, `do $$ begin assert current_user = 'postgres' and current_setting('is_superuser') = 'off'; end $$`)
  await expect(asOwner(pg, 'alter table auth.users add column note text')).rejects.toThrow(/must be owner/)
})

it('is on the Postgres version Supabase runs', async () => {
  expect((await pg.query('show server_version')).rows).toEqual([{ server_version: expect.stringMatching(/^17\./) }])
})

it('gives everyone a database of their own, and new migrations a new one', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-'))
  const migrations = pathToFileURL(`${folder}/`)
  writeFileSync(join(folder, '1_first.sql'), 'create table public.first (id int)')
  const tables = async (db: PGlite) => (await db.query<{ name: string }>(`select tablename as name from pg_tables where schemaname = 'public' order by 1`)).rows.map((r) => r.name)

  const made = await startDatabase({ migrations })
  await made.exec('create table public.mine (id int)')
  const copy = await startDatabase({ migrations })
  expect(await tables(made)).toEqual(['first', 'mine'])
  expect(await tables(copy)).toEqual(['first'])
  expect(await asService(copy, whoAmI)).toEqual({ role: 'service_role', id: null })
  expect((await copy.query(`select session_user::text as name, current_setting('is_superuser') as super`)).rows).toEqual([{ name: 'supabase_admin', super: 'on' }])

  writeFileSync(join(folder, '2_second.sql'), 'create table public.second (id int)')
  const newer = await startDatabase({ migrations })
  expect(await tables(newer)).toEqual(['first', 'second'])
  await Promise.all([made, copy, newer].map((db) => db.close()))
  rmSync(folder, { recursive: true })
})

it('names the migration that failed', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'migrations-'))
  writeFileSync(join(folder, '1_fine.sql'), 'create table public.fine (id int)')
  writeFileSync(join(folder, '2_broken.sql'), 'create table public.fine (id int)')
  await expect(startDatabase({ migrations: pathToFileURL(`${folder}/`) })).rejects.toThrow('migration 2_broken.sql failed: relation "fine" already exists')
  rmSync(folder, { recursive: true })
})

it('calls functions by argument name, and nothing but plain names', async () => {
  expect(await asService(pg, (tx) => rpc(tx, 'pg_catalog.make_date', { day: 3, year: 2026, month: 2 }))).toEqual(new Date('2026-02-03'))
  await expect(asService(pg, (tx) => rpc(tx, 'pg_catalog.now() --.x'))).rejects.toThrow(/plain identifier/)
})
