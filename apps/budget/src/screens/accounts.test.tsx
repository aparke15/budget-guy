// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveTransaction, type Command } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, until, type TestServer } from '@kit/budget-core/data/testing'
import { todayIn } from '@kit/budget-core/dates'
import { openApp } from './testing.tsx'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer; ledgerId: string }
beforeEach(async () => {
  person = await newPerson(pg)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const run = async (command: Command) =>
  (await person.server.command(command.name, { ...command.args, command_id: newId() })) as Rows
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const dialog = (name: string) => screen.findByRole('dialog', { name })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

it('adds accounts with what is in them, and what is owed', async () => {
  await openApp(person, '/accounts')
  expect(await screen.findByText(/add the accounts you use/)).toBeTruthy()

  tap('add account')
  expect(document.activeElement).toBe(screen.getByLabelText('name'))
  type('name', 'everyday')
  type('amount', '1,250.50')
  tap('save')
  await closed()
  expect((await screen.findByRole('link', { name: /everyday/ })).textContent).toBe('everydaychecking$1,250.50')
  fireEvent.click(screen.getByRole('link', { name: /everyday/ }))
  // What the bank said is there has cleared.
  await waitFor(() => expect(screen.getByText('cleared', { selector: 'dt' }).parentElement?.textContent).toBe('cleared$1,250.50'))
  fireEvent.click(screen.getByRole('link', { name: 'back to accounts' }))
  await screen.findByRole('heading', { level: 1, name: 'accounts' })

  // A credit card starts on the side that owes.
  tap('add account')
  type('name', 'visa')
  type('type', 'credit')
  type('credit limit', '5000')
  type('amount', '200')
  tap('save')
  await closed()
  await waitFor(() => expect(screen.getByRole('link', { name: /visa/ }).textContent).toBe('visacredit card-$200.00'))
  expect(await person.server.accounts(person.ledgerId)).toMatchObject([{ name: 'everyday' }, { name: 'visa', credit_limit_cents: 500_000 }])
})

it('says what is wrong with an account before anything is sent', async () => {
  await openApp(person, '/accounts')
  tap('add account')
  tap('save')
  expect(await screen.findByText('an account needs a name.')).toBeTruthy()
  expect(screen.getByLabelText('name').getAttribute('aria-invalid')).toBe('true')

  type('name', 'everyday')
  type('amount', '12.345')
  tap('save')
  expect(await screen.findByText("that isn't an amount.")).toBeTruthy()
  type('amount', '12.34')
  type('as of the start of', '')
  tap('save')
  expect(await screen.findByText('pick a date for this balance.')).toBeTruthy()
  expect(person.server.ran).toEqual([])
})

it('adds an account offline, and sends it with its balance later', async () => {
  await openApp(person, '/accounts')
  await screen.findByText(/add the accounts you use/)
  person.server.fault = 'down'
  tap('add account')
  type('name', 'cash tin')
  type('amount', '40')
  tap('save')
  await closed()
  expect(screen.getByRole('link', { name: /cash tin/ }).textContent).toContain('not sent yet')

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(screen.getByRole('link', { name: /cash tin/ }).textContent).toBe('cash tinchecking$40.00'))
})

it('renames an account, archives it and brings it back', async () => {
  await run(saveAccount(person.ledgerId, { name: 'old name', type: 'savings' }))
  const { router } = await openApp(person, '/accounts')
  fireEvent.click(await screen.findByRole('link', { name: /old name/ }))
  await screen.findByRole('heading', { level: 1, name: 'old name' })

  tap('edit')
  type('name', 'new name')
  tap('save')
  expect(await screen.findByRole('heading', { level: 1, name: 'new name' })).toBeTruthy()
  await closed()

  tap('edit')
  tap('archive this account')
  expect(await screen.findByText('savings, archived')).toBeTruthy()
  fireEvent.click(screen.getByRole('link', { name: 'back to accounts' }))
  expect(await screen.findByText('archived (1)')).toBeTruthy()
  expect(router.state.location.pathname).toBe('/accounts')

  fireEvent.click(screen.getByRole('link', { name: /new name/ }))
  await screen.findByRole('heading', { level: 1, name: 'new name' })
  tap('edit')
  tap('bring this account back')
  await until(async () => (await person.server.accounts(person.ledgerId))[0]?.archived_at === null)
})

it('changes the order accounts are listed in, everywhere', async () => {
  for (const name of ['first', 'second', 'third']) await run(saveAccount(person.ledgerId, { name, type: 'checking' }))
  const { length: before } = person.server.ran
  await openApp(person, '/accounts')
  await screen.findByRole('link', { name: /third/ })
  const listed = () => screen.getAllByRole('link', { name: /first|second|third/ }).map((link) => /first|second|third/.exec(link.textContent!)?.[0])
  expect(listed()).toEqual(['first', 'second', 'third'])

  tap('change the order')
  const sheet = within(await dialog('change the order'))
  const rows = () => sheet.getAllByRole('listitem').map((row) => row.textContent)
  const up = sheet.getByRole('button', { name: 'move third up' })
  fireEvent.click(up)
  expect(sheet.getByRole('status').textContent).toBe('third is now 2 of 3')
  fireEvent.click(up)
  expect(rows()).toEqual(['third', 'first', 'second'])
  expect(sheet.getByRole('status').textContent).toBe('third is now 1 of 3')
  // It can't go further. The button stays, so that whoever is on it keeps their place.
  expect(up.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(up)
  fireEvent.click(sheet.getByRole('button', { name: 'move first down' }))
  expect(rows()).toEqual(['third', 'second', 'first'])
  // Nothing is sent until it's saved.
  expect(person.server.ran.length).toBe(before)
  tap('save')
  await closed()
  expect(listed()).toEqual(['third', 'second', 'first'])
  // The one in the middle is where it was.
  expect(person.server.ran.length).toBe(before + 2)
  expect(await person.server.accounts(person.ledgerId)).toMatchObject([{ name: 'third' }, { name: 'second' }, { name: 'first' }])

  // The same order on the dashboard.
  fireEvent.click(screen.getByRole('link', { name: 'dashboard' }))
  await waitFor(() => expect(listed()).toEqual(['third', 'second', 'first']))

  // One that changed on another device is refused, and the sheet says so. The next try has the latest.
  const [third] = await person.server.accounts(person.ledgerId)
  await run(saveAccount(person.ledgerId, { name: 'third', type: 'savings' }, third))
  fireEvent.click(screen.getByRole('link', { name: 'accounts' }))
  fireEvent.click(await screen.findByRole('button', { name: 'change the order' }))
  tap('move third down')
  tap('save')
  expect(await screen.findByText(/this account was changed somewhere else/)).toBeTruthy()
  await screen.findByText('savings')
  tap('save')
  await closed()
  expect(listed()).toEqual(['second', 'third', 'first'])
  expect(await person.server.accounts(person.ledgerId)).toMatchObject([{ name: 'second' }, { name: 'third', type: 'savings' }, { name: 'first' }])
})

it('changes the order offline, with an account that was not sent yet', async () => {
  await run(saveAccount(person.ledgerId, { name: 'checking', type: 'checking' }))
  await openApp(person, '/accounts')
  await screen.findByRole('link', { name: /checking/ })
  // One account has no order to change.
  expect(screen.queryByRole('button', { name: 'change the order' })).toBeNull()
  person.server.fault = 'down'
  tap('add account')
  type('name', 'cash tin')
  tap('save')
  await closed()
  tap('change the order')
  tap('move cash tin up')
  tap('save')
  await closed()
  const names = () => screen.getAllByRole('link', { name: /checking|cash tin/ }).map((link) => /^(cash tin|checking)/.exec(link.textContent!)?.[0])
  expect(names()).toEqual(['cash tin', 'checking'])

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await until(async () => (await person.server.accounts(person.ledgerId)).map(({ name }) => name).join() === 'cash tin,checking')
  await waitFor(() => expect(screen.queryByText('not sent yet')).toBeNull())
  expect(names()).toEqual(['cash tin', 'checking'])
})

it('says so when a change is refused after its form was closed', async () => {
  const account = (await run(saveAccount(person.ledgerId, { name: 'checking', type: 'checking' }))).account!
  await openApp(person, `/accounts/${account.id}`)
  await screen.findByRole('heading', { level: 1, name: 'checking' })
  // Someone renames it on another device, and the answer to this one takes a while.
  await run(saveAccount(person.ledgerId, { name: 'joint', type: 'checking' }, account))
  let answer = () => {}
  const answered = new Promise<void>((resolve) => (answer = resolve))
  person.server.beforeCommand = () => answered

  tap('edit')
  type('name', 'mine')
  tap('save')
  expect(await screen.findByRole('button', { name: 'saving…' })).toBeTruthy()
  tap('close')
  await closed()
  answer()
  expect(await screen.findByText(/^that wasn't saved. this account was changed somewhere else/)).toBeTruthy()
  tap('ok')
  expect(screen.queryByText(/that wasn't saved/)).toBeNull()
})

it("shows an account's transactions under their dates, with the balance after each", async () => {
  const { ledgerId } = person
  const checking = (await run(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))).account!.id
  const savings = (await run(saveAccount(ledgerId, { name: 'savings', type: 'savings' }))).account!.id
  const food = (await run(saveCategory(ledgerId, { name: 'food', kind: 'expense' }))).category!.id
  const home = (await run(saveCategory(ledgerId, { name: 'home', kind: 'expense' }))).category!.id
  const day = (n: number) => todayIn('UTC', new Date(Date.now() + n * 86_400_000))
  const line = { account_id: checking }
  await run(saveTransaction(ledgerId, { kind: 'opening', date: day(-1), lines: [{ ...line, amount_cents: 50_000 }] }))
  await run(
    saveTransaction(ledgerId, {
      kind: 'standard',
      date: day(0),
      payee: 'corner shop',
      memo: 'for the party',
      cleared: true,
      lines: [
        { ...line, category_id: food, amount_cents: -2_000 },
        { ...line, category_id: home, amount_cents: -1_000 },
      ],
    }),
  )
  await run(
    saveTransaction(ledgerId, {
      kind: 'transfer',
      date: day(1),
      lines: [
        { ...line, amount_cents: -10_000 },
        { account_id: savings, amount_cents: 10_000 },
      ],
    }),
  )

  await openApp(person, `/accounts/${checking}`)
  await screen.findByText('corner shop')
  const days = screen.getAllByRole('region').map((section) => [
    within(section).getByRole('heading', { level: 2 }).textContent,
    ...within(section).getAllByRole('listitem').map((row) => row.textContent),
  ])
  expect(days).toEqual([
    ['coming up', 'transfer to savingstomorrow-$100.00'],
    ['today', 'corner shopfood, home · for the party-$30.00cleared · balance $470.00'],
    ['yesterday', 'opening balance+$500.00balance $500.00'],
  ])
  // Tomorrow's transfer isn't in it yet. It's in where the balance is heading.
  expect((await screen.findByText('current balance')).parentElement!.textContent).toBe('current balance$470.00')
  expect((await screen.findByText('in 30 days')).parentElement!.textContent).toBe('in 30 days$370.00')
  expect(screen.getByText('low point, tomorrow').parentElement!.textContent).toBe('low point, tomorrow$370.00')
})

it('says how old a balance is when it cannot be read again', async () => {
  await run(saveAccount(person.ledgerId, { name: 'checking', type: 'checking' }))
  await openApp(person, '/accounts')
  await screen.findByText('$0.00')
  expect(screen.queryByText(/can't update/)).toBeNull()
  cleanup()

  person.server.fault = 'down'
  vi.useFakeTimers({ now: Date.now() + 3 * 86_400_000, toFake: ['Date'] })
  try {
    await openApp(person, '/accounts')
    expect(await screen.findByText(/^can't update right now. this is from [a-z]{3} \d+(,| at) \d+:\d\d [ap]m\.$/)).toBeTruthy()
    expect(screen.getByText('$0.00')).toBeTruthy()
  } finally {
    vi.useRealTimers()
  }
})

it('says so when there is no such account', async () => {
  await openApp(person, `/accounts/${newId()}`)
  expect(await screen.findByRole('heading', { name: 'not found' })).toBeTruthy()
})

it('adds and edits categories, in their groups', async () => {
  await openApp(person, '/more')
  fireEvent.click(await screen.findByRole('link', { name: 'categories' }))
  tap((await screen.findByRole('button', { name: 'add category' })).textContent!)
  await dialog('add category')
  type('name', 'groceries')
  type('group', 'food')
  tap('save')
  await closed()
  expect(await screen.findByRole('heading', { level: 3, name: 'food' })).toBeTruthy()

  tap('add category')
  type('name', 'Groceries')
  tap('save')
  expect(await screen.findByText('there is already a category with this name.')).toBeTruthy()
  type('name', 'pay')
  tap('income')
  tap('save')
  await closed()
  expect(within(await screen.findByRole('region', { name: 'income' })).getByRole('button').textContent).toBe('pay')

  tap('pay')
  await dialog('edit category')
  tap('archive this category')
  expect(await screen.findByText('archived (1)')).toBeTruthy()
})
