import { afterAll, beforeAll, expect, it } from 'vitest'

import { asOwner, securityLint, startDatabase, type PGlite } from './index.ts'

// No migrations: this is about what the lint notices, not about what the repo has.
const NO_MIGRATIONS = new URL('./', import.meta.url)
const options = { exposed: ['public', 'shop'], apps: ['shop'] }

let pg: PGlite

beforeAll(async () => {
  pg = await startDatabase({ migrations: NO_MIGRATIONS })
  await asOwner(
    pg,
    `
    alter default privileges revoke execute on functions from public;
    create schema shop;
    grant usage on schema shop to authenticated;
    create table shop.item (id int primary key, name text);
    alter table shop.item enable row level security;
    grant select on shop.item to authenticated;
    create view shop.item_name with (security_invoker = true) as select name from shop.item;
    create function shop.add_item() returns void language sql security definer set search_path = '' as '';
    grant execute on function shop.add_item() to authenticated;
  `,
  )
})
afterAll(() => pg.close())

/** Lints with `sql` applied on top, then takes it back. */
async function lintWith(sql: string) {
  await pg.exec('begin')
  try {
    await pg.exec(`set role postgres; ${sql}; reset role`)
    return await securityLint(pg, options)
  } finally {
    await pg.exec('rollback')
  }
}

it('passes a schema that follows the rules', async () => {
  expect(await securityLint(pg, options)).toEqual([])
})

it.each([
  ['a table without row-level security', 'create table shop.loose (id int)', { rule: 'rls-disabled', object: 'shop.loose' }],
  ['one in public too', 'create table public.loose (id int)', { rule: 'rls-disabled', object: 'public.loose' }],
  ['row-level security turned off again', 'alter table shop.item disable row level security', { rule: 'rls-disabled', object: 'shop.item' }],
  ['a view that reads as its owner', 'create view shop.leak as select * from shop.item', { rule: 'view-bypasses-rls', object: 'shop.leak' }],
  ['a view set to read as its owner', 'create view shop.leak with (security_invoker = false) as select 1 as x', { rule: 'view-bypasses-rls', object: 'shop.leak' }],
  ['a materialized view', 'create materialized view shop.copy as select * from shop.item', { rule: 'view-bypasses-rls', object: 'shop.copy' }],
  ['a schema opened to anon', 'grant usage on schema shop to anon', { rule: 'granted-to-anon', object: 'schema shop' }],
  ['a table granted to anon', 'grant select on shop.item to anon', { rule: 'granted-to-anon', object: 'shop.item' }],
  ['one column granted to anon', 'grant select (name) on shop.item to anon', { rule: 'granted-to-anon', object: 'shop.item' }],
  ['a table granted to everyone', 'grant select on shop.item to public', { rule: 'granted-to-anon', object: 'shop.item' }],
  ['a sequence granted to anon', 'create sequence shop.n; grant usage on sequence shop.n to anon', { rule: 'granted-to-anon', object: 'shop.n' }],
  ['a function granted to everyone', 'grant execute on function shop.add_item() to public', { rule: 'granted-to-anon', object: 'shop.add_item()' }],
  ['a table people can write to directly', 'grant update on shop.item to authenticated', { rule: 'direct-write', object: 'shop.item' }],
  ['a column people can write to directly', 'grant update (name) on shop.item to authenticated', { rule: 'direct-write', object: 'shop.item' }],
  [
    `an owner-rights function on the caller's search path`,
    `create function shop.loose(n int) returns int language sql security definer as 'select 1'`,
    { rule: 'unpinned-search-path', object: 'shop.loose(n integer)' },
  ],
])('reports %s', async (_, sql, finding) => {
  expect(await lintWith(sql)).toEqual([finding])
})
