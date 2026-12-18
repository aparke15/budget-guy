// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, screen } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { newPerson, startBudgetDatabase, until, type TestServer } from '@kit/budget-core/data/testing'
import { openApp } from './screens/testing.tsx'

const DAY_MS = 86_400_000

let pg: PGlite
beforeAll(async () => {
  pg = await startBudgetDatabase()
})

let person: { userId: string; server: TestServer }
beforeEach(async () => {
  await pg.query('delete from budget.export_log')
  person = await newPerson(pg)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** An export some days ago, and whether it's known to be stored. */
const exported = (daysAgo: number, isStored = true) =>
  pg.query(
    `insert into budget.export_log (exported_at, schema_version, stored_at)
     select t, budget.backup_version(), case when $2 then t end from (select now() - $1 * interval '1 day') x (t)`,
    [daysAgo, isStored],
  )
/** The warning, in the words it's announced with. */
const stopped = () =>
  screen
    .queryAllByRole('status')
    .map((status) => status.textContent)
    .find((text) => text?.startsWith('backups have stopped'))
const line = async () => (await screen.findByText(/last backup|not backed up|the last one was/)).textContent

it('says when the last backup was stored, and not when one was only started', async () => {
  await exported(2)
  await exported(1)
  await exported(0.01, false)
  await openApp(person, '/more')
  const day = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' }).format(Date.now() - DAY_MS).toLowerCase()
  expect(await line()).toMatch(new RegExp(`^last backup: ${day}, \\d+:\\d\\d [ap]m\\.$`))
})

it('says so when there has never been one, without a warning', async () => {
  await exported(0, false)
  await openApp(person, '/more')
  expect(await line()).toBe('not backed up yet.')
  cleanup()
  // It has the answer from a moment ago, so the dashboard shows what it makes of it right away.
  await openApp(person)
  await screen.findByText(/^start with the accounts you use/)
  expect(stopped()).toBeUndefined()
})

it('warns on the dashboard too once backups have stopped', async () => {
  await exported(3.1)
  await openApp(person)
  await until(() => stopped() !== undefined)
  expect(stopped()).toMatch(/^backups have stopped\. the last one was \w+ \d+, \d+:\d\d [ap]m\.$/)
  cleanup()
  await openApp(person, '/more')
  await until(() => stopped() !== undefined)
})

it("doesn't blame the backups when it's the device that was offline", async () => {
  await exported(1)
  await openApp(person, '/more')
  await line()
  cleanup()

  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * DAY_MS })
  const asked = vi.spyOn(person.server, 'lastBackup')
  person.server.fault = 'down'
  await openApp(person, '/more')
  expect(await line()).toMatch(/^last backup: /)
  // Also after it has tried to find out.
  await until(() => asked.mock.calls.length > 0)
  expect(await line()).toMatch(/^last backup: /)
  expect(stopped()).toBeUndefined()
})
