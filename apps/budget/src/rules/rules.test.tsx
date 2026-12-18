// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveRule, type Command, type RuleInput } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, until, type TestServer } from '@kit/budget-core/data/testing'
import { todayIn } from '@kit/budget-core/dates'
import { openApp } from '../screens/testing.tsx'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer; ledgerId: string }
let checking: string
let visa: string
let home: string
beforeEach(async () => {
  person = await newPerson(pg)
  checking = (await run(saveAccount(person.ledgerId, { name: 'checking', type: 'checking' }))).account!.id
  visa = (await run(saveAccount(person.ledgerId, { name: 'visa', type: 'credit' }))).account!.id
  home = (await run(saveCategory(person.ledgerId, { name: 'home', kind: 'expense' }))).category!.id
  person.server.ran = []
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
const day = (n: number) => todayIn('UTC', new Date(Date.now() + n * 86_400_000))
const rent = (over: Partial<RuleInput> = {}) =>
  run(
    saveRule(person.ledgerId, {
      ...{ account_id: checking, kind: 'standard', name: 'rent', payee: 'rent', category_id: home, amount_cents: -90_000 },
      ...{ frequency: 'weekly', day_of_week: new Date(`${day(3)}T00:00Z`).getUTCDay(), start_date: day(-30) },
      ...over,
    } as RuleInput),
  )
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const rules = () => person.server.rules(person.ledgerId)

it('adds a rule to an account, and undoes it', async () => {
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click(await screen.findByRole('link', { name: 'recurring transactions' }))
  expect(await screen.findByText(/add what happens here again and again/)).toBeTruthy()
  tap('add')
  expect(document.activeElement).toBe(screen.getByLabelText('name'))
  tap('save')
  expect(await screen.findByText('a recurring transaction needs a name.')).toBeTruthy()
  expect(screen.getByText('a recurring transaction needs an amount.')).toBeTruthy()
  expect(screen.getByText('pick a category for this recurring transaction.')).toBeTruthy()

  type('name', 'rent')
  type('amount', '900')
  type('category', home)
  type('next date', day(3))
  type('how often', 'weekly')
  tap('save')
  await closed()
  expect((await screen.findByRole('button', { name: /^rent/ })).textContent).toMatch(/^rentevery [a-z]+day, from .*home-\$900\.00$/)
  expect(await rules()).toMatchObject([{ account_id: checking, name: 'rent', payee: 'rent', amount_cents: -90_000, start_date: day(3), posting: 'confirm' }])

  tap('undo')
  await waitFor(() => expect(screen.queryByRole('button', { name: /^rent/ })).toBeNull())
  await until(async () => (await rules()).length === 0)
})

it('shows a transfer on both of its accounts', async () => {
  await openApp(person, `/accounts/${checking}/recurring`)
  await screen.findByText(/add what happens here/)
  tap('add')
  tap('transfer')
  type('name', 'card payment')
  type('amount', '200')
  // The only other account is picked already.
  expect((screen.getByLabelText('into') as HTMLSelectElement).value).toBe(visa)
  fireEvent.click(screen.getByLabelText('add it on the day without asking me'))
  tap('save')
  await closed()
  expect((await screen.findByRole('button', { name: /^card payment/ })).textContent).toContain('transfer to visa · added by itself-$200.00')

  cleanup()
  await openApp(person, `/accounts/${visa}`)
  fireEvent.click(await screen.findByRole('link', { name: 'recurring transactions (1)' }))
  expect((await screen.findByRole('button', { name: /^card payment/ })).textContent).toContain('transfer from checking · added by itself+$200.00')
})

it('changes an amount without touching the schedule', async () => {
  await rent()
  await openApp(person, `/accounts/${checking}/recurring`)
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  expect((screen.getByLabelText('next date') as HTMLInputElement).value).toBe(day(3))
  type('amount', '950')
  tap('save')
  await closed()
  await until(async () => (await rules())[0]?.version === 2)
  expect(await rules()).toMatchObject([{ amount_cents: -95_000, start_date: day(-30) }])
})

it('stops a rule, undoes that, and starts an ended one again', async () => {
  await rent()
  await rent({ name: 'gym', end_date: day(-10) })
  await openApp(person, `/accounts/${checking}/recurring`)
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  tap('stop after today')
  await closed()
  expect(await screen.findByText('rent has stopped.')).toBeTruthy()
  await waitFor(() => expect(screen.getByRole('button', { name: /^rent/ }).textContent).toContain('until today'))
  tap('undo')
  await until(async () => (await rules()).find(({ name }) => name === 'rent')?.end_date === null)
  expect((await rules()).find(({ name }) => name === 'rent')).toMatchObject({ start_date: day(-30), version: 3 })

  fireEvent.click(screen.getByText('ended (1)'))
  tap(/^gym/)
  expect(screen.queryByRole('button', { name: 'stop after today' })).toBeNull()
  type('last date', '')
  tap('save')
  await closed()
  await until(async () => (await rules()).find(({ name }) => name === 'gym')?.end_date === null)
  // Not from when it ended: those weeks weren't missed.
  expect((await rules()).find(({ name }) => name === 'gym')?.start_date).toBe(day(3))
})

it('asks before it removes one', async () => {
  await rent()
  await openApp(person, '/more/recurring')
  const section = await screen.findByRole('region', { name: 'checking' })
  fireEvent.click(await within(section).findByRole('button', { name: /^rent/ }))
  tap('remove')
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'keep it' }))
  tap('keep it')
  expect(person.server.ran).toHaveLength(1)
  tap('remove')
  tap('yes, remove it')
  await closed()
  expect(await screen.findByText(/a recurring transaction belongs to an account/)).toBeTruthy()
  expect(await rules()).toEqual([])
})

it('keeps a rule made offline until it can be sent', async () => {
  await openApp(person, `/accounts/${checking}/recurring`)
  await screen.findByText(/add what happens here/)
  person.server.fault = 'down'
  tap('add')
  type('name', 'rent')
  type('amount', '900')
  type('category', home)
  tap('save')
  await closed()
  expect(screen.getByRole('button', { name: /^rent/ }).textContent).toContain('not sent yet')
  tap(/waiting to be sent/)
  expect(await screen.findByText('rent, -$900.00')).toBeTruthy()
  tap('close')

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await until(async () => (await rules()).length === 1)
  await waitFor(() => expect(screen.getByRole('button', { name: /^rent/ }).textContent).not.toContain('not sent yet'))
})
