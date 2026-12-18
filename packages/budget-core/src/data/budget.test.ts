import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { onlineManager, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { openBudget, type Budget } from './budget.ts'
import { saveAccount, saveCategory, saveTransaction, setPlan, toTransaction } from './commands.ts'
import { isSetAside } from './device.ts'
import { WebDevice } from '../web/device.ts'
import { deviceData, webPlatform } from '../web/platform.ts'
import type { Account, Category, RegisterRow, Snapshot, Transaction } from './rows.ts'
import { registerWithChanges } from './overlay.ts'
import { newPerson, startBudgetDatabase, testServer, until, type TestServer } from './testing.ts'

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let userId: string
let ledgerId: string
let server: TestServer
let budget: Budget
let account: Account
let category: Category
const opened: Budget[] = []

/** Another tab, or the app after a restart. */
async function open(with_ = server, onCleared?: () => void): Promise<Budget> {
  const tab = await openBudget({ userId, server: with_, platform: webPlatform, ...(onCleared && { onCleared }) })
  opened.push(tab)
  return tab
}

beforeEach(async () => {
  ;({ userId, ledgerId, server } = await newPerson(pg))
  budget = await open()
  const a = await budget.outbox.send(saveAccount(ledgerId, { name: 'checking', type: 'checking' }))
  const c = await budget.outbox.send(saveCategory(ledgerId, { name: 'food', kind: 'expense' }))
  if (a.status !== 'saved' || c.status !== 'saved') throw new Error('the setup was not saved')
  account = a.rows.account!
  category = c.rows.category!
  server.ran = []
})

afterEach(async () => {
  for (const tab of opened.splice(0)) tab.close()
  await deviceData.clear()
  vi.restoreAllMocks()
})

const coffee = (payee = 'coffee', before?: Transaction, cents = -450) =>
  saveTransaction(
    ledgerId,
    { kind: 'standard', date: '2026-12-10', payee, lines: [{ account_id: account.id, category_id: category.id, amount_cents: cents }] },
    before,
  )
const saved = async () => (await server.register(account.id, null)).map((row) => row.transaction.payee)
const states = (tab = budget) => tab.outbox.state.entries.filter((e) => e.name === 'save_transaction').map((e) => e.state)

describe('with a connection', () => {
  it('saves a change and answers with what the server saved', async () => {
    const outcome = await budget.outbox.send(coffee())
    expect(outcome).toMatchObject({ status: 'saved', rows: { txn: { payee: 'coffee', version: 1 } } })
    expect(await saved()).toEqual(['coffee'])
    expect(await deviceData.unsavedChanges()).toBe(0)
  })

  it('hands a refusal to the form that is waiting for it, and keeps nothing', async () => {
    const seen: number[] = []
    budget.outbox.subscribe(() => seen.push(budget.outbox.state.entries.filter(isSetAside).length))
    const outcome = await budget.outbox.send(coffee('nothing', undefined, 0))
    expect(outcome).toMatchObject({ status: 'refused', issues: [{ path: ['lines', 0, 'amount_cents'] }] })
    expect(await deviceData.unsavedChanges()).toBe(0)
    // It never showed up in the list of changes that couldn't be saved either.
    expect(Math.max(...seen)).toBe(0)
  })
})

describe('without a connection', () => {
  it('keeps changes, shows them after a restart, and sends them in order, once', async () => {
    server.fault = 'down'
    const first = await budget.outbox.send(coffee('first'))
    expect(first.status).toBe('waiting')
    const edited = coffee('first, edited', toTransaction(first.status === 'waiting' ? first.rows : {}))
    await budget.outbox.send(edited)
    await budget.outbox.send(coffee('second'))
    expect(budget.outbox.state.trouble).toBe('unreachable')
    budget.close()

    expect(await deviceData.unsavedChanges()).toBe(3)
    budget = await open()
    await until(() => budget.outbox.state.trouble === 'unreachable')
    expect(states()).toEqual(['waiting', 'waiting', 'waiting'])
    expect(await newPerson(pg).then((other) => other.server.accounts(ledgerId))).toEqual([])

    server.fault = null
    await budget.outbox.flush()
    expect(states()).toEqual(['saved', 'saved', 'saved'])
    expect(await saved()).toEqual(['second', 'first, edited'])
    expect(server.ran).toHaveLength(3)
  })

  it('sends again when the answer was lost, without doing it twice', async () => {
    server.fault = 'deaf'
    const made = await budget.outbox.send(coffee())
    expect(made.status).toBe('waiting')
    server.fault = null
    await budget.outbox.flush()
    expect(server.ran).toHaveLength(2)
    expect(server.ran[0]!.command_id).toBe(server.ran[1]!.command_id)
    expect(await saved()).toEqual(['coffee'])
    expect(budget.outbox.state.entries.at(-1)).toMatchObject({ state: 'saved', rows: { txn: { version: 1 } } })

    // An edit, whose second try would be stale if the server ran it again.
    const transaction = toTransaction(budget.outbox.state.entries.at(-1)!.rows)
    server.fault = 'deaf'
    await budget.outbox.send(coffee('tea', transaction))
    server.fault = null
    await budget.outbox.flush()
    expect(states()).toEqual(['saved', 'saved'])
    expect(await saved()).toEqual(['tea'])
  })

  it('tries again by itself', async () => {
    server.fault = 'down'
    await budget.outbox.send(coffee())
    server.fault = null
    await until(() => states()[0] === 'saved')
  })

  it('keeps changes for later when the person has to sign in again', async () => {
    server.fault = 'signed-out'
    expect((await budget.outbox.send(coffee())).status).toBe('waiting')
    expect(budget.outbox.state.trouble).toBe('signed-out')
    expect(states()).toEqual(['waiting'])
  })
})

describe('a change that is refused later', () => {
  /** The same transaction, changed on another device while this one was offline. */
  async function conflict() {
    const made = await budget.outbox.send(coffee())
    const transaction = toTransaction(made.status === 'saved' ? made.rows : {})!
    server.fault = 'down'
    const mine = await budget.outbox.send(coffee('mine', transaction))
    await budget.outbox.send(coffee('mine again', toTransaction(mine.status === 'waiting' ? mine.rows : {})))
    await budget.outbox.send(coffee('another'))
    const theirs = coffee('theirs', transaction)
    await testServer(pg, userId).command(theirs.name, { ...theirs.args, command_id: crypto.randomUUID() })
    server.fault = null
    await budget.outbox.flush()
    return transaction.id
  }

  it('is set aside with the ones made on top of it, and the rest go on', async () => {
    const record = await conflict()
    expect(states()).toEqual(['saved', 'refused', 'held', 'saved'])
    expect(budget.outbox.state.entries.find((e) => e.state === 'refused')).toMatchObject({ record, issues: [{ code: 'stale' }] })
    expect(await saved()).toEqual(['another', 'theirs'])
    expect(await deviceData.unsavedChanges()).toBe(2)
  })

  it('goes through on top of the other change when tried again', async () => {
    const record = await conflict()
    await budget.outbox.retry(record)
    await budget.outbox.flush()
    expect(await saved()).toEqual(['another', 'mine again'])
    expect(await deviceData.unsavedChanges()).toBe(0)
  })

  it('can be discarded', async () => {
    const record = await conflict()
    await budget.outbox.discard(record)
    expect(budget.outbox.state.entries.filter(isSetAside)).toEqual([])
    expect(await saved()).toEqual(['another', 'theirs'])
    expect(await deviceData.unsavedChanges()).toBe(0)
  })

  it("goes through for a month's planned amounts too, each on top of what is there", async () => {
    const [JUNE, JULY] = ['2026-06-01', '2026-07-01']
    const other = await budget.outbox.send(saveCategory(ledgerId, { name: 'rent', kind: 'expense' }))
    const rent = other.status === 'saved' ? other.rows.category!.id : ''
    const food = category.id
    const planned = async (month: string) =>
      Object.fromEntries((await server.plan(ledgerId, month)).map((row) => [row.category_id === food ? 'food' : 'rent', row.planned_cents]))

    server.fault = 'down'
    const mine = setPlan(ledgerId, JUNE, [{ category_id: food, planned_cents: 100 }, { category_id: rent, planned_cents: 200 }])
    const [first] = mine.rows.plan!
    await budget.outbox.send(mine)
    await budget.outbox.send(setPlan(ledgerId, JUNE, [{ category_id: food, planned_cents: 150, before: first! }]))
    await budget.outbox.send(setPlan(ledgerId, JULY, [{ category_id: food, planned_cents: 300 }]))
    const theirs = setPlan(ledgerId, JUNE, [{ category_id: food, planned_cents: 999 }])
    await testServer(pg, userId).command(theirs.name, { ...theirs.args, command_id: crypto.randomUUID() })
    server.fault = null
    await budget.outbox.flush()
    // All of June waits for the person. July doesn't depend on it.
    expect(await planned(JUNE)).toEqual({ food: 999 })
    expect(await planned(JULY)).toEqual({ food: 300 })
    expect(budget.outbox.state.entries.filter(isSetAside).map((e) => e.state)).toEqual(['refused', 'held'])

    await budget.outbox.retry(`plan ${JUNE}`)
    await budget.outbox.flush()
    expect(await planned(JUNE)).toEqual({ food: 150, rent: 200 })
    expect(await deviceData.unsavedChanges()).toBe(0)
  })

  it('holds a change made on top of it while it was being sent', async () => {
    const made = await budget.outbox.send(coffee())
    const transaction = toTransaction(made.status === 'saved' ? made.rows : {})!
    const bad = coffee('bad', { ...transaction, version: 7 })
    let second: Promise<unknown> | undefined
    server.beforeCommand = () => {
      server.beforeCommand = null
      second = budget.outbox.send(coffee('on top', toTransaction(bad.rows)))
      return new Promise((resolve) => setTimeout(resolve, 50))
    }
    expect((await budget.outbox.send(bad)).status).toBe('refused')
    expect(await second).toEqual({ status: 'held' })
    expect(await saved()).toEqual(['coffee'])
  })

  it("doesn't hold up the rest when the server can't make sense of it", async () => {
    server.fault = 'down'
    await budget.outbox.send({ ...coffee('broken'), name: 'no_such_command' })
    await budget.outbox.send(coffee('fine'))
    server.fault = null
    await budget.outbox.flush()
    expect(await saved()).toEqual(['fine'])
    expect(budget.outbox.state.entries.filter(isSetAside)).toMatchObject([{ name: 'no_such_command', issues: [{ code: 'broken' }] }])
  })
})

describe('with two tabs', () => {
  it('sends each change once, and both see it', async () => {
    const other = await open()
    server.fault = 'down'
    await Promise.all([budget.outbox.send(coffee('one')), other.outbox.send(coffee('two')), budget.outbox.send(coffee('three'))])
    await until(() => states().length === 3 && states(other).length === 3)
    server.fault = null
    await Promise.all([budget.outbox.flush(), other.outbox.flush()])
    await until(() => states().every((s) => s === 'saved') && states(other).every((s) => s === 'saved'))
    expect(server.ran).toHaveLength(3)
    expect((await saved()).sort()).toEqual(['one', 'three', 'two'])
  })

  it('answers the form even when the other tab sent the change', async () => {
    const other = await open()
    server.beforeCommand = () => new Promise((resolve) => setTimeout(resolve, 30))
    // The other tab has the lock when this one adds its change.
    const first = other.outbox.send(coffee('one'))
    const second = budget.outbox.send(coffee('two'))
    expect([(await first).status, (await second).status]).toEqual(['saved', 'saved'])
    expect(server.ran).toHaveLength(2)
  })
})

describe('signing out', () => {
  it('leaves nothing on the device and closes every tab', async () => {
    const closed = [vi.fn(), vi.fn()]
    budget.close()
    const tabs = [await open(server, closed[0]), await open(server, closed[1])]
    server.fault = 'down'
    await tabs[0]!.outbox.send(coffee())
    expect(await deviceData.unsavedChanges()).toBe(1)

    await deviceData.clear()
    await until(() => closed.every((fn) => fn.mock.calls.length > 0))
    expect((await indexedDB.databases()).map((db) => db.name)).not.toContain(`budget:${userId}`)
    await expect(tabs[0]!.outbox.send(coffee())).rejects.toThrow()
    expect((await indexedDB.databases()).map((db) => db.name)).not.toContain(`budget:${userId}`)
  })

  it('clears what anyone else left here too, and counts it first', async () => {
    const other = await newPerson(pg)
    const theirs = await openBudget({ userId: other.userId, server: other.server, platform: webPlatform })
    opened.push(theirs)
    other.server.fault = 'down'
    await theirs.outbox.send(saveAccount(other.ledgerId, { name: 'theirs', type: 'cash' }))
    expect(await deviceData.unsavedChanges()).toBe(1)
    await deviceData.clear()
    expect(await indexedDB.databases()).toEqual([])
  })

  it("never shows one person's data to another", async () => {
    server.fault = 'down'
    await budget.outbox.send(coffee())
    const other = await newPerson(pg)
    const theirs = await openBudget({ userId: other.userId, server: other.server, platform: webPlatform })
    opened.push(theirs)
    expect(theirs.outbox.state.entries).toEqual([])
    expect(budget.outbox.state.entries.length).toBeGreaterThan(0)
  })
})

it('reads what waited for a connection once there is one, where reads wait', async () => {
  const phone = await openBudget({ userId, server, platform: { ...webPlatform, pausesReads: true } })
  opened.push(phone)
  onlineManager.setOnline(false)
  try {
    const read = vi.fn(async () => 'read')
    const observer = new QueryObserver(phone.queries, { queryKey: ['anything'], queryFn: read })
    const stop = observer.subscribe(() => undefined)
    expect(observer.getCurrentResult().isPaused).toBe(true)
    onlineManager.setOnline(true)
    await until(() => observer.getCurrentResult().data === 'read')
    expect(read).toHaveBeenCalledTimes(1)
    stop()
  } finally {
    onlineManager.setOnline(true)
  }
})

it('opens a new connection when the device dropped the old one', async () => {
  const device = new WebDevice(userId)
  await device.use(async (db) => db.close())
  expect((await device.entries()).length).toBeGreaterThan(0)
  device.close()
})

it('reads again after a restart when something was saved since it last did', async () => {
  const balances = ['balances', ledgerId]
  const ledger = ['ledger']
  const isOutdated = (tab: Budget, queryKey: string[]) => tab.queries.getQueryState(queryKey)?.isInvalidated
  await budget.queries.fetchQuery({ queryKey: balances, queryFn: async () => ({ asOf: Date.now(), rows: await server.balances(ledgerId) }) })
  await budget.queries.fetchQuery({ queryKey: ledger, queryFn: () => server.ledger('UTC') })
  await until(async () => (await new WebDevice(userId).use((db) => db.count('cache'))) === 2)
  budget.close()
  const restarted = await open()
  expect([isOutdated(restarted, balances), isOutdated(restarted, ledger)]).toEqual([false, false])

  // Closed right after a save, before it could read what that did.
  await restarted.outbox.send(coffee())
  restarted.close()
  const again = await open()
  expect([isOutdated(again, balances), isOutdated(again, ledger)]).toEqual([true, false])
})

it('shows the register the way the server will have it', async () => {
  const read = async (): Promise<Snapshot<RegisterRow>> => ({ asOf: Date.now(), rows: await server.register(account.id, null) })
  const shown = (page: Snapshot<RegisterRow>) =>
    registerWithChanges([page], true, account.id, budget.outbox.state.entries).map((row) => [row.transaction.payee, row.amount_cents, row.transaction.waiting ?? false])

  const made = await budget.outbox.send(coffee('lunch'))
  const lunch = toTransaction(made.status === 'saved' ? made.rows : {})!
  const before = await read()
  await new Promise((resolve) => setTimeout(resolve, 5))

  server.fault = 'down'
  await budget.outbox.send(coffee('dinner', lunch, -2000))
  await budget.outbox.send({
    ...saveTransaction(ledgerId, {
      kind: 'opening',
      date: '2026-12-10',
      payee: 'opening',
      lines: [{ account_id: account.id, amount_cents: 100_000 }],
    }),
  })
  expect(shown(before)).toEqual([
    ['dinner', -2000, true],
    ['opening', 100_000, true],
  ])

  // Once saved, an old copy of the register still shows them, and a new one shows the same.
  server.fault = null
  await budget.outbox.flush()
  const expected = [
    ['dinner', -2000, false],
    ['opening', 100_000, false],
  ]
  expect(shown(before)).toEqual(expected)
  expect(shown(await read())).toEqual(expected)
  expect((await read()).rows.map((row) => row.balance_cents)).toEqual([98_000, 100_000])
})
