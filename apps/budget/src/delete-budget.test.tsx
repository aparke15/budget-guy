// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount } from '@kit/budget-core/data/commands'
import { WebDevice } from '@kit/budget-core/web/device'
import { newId } from '@kit/budget-core/data/ids'
import { newPerson, startBudgetDatabase, testServer, until, type TestServer } from '@kit/budget-core/data/testing'
import { openApp } from './screens/testing.tsx'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let userId: string
let ledgerId: string
let server: TestServer
beforeEach(async () => {
  ;({ userId, ledgerId, server } = await newPerson(pg))
  const { name, args } = saveAccount(ledgerId, { name: 'old checking', type: 'checking' })
  await server.command(name, { ...args, command_id: newId() })
  server.ran.length = 0
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path?: string) => openApp({ userId, server }, path)
const ledgerNow = async () => (await testServer(pg, userId).ledger('UTC')).id
/** Everything this device has kept, as text. */
async function onDevice(): Promise<string> {
  const device = new WebDevice(userId)
  const kept = await device.use(async (db) => [await db.getAll('entries'), await db.getAll('cache')])
  device.close()
  return JSON.stringify(kept)
}

async function sheet() {
  fireEvent.click(await screen.findByRole('button', { name: 'delete budget' }))
  return within(await screen.findByRole('dialog', { name: 'delete your budget?' }))
}
const type = (dialog: Awaited<ReturnType<typeof sheet>>, word: string) =>
  fireEvent.change(dialog.getByLabelText('type delete to go ahead'), { target: { value: word } })
const confirm = (dialog: Awaited<ReturnType<typeof sheet>>) => fireEvent.click(dialog.getByRole('button', { name: 'delete my budget' }))

it('deletes the budget once it is asked for in writing, and starts an empty one', async () => {
  const { router } = await open('/accounts')
  await screen.findByText('old checking')
  await until(async () => (await onDevice()).includes('old checking'))
  await router.navigate('/more')
  const dialog = await sheet()
  type(dialog, 'delet')
  confirm(dialog)
  expect(server.ran).toEqual([])

  type(dialog, ' Delete')
  confirm(dialog)
  await screen.findByText('your budget is deleted. this is a new one.')
  expect(await screen.findByText(/^start with the accounts you use/)).toBeTruthy()
  expect(router.state.location.pathname).toBe('/')
  expect(await ledgerNow()).not.toBe(ledgerId)
  const kept = await onDevice()
  expect(kept).not.toContain('old checking')
  expect(kept).not.toContain(ledgerId)

  // The new one works.
  await router.navigate('/accounts')
  fireEvent.click(await screen.findByRole('button', { name: 'add account' }))
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByLabelText('name'), { target: { value: 'new checking' } })
  fireEvent.click(form.getByRole('button', { name: 'save' }))
  await until(async () => (await server.accounts(await ledgerNow())).some(({ name }) => name === 'new checking'))
})

it('can be changed your mind about', async () => {
  await open('/more')
  const dialog = await sheet()
  type(dialog, 'delete')
  fireEvent.click(dialog.getByRole('button', { name: 'keep my budget' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(server.ran).toEqual([])
})

it("deletes nothing without a connection, and says it can't tell", async () => {
  await open('/more')
  const dialog = await sheet()
  server.fault = 'down'
  type(dialog, 'delete')
  confirm(dialog)
  expect(await dialog.findByText("your budget may not be deleted. the server didn't answer, so this device can't tell. try again once there's a connection: trying again is safe.")).toBeTruthy()
  server.fault = null
  expect(await ledgerNow()).toBe(ledgerId)
  expect(await server.accounts(ledgerId)).toHaveLength(1)
})

it('can be sent again when the answer was lost, without deleting what came after', async () => {
  await open('/more')
  const dialog = await sheet()
  server.fault = 'deaf'
  type(dialog, 'delete')
  confirm(dialog)
  // It may have gone through, and the words say so.
  await dialog.findByText(/^your budget may not be deleted\. .* trying again is safe\.$/)
  server.fault = null
  // Another device has already started on the new one.
  const next = await ledgerNow()
  expect(next).not.toBe(ledgerId)

  confirm(dialog)
  await screen.findByText('your budget is deleted. this is a new one.')
  expect(new Set(server.ran.map(({ command_id }) => command_id)).size).toBe(1)
  expect(server.ran).toHaveLength(2)
  expect(await ledgerNow()).toBe(next)
})

it('lets go of a budget that was deleted on another device, with what was never sent', async () => {
  await open('/accounts')
  await screen.findByText('old checking')
  await until(async () => (await onDevice()).includes('old checking'))
  // Entered without a connection, and still waiting.
  server.fault = 'down'
  fireEvent.click(screen.getByRole('button', { name: 'add account' }))
  const form = within(screen.getByRole('dialog'))
  fireEvent.change(form.getByLabelText('name'), { target: { value: 'never sent' } })
  fireEvent.click(form.getByRole('button', { name: 'save' }))
  await screen.findByText(/waiting to be sent/)
  cleanup()

  await testServer(pg, userId).command('delete_budget_data', { command_id: newId() })
  // Without a connection it can't know yet.
  await open('/accounts')
  expect(await screen.findByText('old checking')).toBeTruthy()
  cleanup()

  server.fault = null
  await open('/')
  expect(await screen.findByText(/^start with the accounts you use/)).toBeTruthy()
  await until(async () => !/old checking|never sent/.test(await onDevice()))
  expect(await onDevice()).not.toContain(ledgerId)
  expect(screen.queryByText(/couldn't be saved|waiting to be sent/)).toBeNull()
})
