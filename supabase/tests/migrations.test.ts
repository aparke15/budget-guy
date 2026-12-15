import { addUser, asAnon, asOwner, asUser, securityLint, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { currentProject, ensureLedger } from './helpers.ts'

const lintOptions = { exposed: ['public', 'budget'], apps: ['budget'] }

describe.each([
  ['an empty database', undefined],
  ['a database the current app is using', currentProject],
])('on %s', (_, before) => {
  let pg: PGlite
  beforeAll(async () => {
    pg = await startDatabase({ before })
  })
  afterAll(() => pg.close())

  it('the migrations run, and leave nothing for the security lint', async () => {
    expect(await securityLint(pg, lintOptions)).toEqual([])
  })

  it('a new user gets a ledger', async () => {
    expect(await ensureLedger(pg, await addUser(pg))).toMatchObject({ currency: 'USD', time_zone: 'UTC' })
  })

  it('what a later migration makes in public is closed until it is granted', async () => {
    await asOwner(
      pg,
      `create table public.later (id int generated always as identity); alter table public.later enable row level security;
       create function public.later_fn() returns int language sql as 'select 1'`,
    )
    for (const role of ['anon', 'authenticated', 'service_role']) {
      const { rows } = await pg.query(
        `select has_table_privilege($1, 'public.later', 'select, insert, update, delete, truncate') as "table",
                has_sequence_privilege($1, 'public.later_id_seq', 'usage, select, update') as sequence,
                has_function_privilege($1, 'public.later_fn()', 'execute') as function`,
        [role],
      )
      expect(rows).toEqual([{ table: false, sequence: false, function: false }])
    }
  })
})

describe("the current app's user_snapshots", () => {
  let pg: PGlite
  let me: string
  let her: string
  /** A row saved before the migrations, as the live table has. */
  let grantsBefore: unknown

  const grants = async (db: PGlite) =>
    (await db.query(`select relacl::text, relrowsecurity, (select json_agg(p order by p.policyname) from pg_policies p where p.tablename = 'user_snapshots') as policies from pg_class where oid = 'public.user_snapshots'::regclass`)).rows

  // The statements src/app/remote-storage.ts makes.
  const insert = (db: PGlite, as: string, owner: string, hash: string) =>
    asUser(db, as, async (tx) =>
      (
        await tx.query<{ snapshot_hash: string }>(
          `insert into public.user_snapshots (user_id, schema_version, snapshot, updated_at, device_id, snapshot_hash) values ($1, 3, '{"version":3}', now(), 'phone', $2) returning snapshot_hash`,
          [owner, hash],
        )
      ).rows,
    )
  const replace = (as: string, owner: string, expected: string, next: string) =>
    asUser(pg, as, async (tx) =>
      (await tx.query(`update public.user_snapshots set snapshot_hash = $3, snapshot = '{"version":3,"n":2}' where user_id = $1 and snapshot_hash = $2 returning snapshot_hash`, [owner, expected, next])).rows,
    )
  const hashes = (as: string) => asUser(pg, as, async (tx) => (await tx.query(`select snapshot_hash from public.user_snapshots`)).rows)

  beforeAll(async () => {
    pg = await startDatabase({
      before: async (db) => {
        await currentProject(db)
        me = await addUser(db)
        await insert(db, me, me, 'before')
        grantsBefore = await grants(db)
      },
    })
    her = await addUser(pg)
  })
  afterAll(() => pg.close())

  it('keeps its rows, grants and policies', async () => {
    expect(await hashes(me)).toEqual([{ snapshot_hash: 'before' }])
    expect(await grants(pg)).toEqual(grantsBefore)
  })

  it('still takes first uploads and conditional updates', async () => {
    expect(await insert(pg, her, her, 'hers')).toEqual([{ snapshot_hash: 'hers' }])
    expect(await replace(me, me, 'before', 'after')).toEqual([{ snapshot_hash: 'after' }])
    expect(await replace(me, me, 'before', 'lost')).toEqual([]) // another device got there first
    await expect(insert(pg, me, me, 'second')).rejects.toMatchObject({ code: '23505' })
  })

  it('still keeps everyone to their own row', async () => {
    expect(await hashes(me)).toEqual([{ snapshot_hash: 'after' }])
    expect(await replace(her, me, 'after', 'hacked')).toEqual([])
    await expect(insert(pg, her, await addUser(pg), 'x')).rejects.toThrow(/row-level security/)
    expect(await asAnon(pg, async (tx) => (await tx.query('select * from public.user_snapshots')).rows)).toEqual([])
  })

  it('goes when its owner deletes their account, and nobody else\'s does', async () => {
    const leaver = await addUser(pg)
    await insert(pg, leaver, leaver, 'leaving')
    const owners = async () => (await pg.query<{ user_id: string }>('select user_id from public.user_snapshots')).rows.map((r) => r.user_id).sort()
    expect(await owners()).toEqual([me, her, leaver].sort())
    await asUser(pg, leaver, (tx) => tx.query('select public.delete_account()'))
    expect(await owners()).toEqual([me, her].sort())
  })

  it("loses Supabase's automatic RLS function and the trigger that calls it", async () => {
    expect((await pg.query(`select evtname from pg_event_trigger union all select proname from pg_proc where proname = 'rls_auto_enable'`)).rows).toEqual([])
  })
})
