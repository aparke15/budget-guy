import type { PGlite } from '@kit/testing'
import { beforeAll, expect, it } from 'vitest'
import {
  archiveAccount,
  archiveCategory,
  deleteTransaction,
  orderAccounts,
  restoreTransaction,
  saveAccount,
  saveCategory,
  saveTransaction,
  setPlan,
  toTransaction,
  type Command,
} from './commands.ts'
import { newId } from './ids.ts'
import type { Account, Category, Line, Rows, Transaction } from './rows.ts'
import { newPerson, startBudgetDatabase, type TestServer } from './testing.ts'

let pg: PGlite
let server: TestServer
let ledgerId: string

beforeAll(async () => {
  pg = await startBudgetDatabase()
  ;({ server, ledgerId } = await newPerson(pg))
})

/**
 * Only the server can know the times and places. Lines come back in the order of their ids. A column
 * with nothing in it counts as missing, so a migration can add one that this app doesn't use yet.
 */
const comparable = ({ account, category, txn, txn_line, plan }: Rows) => {
  const timeless = (record: object | undefined) =>
    record &&
    Object.fromEntries(
      Object.entries(record)
        .filter(([, v]) => v !== null)
        .map(([k, v]) => [k, k.endsWith('_at') ? 'a time' : k === 'sort' ? 'a place' : v]),
    )
  return {
    account: timeless(account),
    category: timeless(category),
    txn: timeless(txn),
    plan: plan && [...plan].sort((a, b) => (a.category_id < b.category_id ? -1 : 1)).map(timeless),
    lines: txn_line && [...txn_line].sort((a: Line, b: Line) => (a.id < b.id ? -1 : 1)).map(timeless),
  }
}

/** Runs a command, and checks that what the app showed meanwhile is what the server then saved. */
async function run(command: Command): Promise<Rows> {
  const answer = await server.command(command.name, { ...command.args, command_id: newId() })
  if ('issues' in answer) throw new Error(`${command.name} was refused: ${answer.issues[0]?.message}`)
  expect(comparable(command.rows)).toEqual(comparable(answer))
  return answer
}

it('puts accounts in order, and leaves alone the ones that are in their place', async () => {
  const { server, ledgerId } = await newPerson(pg)
  for (const name of ['a', 'b', 'c', 'd']) {
    const { name: command, args } = saveAccount(ledgerId, { name, type: 'credit', credit_limit_cents: 100 })
    await server.command(command, { ...args, command_id: newId() })
  }
  const [a, b, c, d] = (await server.accounts(ledgerId)) as [Account, Account, Account, Account]
  expect(orderAccounts(ledgerId, [a, b, c, d])).toEqual([])

  const changes = orderAccounts(ledgerId, [a, d, b, c])
  expect(changes.map(({ rows }) => [rows.account?.name, rows.account?.sort])).toEqual([['d', 1], ['b', 2], ['c', 3]])
  for (const { name, args } of changes) expect(await server.command(name, { ...args, command_id: newId() })).not.toHaveProperty('issues')
  // Nothing about them changed but their place.
  const wanted = [a, d, b, c].map(({ name, type, credit_limit_cents }, sort) => ({ name, type, credit_limit_cents, sort }))
  expect(await server.accounts(ledgerId)).toMatchObject(wanted)
})

it('shows accounts as the server saves them', async () => {
  const made = (await run(saveAccount(ledgerId, { name: '  visa ', type: 'credit', credit_limit_cents: 500_000 }))).account as Account
  expect(made.name).toBe('visa')
  const edited = (await run(saveAccount(ledgerId, { name: 'card', type: 'credit' }, made))).account as Account
  expect(edited).toMatchObject({ credit_limit_cents: null, sort: made.sort, version: 2 })
  const archived = (await run(archiveAccount(edited))).account as Account
  await run(archiveAccount(archived, false))
})

it('shows categories as the server saves them', async () => {
  const made = (await run(saveCategory(ledgerId, { name: 'food', kind: 'expense', group_name: ' daily ', color: '' }))).category as Category
  expect(made).toMatchObject({ group_name: 'daily', color: null })
  const edited = (await run(saveCategory(ledgerId, { name: 'groceries', kind: 'expense' }, made))).category as Category
  await run(archiveCategory((await run(archiveCategory(edited))).category as Category, false))
})

it('shows transactions as the server saves them', async () => {
  const { account } = await run(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))
  const { account: savings } = await run(saveAccount(ledgerId, { name: 'savings', type: 'savings' }))
  const { category } = await run(saveCategory(ledgerId, { name: 'rent', kind: 'expense' }))
  const { category: fees } = await run(saveCategory(ledgerId, { name: 'fees', kind: 'expense' }))

  const made = toTransaction(
    await run(
      saveTransaction(ledgerId, {
        kind: 'standard',
        date: '2026-12-01',
        payee: ' landlord ',
        memo: ' ',
        lines: [
          { account_id: account!.id, category_id: category!.id, amount_cents: -120_000 },
          { account_id: account!.id, category_id: fees!.id, amount_cents: -250, memo: 'card fee' },
        ],
      }),
    ),
  ) as Transaction
  expect(made).toMatchObject({ payee: 'landlord', memo: null })

  const moved = toTransaction(
    await run(
      saveTransaction(
        ledgerId,
        {
          kind: 'transfer',
          date: '2026-12-02',
          cleared: true,
          lines: [
            { account_id: account!.id, amount_cents: -5000 },
            { account_id: savings!.id, amount_cents: 5000 },
          ],
        },
        made,
      ),
    ),
  ) as Transaction
  const deleted = toTransaction(await run(deleteTransaction(moved))) as Transaction
  expect(deleted.deleted_at).not.toBeNull()
  await run(restoreTransaction(deleted))
})

it('makes ids that sort in the order they were made', () => {
  const ids = Array.from({ length: 2000 }, newId)
  expect([...ids].sort()).toEqual(ids)
  expect(ids[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})

it('shows planned amounts as the server saves them', async () => {
  const { category: rent } = await run(saveCategory(ledgerId, { name: 'the flat', kind: 'expense' }))
  const { category: pay } = await run(saveCategory(ledgerId, { name: 'pay', kind: 'income' }))
  const made = (
    await run(
      setPlan(ledgerId, '2026-12-01', [
        { category_id: rent!.id, planned_cents: 90_000 },
        { category_id: pay!.id, planned_cents: 300_000 },
      ]),
    )
  ).plan!
  const before = made.find((amount) => amount.category_id === rent!.id)
  const [edited] = (await run(setPlan(ledgerId, '2026-12-01', [{ category_id: rent!.id, planned_cents: 0, before }]))).plan!
  expect(edited).toMatchObject({ planned_cents: 0, version: 2 })
  expect(await server.plan(ledgerId, '2026-12-01')).toHaveLength(2)
})
