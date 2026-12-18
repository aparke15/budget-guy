// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { ChangesStatus } from '../changes.tsx'
import { formatCents } from '@kit/budget-core/money'
import { saveAccount, saveCategory, saveTransaction } from '@kit/budget-core/data/commands'
import { useAccounts, useBalances, useCategories, useCommands, useRegister } from '@kit/budget-core/data/hooks'
import { newId } from '@kit/budget-core/data/ids'
import { BudgetProvider } from './provider.tsx'
import type { Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, testServer, type TestServer } from '@kit/budget-core/data/testing'

configure({ asyncUtilTimeout: 8000 })

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let userId: string
let ledgerId: string
let server: TestServer
let checking: string
let food: string

beforeEach(async () => {
  ;({ userId, ledgerId, server } = await newPerson(pg))
  const run = async (command: { name: string; args: object }) =>
    (await server.command(command.name, { ...command.args, command_id: newId() })) as Rows
  checking = (await run(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))).account!.id
  food = (await run(saveCategory(ledgerId, { name: 'food', kind: 'expense' }))).category!.id
  await run(saveTransaction(ledgerId, { kind: 'opening', date: '2026-12-01', lines: [{ account_id: checking, amount_cents: 10_000 }] }))
})
afterEach(cleanup)

/** A small screen that uses every read. */
function Screen() {
  const accounts = useAccounts()
  const categories = useCategories()
  const balances = useBalances()
  const register = useRegister(checking)
  const { saveTransaction } = useCommands()
  const balance = balances.data?.get(checking)
  const add = () =>
    void saveTransaction({ kind: 'standard', date: '2026-12-02', payee: 'coffee', lines: [{ account_id: checking, category_id: food, amount_cents: -450 }] })
  return (
    <>
      <ChangesStatus />
      <p>accounts: {accounts.data?.map((a) => a.name).join()}</p>
      <p>categories: {categories.data?.map((c) => c.name).join()}</p>
      <p>
        balance: {balance && formatCents(balance.current_cents, 'USD')}
        {balance?.outdated && ' (outdated)'}
      </p>
      <ul>
        {register.data?.map((row) => (
          <li key={row.transaction.id}>
            {row.transaction.payee ?? row.transaction.kind} {formatCents(row.amount_cents, 'USD')} {row.transaction.waiting && 'waiting'}
          </li>
        ))}
      </ul>
      <button onClick={add}>add</button>
    </>
  )
}

const open = (with_ = server) =>
  render(
    <StrictMode>
      <BudgetProvider userId={userId} server={with_}>
        <Screen />
      </BudgetProvider>
    </StrictMode>,
  )
const rows = () => screen.getAllByRole('listitem').map((li) => li.textContent?.trim())

it('reads the budget, and shows a new transaction and its effect on the balance', async () => {
  open()
  await screen.findByText('balance: $100.00')
  expect(screen.getByText('accounts: checking')).toBeTruthy()
  expect(screen.getByText('categories: food')).toBeTruthy()
  fireEvent.click(screen.getByText('add'))
  await screen.findByText('balance: $95.50')
  expect(rows()).toEqual(['coffee -$4.50', 'opening $100.00'])
  expect(screen.queryByRole('status')).toBeNull()
})

it('opens without a connection, keeps what is added, and sends it later', async () => {
  open()
  await screen.findByText('balance: $100.00')
  await screen.findByText(/^opening/)
  // Closed as soon as everything shows.
  cleanup()

  const offline = testServer(pg, userId)
  offline.fault = 'down'
  open(offline)
  await screen.findByText('balance: $100.00')
  fireEvent.click(screen.getByText('add'))
  // The transaction shows. The balance doesn't count it yet, and says so.
  await screen.findByText('balance: $100.00 (outdated)')
  expect(rows()).toEqual(['coffee -$4.50 waiting', 'opening $100.00'])

  const status = await screen.findByRole('status')
  expect(status.textContent).toBe('1 change waiting to be sent')
  fireEvent.click(within(status).getByRole('button'))
  expect(within(screen.getByRole('dialog')).getByText('coffee, -$4.50')).toBeTruthy()

  offline.fault = null
  window.dispatchEvent(new Event('online'))
  await screen.findByText('balance: $95.50')
  expect(rows()).toEqual(['coffee -$4.50', 'opening $100.00'])
  expect(screen.getByText('everything is saved.')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})

it('lists a change that was refused later, until it is sorted out', async () => {
  const offline = testServer(pg, userId)
  open(offline)
  await screen.findByText('balance: $100.00')
  await screen.findByText(/^opening/)
  offline.fault = 'down'
  fireEvent.click(screen.getByText('add'))
  await screen.findByRole('status')
  // The server turns it down once it arrives.
  const { command } = offline
  offline.command = async () => ({ issues: [{ code: 'not-found', message: 'that account no longer exists.' }] })
  offline.fault = null
  window.dispatchEvent(new Event('online'))
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe("1 change couldn't be saved"))
  expect(rows()).toEqual(['opening $100.00'])

  fireEvent.click(within(screen.getByRole('status')).getByRole('button'))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText('that account no longer exists.')).toBeTruthy()
  offline.command = command
  fireEvent.click(dialog.getByRole('button', { name: 'try again' }))
  await screen.findByText('balance: $95.50')
})

it('says what it needs when a new device has no connection', async () => {
  server.fault = 'down'
  open()
  // The device is online, so it's the server.
  await screen.findByRole('heading', { name: "your budget can't be reached" })
  cleanup()

  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  open()
  await screen.findByRole('heading', { name: "you're offline" })
  vi.restoreAllMocks()
  server.fault = null
  fireEvent.click(screen.getByRole('button', { name: 'try again' }))
  await screen.findByText('balance: $100.00')
})
