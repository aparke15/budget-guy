import { addUser, asAnon, asOwner, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { call, ensureLedger, everyRow, newId, openBudget, read } from './helpers.ts'

let pg: PGlite

beforeAll(async () => {
  pg = await startDatabase()
})
afterAll(() => pg.close())

describe('ensure_ledger', () => {
  it('makes exactly one ledger, however often it is called', async () => {
    const me = await addUser(pg)
    const first = await ensureLedger(pg, me, 'America/New_York')
    expect(first).toMatchObject({ name: 'my budget', currency: 'USD', time_zone: 'America/New_York' })
    // A later call from somewhere else doesn't move the budget's time zone.
    expect(await ensureLedger(pg, me, 'Asia/Tokyo')).toEqual(first)
    expect(await read(pg, me, 'select id from budget.ledger')).toEqual([{ id: first.id }])
    expect(await read(pg, me, 'select ledger_id, user_id, role from budget.ledger_member')).toEqual([{ ledger_id: first.id, user_id: me, role: 'owner' }])
  })

  it('refuses a time zone Postgres does not know', async () => {
    const me = await addUser(pg)
    expect(await call(pg, me, 'ensure_ledger', { time_zone: 'Mars/Olympus' })).toEqual({
      issues: [{ code: 'invalid-input', message: "that time zone isn't one we know.", path: ['time_zone'] }],
    })
    expect(await read(pg, me, 'select id from budget.ledger')).toEqual([])
  })

  it('makes one for someone who is only an editor elsewhere', async () => {
    const [me, her] = [await addUser(pg), await addUser(pg)]
    const hers = await ensureLedger(pg, her)
    await pg.query(`insert into budget.ledger_member values ($1, $2, 'editor')`, [hers.id, me])
    expect((await ensureLedger(pg, me)).id).not.toBe(hers.id)
  })

  it('needs a login that exists', async () => {
    await expect(asAnon(pg, (tx) => rpc(tx, 'budget.ensure_ledger', { time_zone: 'UTC' }))).rejects.toThrow(/permission denied/)
    // A token still works for a while after its login is deleted.
    await expect(call(pg, newId(), 'ensure_ledger', { time_zone: 'UTC' })).rejects.toThrow(/no longer exists/)
  })
})

describe('reading', () => {
  it("shows people their own ledger, members and profile, and nobody else's", async () => {
    const [me, her] = [await addUser(pg), await addUser(pg)]
    const mine = await ensureLedger(pg, me)
    await ensureLedger(pg, her)
    await pg.query(`insert into public.profile (user_id, theme) values ($1, '{"mode":"dark"}'), ($2, '{"mode":"light"}')`, [me, her])

    expect(await read(pg, me, 'select id from budget.ledger')).toEqual([{ id: mine.id }])
    expect(await read(pg, me, 'select user_id from budget.ledger_member')).toEqual([{ user_id: me }])
    expect(await read(pg, me, 'select theme from public.profile')).toEqual([{ theme: { mode: 'dark' } }])
    await expect(asAnon(pg, (tx) => tx.query('select * from public.profile'))).rejects.toThrow(/permission denied/)
    await expect(read(pg, me, 'select * from budget.command_log')).rejects.toThrow(/permission denied/)
    await expect(read(pg, me, `update public.profile set theme = '{}'`)).rejects.toThrow(/permission denied/)
  })
})

describe('delete_budget_data', () => {
  it(`removes the ledgers the caller owns and keeps everyone else's`, async () => {
    const [me, her] = [await addUser(pg), await addUser(pg)]
    const mine = await ensureLedger(pg, me)
    const hers = await ensureLedger(pg, her)
    // Sharing comes later, but being an editor somewhere must never be enough to delete it.
    await pg.query(`insert into budget.ledger_member values ($1, $2, 'editor')`, [hers.id, me])

    expect(await call(pg, me, 'delete_budget_data', { command_id: newId() })).toEqual({ deleted_ledgers: [mine.id] })
    expect(await read(pg, me, 'select id from budget.ledger')).toEqual([{ id: hers.id }])
    expect((await pg.query('select id from auth.users where id = $1', [me])).rows).toHaveLength(1)
  })

  it('a resend returns the first result and leaves a ledger made since alone', async () => {
    const old = await openBudget(pg)
    const me = old.user
    await old.save()
    const { txn } = await old.save({ kind: 'transfer', lines: [old.line(old.checking, -5), old.line(old.savings, 5)] })
    // Every command that answers with the ledger's rows, so that the log holds all of their results.
    for (const [fn, id, expected_version] of [
      ['delete_transaction', txn.id, 1],
      ['restore_transaction', txn.id, 2],
      ['archive_account', old.checking, 1],
      ['archive_category', old.food, 1],
    ] as const) {
      expect(await call(pg, me, fn, { command_id: newId(), id, expected_version })).not.toHaveProperty('issues')
    }
    const command = { command_id: newId() }
    const first = await call<object>(pg, me, 'delete_budget_data', command)
    expect(first).toEqual({ deleted_ledgers: [old.ledger] })
    const left = JSON.stringify(await everyRow(pg)) // the command log included
    for (const id of [old.checking, old.savings, old.food, old.home, txn.id]) expect(left).not.toContain(id)

    const fresh = await ensureLedger(pg, me)
    const before = await everyRow(pg)
    expect(await call(pg, me, 'delete_budget_data', command)).toEqual(first)
    expect(await everyRow(pg)).toEqual(before)
    expect(await read(pg, me, 'select id from budget.ledger')).toEqual([{ id: fresh.id }])
  })

  it("keeps one person's command ids apart from another's", async () => {
    const [me, her] = [await addUser(pg), await addUser(pg)]
    const [mine, hers] = [await ensureLedger(pg, me), await ensureLedger(pg, her)]
    const command = { command_id: newId() }
    expect(await call(pg, me, 'delete_budget_data', command)).toEqual({ deleted_ledgers: [mine.id] })
    expect(await call(pg, her, 'delete_budget_data', command)).toEqual({ deleted_ledgers: [hers.id] })
    // And hers didn't replace what mine answered.
    expect(await call(pg, me, 'delete_budget_data', command)).toEqual({ deleted_ledgers: [mine.id] })
  })
})

describe('deleting a login', () => {
  /** Every row that belongs to someone, by table. */
  const rowsAbout = async ({ user, ledger }: { user: string; ledger: string }) =>
    Object.fromEntries(
      Object.entries(await everyRow(pg))
        .map(([name, rows]) => [name, rows.filter((row) => [user, ledger].some((id) => JSON.stringify(row).includes(id)))] as const)
        .filter(([, rows]) => rows.length > 0),
    )
  it.each<[string, (user: string) => Promise<unknown>]>([
    ['delete_account()', (user) => asUser(pg, user, (tx) => tx.query('select public.delete_account()'))],
    [
      'the Supabase dashboard, which deletes as supabase_auth_admin',
      (user) => pg.transaction(async (tx) => {
        await tx.exec('set local role supabase_auth_admin')
        await tx.query('delete from auth.users where id = $1', [user])
      }),
    ],
  ])(`through %s takes its profile and ledger with it, and nothing of anyone else's`, async (_, deleteLogin) => {
    const [mine, hers] = [await openBudget(pg), await openBudget(pg)]
    for (const b of [mine, hers]) {
      await b.save()
      await b.save({ kind: 'transfer', lines: [b.line(b.checking, -5), b.line(b.savings, 5)] })
      await pg.query('insert into public.profile (user_id) values ($1)', [b.user])
    }
    const [mineBefore, hersBefore] = [await rowsAbout(mine), await rowsAbout(hers)]
    expect(Object.keys(mineBefore).sort()).toEqual(Object.keys(await everyRow(pg)).filter((name) => name !== 'budget.export_log'))
    // An editor who stays behind doesn't keep it alive.
    await pg.query(`insert into budget.ledger_member values ($1, $2, 'editor')`, [mine.ledger, hers.user])

    await deleteLogin(mine.user)
    expect(await rowsAbout(mine)).toEqual({})
    expect(await rowsAbout(hers)).toEqual(hersBefore)
    expect((await pg.query('select id from auth.users where id = any ($1)', [[mine.user, hers.user]])).rows).toEqual([{ id: hers.user }])
  })

  it('cannot be done without being signed in', async () => {
    await expect(asAnon(pg, (tx) => tx.query('select public.delete_account()'))).rejects.toThrow(/permission denied/)
  })
})

it('a ledger with two owners goes when the second one leaves', async () => {
  const [me, her] = [await addUser(pg), await addUser(pg)]
  const { id } = await ensureLedger(pg, me)
  await pg.query(`insert into budget.ledger_member values ($1, $2, 'owner')`, [id, her])
  const left = async () => (await pg.query('select id from budget.ledger where id = $1', [id])).rows

  await asUser(pg, me, (tx) => tx.query('select public.delete_account()'))
  expect(await left()).toEqual([{ id }])
  await asUser(pg, her, (tx) => tx.query('select public.delete_account()'))
  expect(await left()).toEqual([])
})

it('a ledger can change owner in one transaction', async () => {
  const [me, her] = [await addUser(pg), await addUser(pg)]
  const { id } = await ensureLedger(pg, me)
  await asOwner(pg, `begin; delete from budget.ledger_member where ledger_id = '${id}'; insert into budget.ledger_member values ('${id}', '${her}', 'owner'); commit;`)
  expect(await read(pg, her, 'select id from budget.ledger')).toEqual([{ id }])
})
