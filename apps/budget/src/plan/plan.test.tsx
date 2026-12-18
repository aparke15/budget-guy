// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveTransaction, setPlan, type Command } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Category, Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, type TestServer } from '@kit/budget-core/data/testing'
import { addMonths, formatMonth, monthOf, todayIn } from '@kit/budget-core/dates'
import { openApp } from '../screens/testing.tsx'

const today = todayIn('UTC')
const month = monthOf(today)
const last = addMonths(month, -1)
const name = (some: string) => formatMonth(some, today)

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer; ledgerId: string }
let checking: string
beforeEach(async () => {
  person = await newPerson(pg)
  checking = (await run(saveAccount(person.ledgerId, { name: 'checking', type: 'checking' }))).account!.id
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function run(command: Command): Promise<Rows> {
  const answer = await person.server.command(command.name, { ...command.args, command_id: newId() })
  if ('issues' in answer) throw new Error(answer.issues[0]?.message)
  return answer
}
const category = async (name: string, kind: Category['kind'] = 'expense', group_name?: string) =>
  (await run(saveCategory(person.ledgerId, { name, kind, group_name }))).category!.id
const spend = (category_id: string, amount_cents: number, date = today) =>
  run(saveTransaction(person.ledgerId, { kind: 'standard', date, lines: [{ account_id: checking, category_id, amount_cents }] }))
const planned = async (some = month) =>
  (await person.server.plan(person.ledgerId, some)).map((row) => row.planned_cents).sort((a, b) => a - b)

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const figure = (name: string) => screen.getByText(name, { selector: 'dt' }).parentElement!.textContent

it('starts with the categories', async () => {
  await openApp(person, '/plan')
  expect(await screen.findByText(/^add what you spend on/)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'edit plan' })).toBeNull()
  fireEvent.click(screen.getByRole('link', { name: 'categories' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'categories' })).toBeTruthy()
})

it("sets a month's amounts and shows them next to what happened", async () => {
  const groceries = await category('groceries', 'expense', 'food')
  const pay = await category('pay', 'income')
  await category('rent')
  await spend(groceries, -25_000)
  await spend(pay, 20_000)
  await openApp(person, '/plan')
  fireEvent.click(await screen.findByRole('button', { name: /^groceries/ }))
  expect(screen.getByRole('dialog', { name: `plan for ${name(month)}` })).toBeTruthy()
  expect(document.activeElement).toBe(screen.getByLabelText('groceries'))

  type('groceries', '4oo')
  tap('save')
  expect(await screen.findByText("that isn't an amount.")).toBeTruthy()
  expect(screen.getByLabelText('groceries').getAttribute('aria-invalid')).toBe('true')
  type('groceries', '400')
  type('rent', '1,200')
  type('pay', '3000')
  expect(within(screen.getByRole('dialog')).getByText('left to plan').parentElement!.textContent).toBe('left to plan$1,400.00')
  tap('save')
  await closed()

  await waitFor(() => expect(screen.getByRole('button', { name: /^groceries/ }).textContent).toBe('groceries$150.00 left$250.00 of $400.00'))
  expect(screen.getByRole('button', { name: /^pay/ }).textContent).toBe('pay$2,800.00 to come$200.00 of $3,000.00')
  expect(within(screen.getByRole('region', { name: 'expenses' })).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['expenses', 'food'])
  expect([figure('spent'), figure('earned'), figure('left to plan')]).toEqual(['spent$250.00of $1,600.00', 'earned$200.00of $3,000.00', 'left to plan$1,400.00'])
  // All in one change, so it's saved or it isn't.
  expect(person.server.ran.filter((command) => command.name === 'set_plan')).toHaveLength(1)

  // Nothing typed is nothing planned.
  tap(/^rent/)
  type('rent', '')
  tap('save')
  await closed()
  await waitFor(() => expect(screen.getByRole('button', { name: /^rent/ }).textContent).toBe('rentnothing planned'))
  expect(await planned()).toEqual([0, 40_000, 300_000])
})

it("fills in last month's amounts where there are none", async () => {
  const [food, rent] = [await category('food'), await category('rent')]
  await spend(food, -38_500, last)
  await run(
    setPlan(person.ledgerId, last, [
      { category_id: food, planned_cents: 40_000 },
      { category_id: rent, planned_cents: 120_000 },
    ]),
  )
  await run(setPlan(person.ledgerId, month, [{ category_id: rent, planned_cents: 125_000 }]))
  const { router } = await openApp(person, '/plan')
  fireEvent.click(await screen.findByRole('link', { name: name(last) }))
  expect(await screen.findByRole('heading', { level: 2, name: name(last) })).toBeTruthy()
  expect(router.state.location.pathname).toBe(`/plan/${last.slice(0, 7)}`)
  expect((await screen.findByRole('button', { name: /^food/ })).textContent).toBe('food$15.00 left$385.00 of $400.00')
  fireEvent.click(screen.getByRole('link', { name: 'back to this month' }))

  await screen.findByRole('heading', { level: 2, name: name(month) })
  fireEvent.click(await screen.findByRole('button', { name: 'edit plan' }))
  expect(screen.getByText(`${name(last)}: $385.00 of $400.00`)).toBeTruthy()
  tap(`fill in ${name(last)}'s amounts`)
  expect([screen.getByLabelText('food'), screen.getByLabelText('rent')].map((input) => (input as HTMLInputElement).value)).toEqual(['400.00', '1250.00'])
  tap('save')
  await closed()
  await waitFor(async () => expect(await planned()).toEqual([40_000, 125_000]))
})

it('keeps a plan made offline, and says what is waiting', async () => {
  await category('food')
  await openApp(person, '/plan')
  await screen.findByRole('button', { name: /^food/ })
  person.server.fault = 'down'
  tap(/^food/)
  type('food', '400')
  tap('save')
  await closed()
  expect(screen.getByRole('button', { name: /^food/ }).textContent).toBe('food$400.00 left$0.00 of $400.00not sent yet')
  tap('1 change waiting to be sent')
  expect(within(screen.getByRole('dialog')).getByRole('listitem').textContent).toBe(`food, planned for ${name(month)}, $400.00`)
  tap('close')

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await waitFor(async () => expect(await planned()).toEqual([40_000]))
})

it("doesn't replace an amount that was changed somewhere else unseen", async () => {
  const food = await category('food')
  await openApp(person, '/plan')
  fireEvent.click(await screen.findByRole('button', { name: /^food/ }))
  await run(setPlan(person.ledgerId, month, [{ category_id: food, planned_cents: 50_000 }]))
  type('food', '400')
  tap('save')
  expect(await screen.findByText(/^this amount was changed somewhere else/)).toBeTruthy()
  expect(screen.getByLabelText('food').getAttribute('aria-invalid')).toBe('true')
  expect(await planned()).toEqual([50_000])
})

it('says so when an address has no such month', async () => {
  await openApp(person, '/plan/2026-13')
  expect(await screen.findByRole('heading', { name: 'not found' })).toBeTruthy()
})
