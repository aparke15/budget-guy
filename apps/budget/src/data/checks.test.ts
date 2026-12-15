import type { PGlite } from '@kit/testing'
import { beforeAll, expect, it } from 'vitest'
import { checkAccount, checkCategory } from './checks.ts'
import { saveAccount, saveCategory, type AccountInput, type CategoryInput, type Command } from './commands.ts'
import { newId } from './ids.ts'
import type { Category, Issue } from './rows.ts'
import { newPerson, startBudgetDatabase, type TestServer } from './testing.ts'

let pg: PGlite
let server: TestServer
let ledgerId: string

beforeAll(async () => {
  pg = await startBudgetDatabase()
  ;({ server, ledgerId } = await newPerson(pg))
})

/** What the server says is wrong with it. */
async function refusal(command: Command): Promise<Issue[]> {
  const answer = await server.command(command.name, { ...command.args, command_id: newId() })
  return 'issues' in answer ? answer.issues : []
}

it.each<AccountInput>([
  { name: 'checking', type: 'checking' },
  { name: 'visa', type: 'credit', credit_limit_cents: 1 },
  { name: 'x'.repeat(200), type: 'cash' },
  { name: '💰'.repeat(200), type: 'cash' },
  { name: ` ${'x'.repeat(200)} `, type: 'cash' },
  { name: ' ', type: 'checking' },
  { name: 'x'.repeat(201), type: 'checking' },
  { name: 'savings', type: 'savings', credit_limit_cents: 100 },
  { name: 'visa', type: 'credit', credit_limit_cents: 0 },
  { name: 'visa', type: 'credit', credit_limit_cents: 10_000_000_000_001 },
])('checks an account the way the server does: %j', async (input) => {
  expect(checkAccount(input)).toEqual(await refusal(saveAccount(ledgerId, input)))
})

it('checks a category the way the server does', async () => {
  const save = async (input: CategoryInput, before?: Category) => {
    const command = saveCategory(ledgerId, input, before)
    const found = checkCategory(input, await server.categories(ledgerId), before)
    expect(found).toEqual(await refusal(command))
    return found
  }
  expect(await save({ name: 'Food', kind: 'expense', group_name: 'daily' })).toEqual([])
  const [food] = await server.categories(ledgerId)
  // Its own name isn't taken.
  expect(await save({ name: 'food', kind: 'expense' }, food)).toEqual([])

  expect(await save({ name: ' FOOD ', kind: 'income' })).toHaveLength(1)
  expect(await save({ name: '', kind: 'income' })).toHaveLength(1)
  expect(await save({ name: 'x'.repeat(201), kind: 'income' })).toHaveLength(1)
  expect(await save({ name: 'rent', kind: 'expense', group_name: 'x'.repeat(201) })).toHaveLength(1)
})
