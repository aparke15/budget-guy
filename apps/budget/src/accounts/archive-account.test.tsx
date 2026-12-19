// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveRule, stopRule, type Command, type RuleInput } from '@kit/budget-core/data/commands'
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
const weekly = async (name: string, over: Partial<RuleInput> = {}) => {
  const input = {
    ...{ account_id: visa, kind: 'standard', name, payee: name, category_id: home, amount_cents: -1_000 },
    ...{ frequency: 'weekly', day_of_week: new Date(`${day(3)}T00:00Z`).getUTCDay(), start_date: day(-2) },
    ...over,
  } as RuleInput
  return (await run(saveRule(person.ledgerId, input))).recurring_rule!
}
const payment = { account_id: undefined, kind: 'transfer', payee: null, category_id: null, amount_cents: 5_000 } as const

const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const isArchived = async () => (await person.server.accounts(person.ledgerId)).find(({ id }) => id === visa)!.archived_at !== null
const ends = async () => Object.fromEntries((await person.server.rules(person.ledgerId)).map(({ name, end_date }) => [name, end_date]))

/** Opens visa's page and asks to archive it. */
async function askToArchive() {
  await openApp(person, `/accounts/${visa}`)
  await screen.findByRole('link', { name: /^recurring transactions \(/ })
  tap('edit')
  tap('archive this account')
  return within(await screen.findByRole('group', { name: 'archive visa?' }))
}

it('stops what still falls on an account, and archives it', async () => {
  await weekly('streaming')
  await weekly('card payment', { ...payment, account_id: checking, to_account_id: visa })
  await weekly('gym', { start_date: day(3) })
  // These have nothing to stop here.
  await weekly('rent', { account_id: checking })
  await weekly('old one', { start_date: day(-60), end_date: day(-30) })
  const question = await askToArchive()
  expect(question.getByText(/^3 recurring transactions still use this account/)).toBeTruthy()
  const listed = question.getAllByRole('listitem').map((item) => item.textContent)
  expect(listed).toHaveLength(3)
  expect(listed[0]).toMatch(/^card paymentevery .*transfer from checking$/)
  expect(listed[1]).toMatch(/^gymevery .*from .*homeit hasn't started, so stopping it removes it for good\.$/)
  expect(listed[2]).toMatch(/^streamingevery .*home$/)

  tap('stop them and archive')
  await closed()
  expect(await screen.findByText('visa is archived, and its recurring transactions have ended.')).toBeTruthy()
  await until(isArchived)
  expect(await ends()).toEqual({ streaming: day(0), 'card payment': day(0), rent: null, 'old one': day(-30) })
})

it('can leave them running', async () => {
  await weekly('streaming')
  const question = await askToArchive()
  expect(question.getByText(/^1 recurring transaction still uses this account/)).toBeTruthy()
  expect(question.queryByText(/hasn't started/)).toBeNull()
  tap('archive and leave it running')
  await closed()
  expect(await screen.findByText('visa is archived.')).toBeTruthy()
  await until(isArchived)
  expect(await ends()).toEqual({ streaming: null })
})

it('changes nothing until it is told to', async () => {
  await weekly('gym', { start_date: day(3) })
  person.server.ran = []
  const question = await askToArchive()
  // None of them can be stopped, so it doesn't offer that.
  expect(question.getByRole('button', { name: 'remove it and archive' })).toBeTruthy()
  expect(document.activeElement).toBe(question.getByRole('button', { name: "don't archive" }))
  tap("don't archive")
  expect(screen.getByRole('button', { name: 'archive this account' })).toBeTruthy()
  expect(person.server.ran).toEqual([])
})

it('mentions what is due, which stays to be posted or skipped', async () => {
  await weekly('streaming', { day_of_week: new Date(`${day(-1)}T00:00Z`).getUTCDay() })
  const question = await askToArchive()
  expect(await question.findByText("what's already due stays either way, for you to post or skip.")).toBeTruthy()
})

it('archives nothing, and removes nothing, when something could not be stopped', async () => {
  const streaming = await weekly('streaming')
  await weekly('gym', { start_date: day(3) })
  await askToArchive()
  // Another device got to it first.
  await run(stopRule(streaming, day(30)))
  tap('stop them and archive')
  expect((await screen.findByRole('alert')).textContent).toMatch(/changed/)
  expect(await isArchived()).toBe(false)
  expect(await ends()).toEqual({ streaming: day(30), gym: null })
})

it('works offline, and sends all of it later', async () => {
  await weekly('streaming')
  await askToArchive()
  person.server.fault = 'down'
  tap('stop it and archive')
  await closed()
  expect(await screen.findByText('credit card, archived')).toBeTruthy()

  person.server.fault = null
  expect(await isArchived()).toBe(false)
  fireEvent(window, new Event('online'))
  await until(isArchived)
  expect(await ends()).toEqual({ streaming: day(0) })
})

it("doesn't archive before it knows what still uses the account", async () => {
  await weekly('streaming')
  // Recurring transactions never arrive, and nothing is kept on the device.
  person.server.rules = () => new Promise(() => undefined)
  person.server.ran = []
  await openApp(person, `/accounts/${visa}`)
  fireEvent.click(await screen.findByRole('button', { name: 'edit' }))
  const archive = await screen.findByRole('button', { name: 'archive this account' })
  expect(archive.hasAttribute('disabled')).toBe(true)
  expect(archive.getAttribute('aria-describedby')).toBeTruthy()
  expect(document.getElementById(archive.getAttribute('aria-describedby')!)!.textContent).toMatch(/^this device hasn't loaded your recurring transactions yet/)
  fireEvent.click(archive)
  expect(screen.queryByRole('group', { name: 'archive visa?' })).toBeNull()
  expect(person.server.ran).toEqual([])
  expect(await isArchived()).toBe(false)
})
