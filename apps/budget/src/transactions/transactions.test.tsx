// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { archiveCategory, saveAccount, saveCategory, saveTransaction, type Command } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Category, Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, type TestServer } from '@kit/budget-core/data/testing'
import { openApp } from '../screens/testing.tsx'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer; ledgerId: string }
let checking: string
let savings: string
let food: Category
let home: Category

const run = async (command: Command) => {
  const answer = await person.server.command(command.name, { ...command.args, command_id: newId() })
  if ('issues' in answer) throw new Error(answer.issues[0]?.message)
  return answer as Rows
}

beforeEach(async () => {
  person = await newPerson(pg)
  const { ledgerId } = person
  checking = (await run(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))).account!.id
  savings = (await run(saveAccount(ledgerId, { name: 'savings', type: 'savings' }))).account!.id
  food = (await run(saveCategory(ledgerId, { name: 'food', kind: 'expense' }))).category!
  home = (await run(saveCategory(ledgerId, { name: 'home', kind: 'expense' }))).category!
  await run(saveCategory(ledgerId, { name: 'pay', kind: 'income' }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const picked = (label: string) => (field(label) as HTMLSelectElement).selectedOptions[0]?.textContent
const field = (label: string, n = 0) => screen.getAllByLabelText<HTMLInputElement | HTMLSelectElement>(label)[n]!
const type = (label: string, value: string, n?: number) => fireEvent.change(field(label, n), { target: { value } })
const pick = (label: string, option: string, n?: number) =>
  type(label, within(field(label, n)).getByRole<HTMLOptionElement>('option', { name: option }).value, n)
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
/** What the database has for an account: each transaction's payee, then its lines' amounts. */
const stored = async (account: string) =>
  (await person.server.register(account, null)).map(({ transaction }) => [transaction.payee ?? transaction.kind, ...transaction.lines.map((line) => line.amount_cents)])

/** Opens an account and waits for what the form needs. */
async function openAccount(account = checking) {
  await openApp(person, `/accounts/${account}`)
  await screen.findByText('current balance')
}
async function startAdding() {
  tap('add transaction')
  await screen.findByRole('dialog', { name: 'add transaction' })
  await waitFor(() => expect(within(screen.getAllByLabelText('category')[0]!).getAllByRole('option').length).toBeGreaterThan(2))
}

it('adds what was spent, shows it, and takes it back', async () => {
  await openAccount(savings)
  await startAdding()
  expect(document.activeElement).toBe(field('amount'))
  // From an account's page, it starts on that account.
  expect(field('account').value).toBe(savings)
  type('amount', '4.50')
  type('paid to', 'corner shop')
  pick('category', 'food')
  tap('save')
  await closed()
  expect(await screen.findByText('added corner shop, -$4.50.')).toBeTruthy()
  expect((await screen.findByRole('button', { name: /^corner shop/ })).textContent).toContain('food-$4.50')
  expect(await stored(savings)).toEqual([['corner shop', -450]])

  tap('undo')
  await waitFor(() => expect(screen.queryByRole('button', { name: /^corner shop/ })).toBeNull())
  await waitFor(async () => expect(await stored(savings)).toEqual([]))
})

it('says what is missing, next to each field', async () => {
  await openAccount()
  await startAdding()
  tap('save')
  expect(await screen.findByText('a transaction needs an amount.')).toBeTruthy()
  expect(screen.getByText('pick a category for this transaction.')).toBeTruthy()
  expect(field('category').getAttribute('aria-invalid')).toBe('true')
  type('amount', '4.505')
  tap('save')
  expect(await screen.findByText("that isn't an amount.")).toBeTruthy()
  expect(await stored(checking)).toEqual([])
})

it('moves money between accounts', async () => {
  await openAccount()
  await startAdding()
  tap('transfer')
  // There's only one other account it could go to.
  expect(field('into').value).toBe(savings)
  type('amount', '100')
  tap('save')
  await closed()
  expect(await screen.findByText('added transfer to savings, -$100.00.')).toBeTruthy()
  expect((await stored(savings))[0]?.slice(1).sort()).toEqual([-10_000, 10_000])
})

it('says what is wrong with a transfer that started as a split', async () => {
  await openAccount()
  await startAdding()
  tap('split between categories')
  tap('transfer')
  tap('save')
  // The split is out of sight, so what's wrong is said where the transfer can show it.
  const amount = field('amount')
  await waitFor(() => expect(amount.getAttribute('aria-invalid')).toBe('true'))
  expect(document.getElementById(amount.getAttribute('aria-describedby')!)!.getAttribute('role')).toBe('alert')
  expect(await stored(checking)).toEqual([])
})

it('never saves what the form stopped showing', async () => {
  await openAccount()
  await startAdding()
  type('amount', '5')
  type('paid to', 'corner shop')
  tap('transfer')
  expect(screen.queryByLabelText('paid to')).toBeNull()
  tap('save')
  await closed()
  expect((await stored(checking))[0]?.[0]).toBe('transfer')

  await startAdding()
  tap('received')
  pick('category', 'pay')
  tap('spent')
  expect(field('category').value).toBe('')
})

it('takes a refund off what was spent', async () => {
  await openAccount()
  await startAdding()
  tap('received')
  const options = within(field('category'))
  expect(within(options.getByRole('group', { name: 'a refund for' })).getAllByRole('option').map((option) => option.textContent)).toEqual(['food', 'home'])
  type('amount', '12')
  pick('category', 'food')
  tap('save')
  await closed()
  expect(await stored(checking)).toEqual([['standard', 1200]])
})

it('splits an amount between categories', async () => {
  await openAccount()
  await startAdding()
  type('amount', '30')
  type('paid to', 'big store')
  pick('category', 'food')
  tap('split between categories')
  type('amount', '20', 1)
  expect(screen.getByText('$10.00 left')).toBeTruthy()
  pick('category', 'home', 1)
  tap('save')
  expect(await screen.findByText("the parts don't add up to the amount.")).toBeTruthy()
  type('amount', '10', 2)
  type('note for this part', 'light bulbs', 1)
  expect(screen.getByText('it adds up.')).toBeTruthy()
  tap('save')
  await closed()
  expect((await stored(checking))[0]?.slice(1).sort()).toEqual([-1000, -2000])

  fireEvent.click(await screen.findByRole('button', { name: /^big storefood, home-\$30.00/ }))
  await screen.findByRole('dialog', { name: 'edit transaction' })
  expect(screen.getAllByRole('group', { name: /^part/ })).toHaveLength(2)
  expect([field('note for this part', 0).value, field('note for this part', 1).value].sort()).toEqual(['', 'light bulbs'])
})

it('adds a category without leaving the form', async () => {
  await openAccount()
  await startAdding()
  type('amount', '9')
  pick('category', 'add a category…')
  const form = await screen.findByRole('dialog', { name: 'add category' })
  fireEvent.change(within(form).getByLabelText('name'), { target: { value: 'fun' } })
  fireEvent.click(within(form).getByRole('button', { name: 'save' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'add category' })).toBeNull())
  // The form behind it is still there, and wasn't sent.
  expect(field('amount').value).toBe('9')
  expect(picked('category')).toBe('fun')
  expect(await stored(checking)).toEqual([])
  tap('save')
  await closed()
  expect(await stored(checking)).toEqual([['standard', -900]])
})

it('fills in what a payee was for last time, until a category is picked', async () => {
  const spend = (payee: string, category_id: string) =>
    run(saveTransaction(person.ledgerId, { kind: 'standard', date: '2026-12-01', payee, lines: [{ account_id: savings, category_id, amount_cents: -100 }] }))
  await spend('Corner Shop', home.id)
  await spend('Corner Shop', food.id)
  await spend('landlord', home.id)
  await run(archiveCategory(home))
  await openAccount(savings)
  await screen.findByRole('button', { name: /^landlord/ })
  await startAdding()
  type('paid to', 'corner shop ')
  expect(field('category').value).toBe(food.id)
  type('paid to', 'somewhere new')
  expect(field('category').value).toBe('')
  // Its category is archived.
  type('paid to', 'landlord')
  expect(field('category').value).toBe('')
  pick('category', 'food')
  type('paid to', 'somewhere else')
  expect(field('category').value).toBe(food.id)
})

it('changes a transaction, deletes it, and brings it back', async () => {
  const lines = [{ account_id: checking, category_id: home.id, amount_cents: -5000 }]
  await run(saveTransaction(person.ledgerId, { kind: 'standard', date: '2026-12-01', payee: 'hardware', memo: 'paint', cleared: true, lines }))
  await run(archiveCategory(home))
  await openAccount()
  fireEvent.click(await screen.findByRole('button', { name: /^hardware/ }))
  // An archived category stays picked on what already has it.
  expect(picked('category')).toBe('home')
  expect([field('amount').value, field('note').value, (field('cleared the bank') as HTMLInputElement).checked]).toEqual(['50.00', 'paint', true])
  type('amount', '55')
  tap('save')
  await closed()
  await waitFor(async () => expect(await stored(checking)).toEqual([['hardware', -5500]]))

  fireEvent.click(await screen.findByRole('button', { name: /^hardware.*-\$55.00/ }))
  tap('delete')
  expect(await screen.findByText('deleted hardware.')).toBeTruthy()
  expect(await stored(checking)).toEqual([])
  tap('undo')
  expect(await screen.findByRole('button', { name: /^hardware.*-\$55.00/ })).toBeTruthy()
  await waitFor(async () => expect(await stored(checking)).toEqual([['hardware', -5500]]))
})

it('corrects an opening balance', async () => {
  await run(saveTransaction(person.ledgerId, { kind: 'opening', date: '2026-12-01', cleared: true, lines: [{ account_id: checking, amount_cents: 1000 }] }))
  await openAccount()
  fireEvent.click(await screen.findByRole('button', { name: /^opening balance/ }))
  await screen.findByRole('dialog', { name: 'edit opening balance' })
  expect(screen.queryByLabelText('category')).toBeNull()
  tap('money i owe')
  tap('save')
  await closed()
  await waitFor(async () => expect(await stored(checking)).toEqual([['opening', -1000]]))
})

it('keeps what is added offline, and edits to it, and sends them later', async () => {
  await openAccount()
  await startAdding()
  person.server.fault = 'down'
  type('amount', '7')
  type('paid to', 'kiosk')
  pick('category', 'food')
  tap('save')
  await closed()
  const row = await screen.findByRole('button', { name: /^kiosk/ })
  expect(row.textContent).toContain('not sent yet')
  fireEvent.click(row)
  type('amount', '8')
  tap('save')
  await closed()
  expect(await screen.findByText('2 changes waiting to be sent')).toBeTruthy()

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await waitFor(async () => expect(await stored(checking)).toEqual([['kiosk', -800]]))
})
