// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveTransaction, type Command } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Account, Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, type TestServer } from '@kit/budget-core/data/testing'
import { todayIn } from '@kit/budget-core/dates'
import { openApp } from '../screens/testing.tsx'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer; ledgerId: string }
let food: string
beforeEach(async () => {
  person = await newPerson(pg)
  food = (await run(saveCategory(person.ledgerId, { name: 'food', kind: 'expense' }))).category!.id
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const run = async (command: Command) => (await person.server.command(command.name, { ...command.args, command_id: newId() })) as Rows

/** An account with what was in it yesterday, which has cleared. */
async function account(name: string, type: Account['type'], cents: number): Promise<string> {
  const { id } = (await run(saveAccount(person.ledgerId, { name, type }))).account!
  const date = todayIn('UTC', new Date(Date.now() - 86_400_000))
  await run(saveTransaction(person.ledgerId, { kind: 'opening', date, cleared: true, lines: [{ account_id: id, amount_cents: cents }] }))
  return id
}

const spend = (account_id: string, cents: number) =>
  run(saveTransaction(person.ledgerId, { kind: 'standard', date: todayIn('UTC'), lines: [{ account_id, category_id: food, amount_cents: -cents }] }))

const balances = async (id: string) => {
  const { current_cents, cleared_cents } = (await person.server.balances(person.ledgerId)).find((balance) => balance.account_id === id)!
  return [current_cents, cleared_cents]
}

const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const type = (value: string) => fireEvent.change(screen.getByLabelText('real balance'), { target: { value } })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const figure = (name: string) => screen.getByText(name, { selector: 'dt' }).parentElement!.textContent

async function openSheet(id: string) {
  await openApp(person, `/accounts/${id}`)
  fireEvent.click(await screen.findByRole('button', { name: 'adjust balance' }))
  return within(await screen.findByRole('dialog', { name: 'adjust balance' }))
}

it('adds what is missing, and takes it off again', async () => {
  const id = await account('checking', 'checking', 48_000)
  const sheet = await openSheet(id)
  expect(document.activeElement).toBe(sheet.getByLabelText('real balance'))
  expect(sheet.getByText('the app has $480.00.')).toBeTruthy()
  // Everything has cleared, so there's only one balance to compare with.
  expect(sheet.queryByRole('group', { name: 'compare it with' })).toBeNull()

  type('500')
  expect(sheet.getByText('the app has $480.00. saving adds $20.00.')).toBeTruthy()
  type('450.50')
  expect(sheet.getByText('the app has $480.00. saving takes off $29.50.')).toBeTruthy()
  tap('save')
  await closed()
  expect(await balances(id)).toEqual([45_050, 45_050])
  await waitFor(() => expect(figure('current balance')).toBe('current balance$450.50'))
  const today = within(await screen.findByRole('region', { name: 'today' }))
  expect(today.getByRole('listitem').textContent).toBe('adjustment-$29.50cleared · balance $450.50')

  expect(screen.getByText('adjusted checking by -$29.50.')).toBeTruthy()
  tap('undo')
  await waitFor(() => expect(figure('current balance')).toBe('current balance$480.00'))
})

it('goes by what a card owes', async () => {
  const id = await account('visa', 'credit', -20_000)
  const sheet = await openSheet(id)
  expect(sheet.getByRole('button', { name: 'money i owe' }).getAttribute('aria-pressed')).toBe('true')
  type('250')
  expect(sheet.getByText('the app has -$200.00. saving takes off $50.00.')).toBeTruthy()
  tap('money i have')
  expect(sheet.getByText('the app has -$200.00. saving adds $450.00.')).toBeTruthy()
  tap('money i owe')
  tap('save')
  await closed()
  expect(await balances(id)).toEqual([-25_000, -25_000])
})

it('can go by only what has cleared', async () => {
  const id = await account('checking', 'checking', 10_000)
  await spend(id, 3_000)
  const sheet = await openSheet(id)
  expect(sheet.getByText('the app has $70.00.')).toBeTruthy()
  tap('cleared only')
  // The bank hasn't seen the $30.00 yet, so it isn't missing.
  type('100')
  expect(sheet.getByText("the app has $100.00 too. there's nothing to adjust.")).toBeTruthy()
  type('98')
  tap('save')
  await closed()
  expect(await balances(id)).toEqual([6_800, 9_800])
})

it('only has one balance to compare for cash', async () => {
  const id = await account('tin', 'cash', 4_000)
  await spend(id, 500)
  const sheet = await openSheet(id)
  expect(sheet.queryByRole('group', { name: 'compare it with' })).toBeNull()
  type('0')
  expect(sheet.getByText('the app has $35.00. saving takes off $35.00.')).toBeTruthy()
  tap('save')
  await closed()
  expect((await balances(id))[0]).toBe(0)
})

it('says what is wrong with what was typed', async () => {
  const sheet = await openSheet(await account('checking', 'checking', 10_000))
  const { length: before } = person.server.ran
  tap('save')
  expect(await sheet.findByText("type what's really there. it can be 0.")).toBeTruthy()
  type('12.345')
  tap('save')
  expect(await sheet.findByText("that isn't an amount.")).toBeTruthy()
  type('100')
  tap('save')
  expect(await sheet.findByText("it already matches, so there's nothing to adjust.")).toBeTruthy()
  expect(person.server.ran.length).toBe(before)
})

it('adjusts nothing until the difference is known to be right', async () => {
  const id = await account('checking', 'checking', 10_000)
  const sheet = await openSheet(id)
  type('120')

  person.server.fault = 'down'
  tap('save')
  expect(await sheet.findByText("this needs a connection, to check the app's balance first.")).toBeTruthy()
  person.server.fault = null

  // Entered on another device since.
  await spend(id, 1_500)
  tap('save')
  expect(await sheet.findByText("the app's balance changed just now. check the difference again.")).toBeTruthy()
  expect(sheet.getByText('the app has $85.00. saving adds $35.00.')).toBeTruthy()
  expect(await balances(id)).toEqual([8_500, 10_000])

  tap('save')
  await closed()
  expect((await balances(id))[0]).toBe(12_000)
})

it('waits for changes that were not sent yet', async () => {
  const id = await account('checking', 'checking', 10_000)
  await openApp(person, `/accounts/${id}`)
  await screen.findByRole('button', { name: 'adjust balance' })
  person.server.beforeCommand = () => {
    person.server.fault = 'down'
  }
  tap('add transaction')
  const form = within(await screen.findByRole('dialog', { name: 'add transaction' }))
  fireEvent.change(form.getByLabelText('amount'), { target: { value: '25' } })
  fireEvent.change(form.getByLabelText('category'), { target: { value: food } })
  fireEvent.click(form.getByRole('button', { name: 'save' }))
  await closed()
  person.server.fault = null

  // Reading works again, but the $25.00 is still only here.
  tap('adjust balance')
  type('75')
  tap('save')
  expect(await screen.findByText(/^the app's balance doesn't have your latest changes yet/)).toBeTruthy()
  person.server.beforeCommand = null
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(screen.getByText("the app has $75.00 too. there's nothing to adjust.")).toBeTruthy())
})
