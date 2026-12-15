import { startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { call, newId, openBudget, type Account, type Category, type Issue } from './helpers.ts'

let pg: PGlite
let b: Awaited<ReturnType<typeof openBudget>>

beforeAll(async () => {
  pg = await startDatabase()
})
beforeEach(async () => {
  b = await openBudget(pg)
})
afterAll(() => pg.close())

type Args = Record<string, unknown>
const run = <T>(fn: string, args: Args) => call<T & { issues?: Issue[] }>(pg, b.user, fn, { command_id: newId(), ...args })
const saveAccount = (args: Args) => run<{ account: Account }>('save_account', { ledger_id: b.ledger, id: newId(), name: 'card', type: 'credit', ...args })
const archiveAccount = (args: Args) => run<{ account: Account }>('archive_account', { id: b.checking, ...args })
const saveCategory = (args: Args) => run<{ category: Category }>('save_category', { ledger_id: b.ledger, id: newId(), name: 'fun', kind: 'expense', ...args })
const archiveCategory = (args: Args) => run<{ category: Category }>('archive_category', { id: b.food, ...args })

describe('accounts', () => {
  it('are added last and keep their place when edited', async () => {
    const { account } = await saveAccount({ name: ' card ', credit_limit_cents: 500_000 })
    expect(account).toMatchObject({ name: 'card', type: 'credit', credit_limit_cents: 500_000, sort: 2, archived_at: null, version: 1 })
    const edited = await saveAccount({ id: account.id, name: 'visa', type: 'cash', expected_version: 1 })
    expect(edited.account).toMatchObject({ name: 'visa', type: 'cash', credit_limit_cents: null, sort: 2, version: 2 })
    expect((await saveAccount({ id: account.id, sort: 0, expected_version: 2 })).account.sort).toBe(0)
  })

  it.each<[Args, string, string]>([
    [{ name: '  ' }, 'invalid-input', 'an account needs a name.'],
    [{ name: '\t\n\u00a0' }, 'invalid-input', 'an account needs a name.'],
    [{ name: 'x'.repeat(201) }, 'invalid-input', "that's too long. use at most 200 characters."],
    [{ id: null }, 'invalid-input', 'an account needs an id.'],
    [{ sort: 2_147_483_647 }, 'invalid-input', 'that place in the list is out of range.'],
    [{ type: 'brokerage' }, 'invalid-input', 'pick what kind of account this is.'],
    [{ type: 'checking', credit_limit_cents: 1 }, 'invalid-input', 'only credit card accounts can have a credit limit.'],
    [{ credit_limit_cents: 0 }, 'invalid-input', 'a credit limit must be more than zero, and at most 100 billion.'],
    [{ credit_limit_cents: 10_000_000_000_001 }, 'invalid-input', 'a credit limit must be more than zero, and at most 100 billion.'],
    [{ expected_version: 1 }, 'not-found', 'that account no longer exists.'],
    [{ ledger_id: null }, 'not-found', 'that budget no longer exists.'],
  ])('are refused with %o', async (args, code, message) => {
    expect((await saveAccount(args)).issues).toEqual([expect.objectContaining({ code, message })])
  })

  it('are archived, not deleted, and can come back', async () => {
    await b.save()
    expect((await archiveAccount({ expected_version: 1, archived: null })).account).toMatchObject({ archived_at: expect.any(String), version: 2 })
    // Its history and balance stay, and a transaction entered offline meanwhile still lands.
    await b.save()
    expect(await b.balances()).toMatchObject({ checking: [-2000, 0] })
    expect((await archiveAccount({ expected_version: 1 })).issues).toEqual([expect.objectContaining({ code: 'stale' })])
    expect((await archiveAccount({ expected_version: 2, archived: false })).account).toMatchObject({ archived_at: null, version: 3 })
  })
})

describe('categories', () => {
  it('are saved and edited', async () => {
    const { category } = await saveCategory({ group_name: 'treats', color: '#f00' })
    expect(category).toMatchObject({ name: 'fun', kind: 'expense', group_name: 'treats', color: '#f00', version: 1 })
    const edited = await saveCategory({ id: category.id, name: 'play', kind: 'income', group_name: ' ', expected_version: 1 })
    expect(edited.category).toMatchObject({ name: 'play', kind: 'income', group_name: null, color: null, version: 2 })
  })

  it('have names of their own, ignoring case', async () => {
    const taken = [{ code: 'duplicate-name', message: 'there is already a category with this name.', path: ['name'] }]
    expect((await saveCategory({ name: ' FOOD ' })).issues).toEqual(taken)
    expect((await saveCategory({ name: 'food\n' })).issues).toEqual(taken)
    expect((await saveCategory({ id: b.home, name: 'Food', expected_version: 1 })).issues).toEqual(taken)
    // Changing only the case of its own name is fine, and so is someone else having the same one.
    expect((await saveCategory({ id: b.food, name: 'Food', expected_version: 1 })).category.name).toBe('Food')
    await (await openBudget(pg)).category('fun')
    expect((await saveCategory({ name: 'fun' })).category.name).toBe('fun')
  })

  it.each<[Args, string, string]>([
    [{ name: '' }, 'invalid-input', 'a category needs a name.'],
    [{ name: '\u00a0' }, 'invalid-input', 'a category needs a name.'],
    [{ name: 'x'.repeat(201) }, 'invalid-input', "that's too long. use at most 200 characters."],
    [{ group_name: 'x'.repeat(201) }, 'invalid-input', "that's too long. use at most 200 characters."],
    [{ color: 'x'.repeat(201) }, 'invalid-input', "that's too long. use at most 200 characters."],
    [{ id: null }, 'invalid-input', 'a category needs an id.'],
    [{ kind: 'transfer' }, 'invalid-input', 'pick income or expense for this category.'],
    [{ expected_version: 3 }, 'not-found', 'that category no longer exists.'],
    [{ ledger_id: null }, 'not-found', 'that budget no longer exists.'],
  ])('are refused with %o', async (args, code, message) => {
    expect((await saveCategory(args)).issues).toEqual([expect.objectContaining({ code, message })])
  })

  it('are archived and can come back', async () => {
    expect((await archiveCategory({ expected_version: 1 })).category).toMatchObject({ archived_at: expect.any(String), version: 2 })
    expect((await archiveCategory({ expected_version: 1 })).issues).toEqual([expect.objectContaining({ code: 'stale' })])
    expect((await archiveCategory({ expected_version: 2, archived: false })).category).toMatchObject({ archived_at: null, version: 3 })
  })
})
