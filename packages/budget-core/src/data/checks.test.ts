import type { PGlite } from '@kit/testing'
import { beforeAll, expect, it } from 'vitest'
import { checkAccount, checkCategory, checkPlan, checkPost, checkRule, checkTransaction } from './checks.ts'
import {
  postOccurrence,
  saveAccount,
  saveCategory,
  saveRule,
  saveTransaction,
  setPlan,
  type AccountInput,
  type CategoryInput,
  type Command,
  type PostInput,
  type RuleInput,
  type TransactionInput,
} from './commands.ts'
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

async function made(command: Command) {
  const answer = await server.command(command.name, { ...command.args, command_id: newId() })
  if ('issues' in answer) throw new Error(answer.issues[0]?.message)
  return answer
}

it('checks a transaction the way the server does', async () => {
  const account_id = (await made(saveAccount(ledgerId, { name: 'one', type: 'checking' }))).account!.id
  const other = (await made(saveAccount(ledgerId, { name: 'two', type: 'savings' }))).account!.id
  const category_id = (await made(saveCategory(ledgerId, { name: 'for checks', kind: 'expense' }))).category!.id
  const nothing = null as unknown as string
  const line = { account_id, category_id, amount_cents: -100 }
  const good = { kind: 'standard', date: '2026-12-01', lines: [line] } satisfies TransactionInput
  const transfer = (a: object = {}, b: object = {}): TransactionInput => ({
    ...good,
    kind: 'transfer',
    lines: [
      { account_id, amount_cents: -100, ...a },
      { account_id: other, amount_cents: 100, ...b },
    ],
  })

  const fine: TransactionInput[] = [
    good,
    transfer(),
    { ...good, payee: ' '.repeat(300), memo: 'x'.repeat(2000) },
    { ...good, lines: [line, { ...line, amount_cents: 40, memo: 'discount' }] },
    { ...good, kind: 'adjustment', lines: [{ account_id, amount_cents: 5 }] },
    { ...good, date: '2999-12-31' },
  ]
  const wrong: TransactionInput[] = [
    { ...good, date: '3000-01-01' },
    { ...good, payee: 'x'.repeat(201) },
    { ...good, memo: 'x'.repeat(2001) },
    { ...good, lines: [{ account_id: nothing, category_id: null, amount_cents: 0 }] },
    { ...good, lines: [{ ...line, amount_cents: -10_000_000_000_001 }] },
    { ...good, lines: [line, { ...line, category_id: null, amount_cents: 0 }, { ...line, memo: 'x'.repeat(2001) }] },
    { ...good, lines: Array.from({ length: 101 }, () => line) },
    transfer({}, { account_id }),
    transfer({}, { account_id: nothing }),
    transfer({ account_id: nothing, amount_cents: 0 }, { account_id: nothing, amount_cents: 0 }),
    { ...good, kind: 'opening', lines: [{ account_id, amount_cents: 0 }] },
  ]
  for (const input of [...fine, ...wrong]) {
    const found = checkTransaction(input)
    expect(found, JSON.stringify(input).slice(0, 200)).toEqual(await refusal(saveTransaction(ledgerId, input)))
    expect(found.length > 0).toBe(wrong.includes(input))
  }
  // The database can't even read this one as a date.
  expect(checkTransaction({ ...good, date: '' })).toMatchObject([{ path: ['date'] }])
})

it('checks a recurring transaction the way the server does', async () => {
  const account_id = (await made(saveAccount(ledgerId, { name: 'three', type: 'checking' }))).account!.id
  const other = (await made(saveAccount(ledgerId, { name: 'four', type: 'savings' }))).account!.id
  const category_id = (await made(saveCategory(ledgerId, { name: 'for rules', kind: 'expense' }))).category!.id
  const nothing = null as unknown as string
  const good = { account_id, kind: 'standard', name: 'rent', category_id, amount_cents: -100, frequency: 'monthly', day_of_month: 1, start_date: '2026-12-01' } satisfies RuleInput
  const transfer = { ...good, kind: 'transfer', category_id: null, to_account_id: other, amount_cents: 100 } satisfies RuleInput
  const weekly = { ...good, frequency: 'weekly', day_of_month: null, day_of_week: 0 } satisfies RuleInput

  const fine: RuleInput[] = [
    good,
    transfer,
    weekly,
    { ...weekly, frequency: 'biweekly', day_of_week: 6 },
    { ...good, frequency: 'yearly', day_of_month: null },
    { ...good, payee: 'landlord', end_date: '2026-12-01', posting: 'auto' },
  ]
  const wrong: RuleInput[] = [
    { ...good, name: ' ' },
    { ...good, name: 'x'.repeat(201), payee: 'x'.repeat(201) },
    { ...good, account_id: nothing, category_id: null, amount_cents: 0 },
    { ...good, to_account_id: other },
    { ...good, amount_cents: 10_000_000_000_001 },
    { ...transfer, to_account_id: null },
    { ...transfer, to_account_id: account_id, payee: 'me' },
    { ...transfer, category_id, amount_cents: -100 },
    { ...good, day_of_month: null },
    { ...good, day_of_month: 32 },
    { ...good, frequency: 'yearly' },
    { ...weekly, day_of_week: null },
    { ...weekly, day_of_week: 7 },
    { ...good, day_of_week: 1 },
    { ...good, start_date: '1899-12-31' },
    { ...good, end_date: '2026-11-30' },
    { ...good, end_date: '3000-01-01' },
  ]
  for (const input of [...fine, ...wrong]) {
    const found = checkRule(input)
    expect(found, JSON.stringify(input).slice(0, 300)).toEqual(await refusal(saveRule(ledgerId, input)))
    expect(found.length > 0).toBe(wrong.includes(input))
  }
  // The database can't even read this one as a date.
  expect(checkRule({ ...good, start_date: '' })).toMatchObject([{ path: ['start_date'] }])
})

it('checks a posted occurrence the way the server does', async () => {
  const account_id = (await made(saveAccount(ledgerId, { name: 'five', type: 'checking' }))).account!.id
  const to_account_id = (await made(saveAccount(ledgerId, { name: 'six', type: 'savings' }))).account!.id
  const category_id = (await made(saveCategory(ledgerId, { name: 'for posting', kind: 'expense' }))).category!.id
  const rule = { account_id, frequency: 'monthly', day_of_month: 1, start_date: '2026-01-01' } as const
  await made(saveRule(ledgerId, { ...rule, kind: 'standard', name: 'the flat', category_id, amount_cents: -100 }))
  await made(saveRule(ledgerId, { ...rule, kind: 'transfer', name: 'to savings', to_account_id, amount_cents: 100 }))

  const pending = await server.pending(ledgerId, '2026-12-31')
  const rent = pending.filter(({ name }) => name === 'the flat')
  const moves = pending.filter(({ name }) => name === 'to savings')
  expect([rent.length, moves.length]).toEqual([12, 12])
  const cases: [typeof rent, PostInput, boolean][] = [
    [rent, { amount_cents: -95, date: '2026-12-03' }, true],
    [rent, { amount_cents: 100, date: '2026-12-03' }, true],
    [moves, { amount_cents: 95, date: '2026-12-03' }, true],
    [rent, { amount_cents: 0, date: '2026-12-03' }, false],
    [rent, { amount_cents: -10_000_000_000_001, date: '2026-12-03' }, false],
    [moves, { amount_cents: -95, date: '2026-12-03' }, false],
    [rent, { amount_cents: -95, date: '3000-01-01' }, false],
  ]
  for (const [some, input, isFine] of cases) {
    const occurrence = some.pop()!
    const found = checkPost(occurrence, input)
    expect(found, JSON.stringify(input)).toEqual(await refusal(postOccurrence(ledgerId, occurrence, input)))
    expect(found.length === 0).toBe(isFine)
  }
  expect(checkPost(rent[0]!, { amount_cents: -95, date: '' })).toMatchObject([{ path: ['date'] }])
})

it('checks planned amounts the way the server does', async () => {
  const ids = await Promise.all(['a', 'b', 'c', 'd'].map(async (name) => (await made(saveCategory(ledgerId, { name, kind: 'expense' }))).category!.id))
  const check = async (...cents: number[]) => {
    const amounts = cents.map((planned_cents, i) => ({ category_id: ids[i]!, planned_cents }))
    const found = checkPlan(amounts)
    expect(found).toEqual(await refusal(setPlan(ledgerId, '2026-12-01', amounts)))
    return found.length
  }
  expect(await check(0, -1, 10_000_000_000_001, 5)).toBe(2)
  expect(await check(0, 1, 10_000_000_000_000, 5)).toBe(0)
})
