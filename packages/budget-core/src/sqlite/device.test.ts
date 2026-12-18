import type { PGlite } from '@kit/testing'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { openBudget, type Budget } from '../data/budget.ts'
import { saveAccount } from '../data/commands.ts'
import { deviceDataOf, type Entry, type NewEntry, type Platform } from '../data/device.ts'
import { newPerson, startBudgetDatabase, until, type TestServer } from '../data/testing.ts'
import { sqliteStorage } from './device.ts'
import { nodeFiles } from './testing.ts'

/* The phone's storage, on real SQLite, and the outbox on top of it against the real SQL. */

const ANN = '0193b3a0-0000-7000-8000-00000000000a'
const BEN = '0193b3a0-0000-7000-8000-00000000000b'

let files: ReturnType<typeof nodeFiles>
let platform: Platform
let online: boolean
let comeOnline: () => void
let comeToFront: () => void

beforeEach(() => {
  files = nodeFiles()
  online = true
  platform = {
    storage: sqliteStorage(files),
    connectivity: {
      isOnline: () => online,
      onOnline: (listener) => {
        comeOnline = listener
        return () => undefined
      },
    },
    lifecycle: {
      onForeground: (listener) => {
        comeToFront = listener
        return () => undefined
      },
    },
  }
})

const entry = (id: string, state: Entry['state'] = 'waiting'): NewEntry => ({ id, name: 'save_account', args: { n: 1 }, record: id, rows: {}, madeAt: 1, state })

it('keeps entries in the order they were made, and never uses a number twice', async () => {
  const device = platform.storage.open(ANN)
  await device.rewrite(() => ({ add: [entry('a'), entry('b')] }))
  const [a, b] = await device.entries()
  expect([a, b]).toMatchObject([{ id: 'a', seq: 1, args: { n: 1 } }, { id: 'b', seq: 2 }])

  await device.rewrite((now) => ({ put: [{ ...now[0]!, state: 'saved', savedAt: 5 }], remove: [now[1]!], add: [entry('c')] }))
  expect(await device.entries()).toMatchObject([
    { id: 'a', seq: 1, state: 'saved', savedAt: 5 },
    { id: 'c', seq: 3 },
  ])
  device.close()

  // After a restart.
  const again = platform.storage.open(ANN)
  expect((await again.entries()).map((e) => e.id)).toEqual(['a', 'c'])
  again.close()
})

it('changes all of the entries or none', async () => {
  const device = platform.storage.open(ANN)
  await device.rewrite(() => ({ add: [entry('a')] }))
  await expect(
    device.rewrite(() => {
      throw new Error('changed its mind')
    }),
  ).rejects.toThrow('changed its mind')
  // A write that fails half way: the second put can't be turned into JSON.
  const loop: Record<string, unknown> = {}
  loop['self'] = loop
  await expect(device.rewrite((now) => ({ remove: now, add: [entry('b'), { ...entry('c'), args: loop }] }))).rejects.toThrow()
  expect((await device.entries()).map((e) => e.id)).toEqual(['a'])
  device.close()
})

it('keeps what each query read last, and drops a copy it cannot read', async () => {
  const device = platform.storage.open(ANN)
  await device.save('["accounts"]', { version: 1, key: ['accounts'], data: { rows: [1] }, updatedAt: 1 })
  await device.save('["accounts"]', { version: 1, key: ['accounts'], data: { rows: [1, 2] }, updatedAt: 2 })
  await device.save('["ledger"]', { version: 1, key: ['ledger'], data: 'x', updatedAt: 3 })
  expect(await device.saved()).toEqual([
    { version: 1, key: ['accounts'], data: { rows: [1, 2] }, updatedAt: 2 },
    { version: 1, key: ['ledger'], data: 'x', updatedAt: 3 },
  ])
  device.close()
})

it("keeps people apart, counts what isn't saved, and deletes everything of everyone", async () => {
  const [ann, ben] = [platform.storage.open(ANN), platform.storage.open(BEN)]
  await ann.rewrite(() => ({ add: [entry('a'), entry('b', 'saved'), entry('c', 'refused')] }))
  await ben.rewrite(() => ({ add: [entry('d')] }))
  expect((await ben.entries()).map((e) => e.id)).toEqual(['d'])
  expect((await platform.storage.everyone()).sort()).toEqual([ANN, BEN])

  const data = deviceDataOf(platform.storage)
  expect(await data.unsavedChanges()).toBe(3)

  const cleared = vi.fn()
  ann.listen({ changed: () => undefined, cleared })
  await data.clear()
  expect(cleared).toHaveBeenCalledOnce()
  expect(await platform.storage.everyone()).toEqual([])
  expect(files.opened).toBe(0)
  await expect(ann.entries()).rejects.toThrow()
  // Nothing comes back with the next person to use the same id.
  const again = platform.storage.open(ANN)
  expect(await again.entries()).toEqual([])
  again.close()
})

it('refuses an id that could name a file somewhere else', () => {
  expect(() => platform.storage.open('../../etc')).toThrow()
})

it('tells the others open for the same person, and runs one piece of work at a time', async () => {
  const [one, two, other] = [platform.storage.open(ANN), platform.storage.open(ANN), platform.storage.open(BEN)]
  const heard = [vi.fn(), vi.fn(), vi.fn()]
  ;[one, two, other].forEach((device, i) => device.listen({ changed: heard[i]!, cleared: () => undefined }))
  one.tellChanged()
  expect(heard.map((fn) => fn.mock.calls.length)).toEqual([0, 1, 0])

  const order: string[] = []
  const slow = one.alone(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20))
    order.push('first')
  })
  const quick = two.alone(async () => void order.push('second'))
  await Promise.all([slow, quick])
  expect(order).toEqual(['first', 'second'])
  for (const device of [one, two, other]) device.close()
})

// The outbox on top of it -------------------------------------------------------------------------

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

it('keeps a change made offline through a restart, and sends it once when the connection is back', async () => {
  const { userId, server, ledgerId } = await newPerson(pg)
  const open = (): Promise<Budget> => openBudget({ userId, server: server as TestServer, platform })
  let budget = await open()

  online = false
  const made = await budget.outbox.send(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))
  expect(made.status).toBe('waiting')
  expect(server.ran).toEqual([])
  await budget.queries.fetchQuery({ queryKey: ['accounts', ledgerId], queryFn: async () => ({ asOf: Date.now(), rows: await server.accounts(ledgerId) }) })
  await until(async () => (await platform.storage.open(userId).saved()).length === 1)
  budget.close()

  // The app, opened again, still offline.
  budget = await open()
  expect(budget.outbox.state.entries).toMatchObject([{ name: 'save_account', state: 'waiting' }])
  expect(budget.queries.getQueryData(['accounts', ledgerId])).toMatchObject({ rows: [] })
  expect(await deviceDataOf(platform.storage).unsavedChanges()).toBe(1)

  online = true
  comeOnline()
  await until(() => budget.outbox.state.entries[0]?.state === 'saved')
  comeToFront()
  await budget.outbox.flush()
  expect(server.ran).toHaveLength(1)
  expect((await server.accounts(ledgerId)).map((account) => account.name)).toEqual(['checking'])

  // Signing out closes the budget and leaves nothing.
  const cleared = vi.fn()
  budget.close()
  budget = await openBudget({ userId, server, platform, onCleared: cleared })
  await deviceDataOf(platform.storage).clear()
  expect(cleared).toHaveBeenCalledOnce()
  expect(await platform.storage.everyone()).toEqual([])
  await expect(budget.outbox.send(saveAccount(ledgerId, { name: 'savings', type: 'savings' }))).rejects.toThrow()
})
