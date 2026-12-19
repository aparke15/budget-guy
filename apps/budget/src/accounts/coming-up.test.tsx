// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import type { PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { saveAccount, saveCategory, saveRule, type Command, type RuleInput } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, until, type TestServer } from '@kit/budget-core/data/testing'
import { addDays, formatDate, todayIn } from '@kit/budget-core/dates'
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
const day = (n: number) => addDays(todayIn('UTC'), n)
/** A weekly rule that fell on a day `ago` days back, and will on every seventh day from there. */
const weekly = (ago: number, over: Partial<RuleInput> = {}) =>
  run(
    saveRule(person.ledgerId, {
      ...{ account_id: checking, kind: 'standard', name: 'rent', payee: 'landlord', category_id: home, amount_cents: -90_000 },
      ...{ frequency: 'weekly', day_of_week: new Date(day(-ago)).getUTCDay(), start_date: day(-ago) },
      ...over,
    } as RuleInput),
  )
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const rows = (region: string) => {
  const section = screen.queryByRole('region', { name: region })
  return section ? within(section).getAllByRole('listitem').map((row) => row.textContent) : []
}
const inCard = (label: string | RegExp) => screen.getByText(label, { selector: 'dt' }).parentElement!.textContent

it('lists what is overdue and what is coming, and where the balance is heading', async () => {
  await weekly(8, { end_date: day(6) })
  await weekly(0, { kind: 'transfer', name: 'card payment', payee: null, category_id: null, to_account_id: visa, amount_cents: 20_000, end_date: day(1), posting: 'auto' })
  await openApp(person, '/accounts')
  expect(await screen.findByText('checking · 2 overdue')).toBeTruthy()

  fireEvent.click(screen.getByRole('link', { name: /checking/ }))
  await screen.findByRole('region', { name: 'overdue (2)' })
  const when = (n: number) => formatDate(day(n), day(0))
  expect(rows('overdue (2)')).toEqual([`rent${when(-8)} · home-$900.00`, `rentyesterday · home-$900.00`])
  expect(rows('coming up')).toEqual([`card paymenttoday · transfer to visa · added by itself-$200.00`, `rent${when(6)} · home-$900.00`])
  expect(inCard('in 30 days')).toBe('in 30 days-$2,900.00')
  expect(inCard(/^low point/)).toContain('-$2,900.00')

  cleanup()
  await openApp(person, `/accounts/${visa}`)
  await screen.findByRole('region', { name: 'coming up' })
  expect(rows('coming up')).toEqual([`card paymenttoday · transfer from checking · added by itself+$200.00`])
})

it('posts an overdue one as it really happened, and undoes it', async () => {
  await weekly(3, { end_date: day(-1) })
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  expect((screen.getByLabelText('date') as HTMLInputElement).value).toBe(day(-3))
  expect((screen.getByLabelText('amount spent') as HTMLInputElement).value).toBe('900.00')
  type('amount spent', 'a lot')
  tap('post it')
  expect(await screen.findByText("that isn't an amount.")).toBeTruthy()
  type('amount spent', '905.25')
  type('date', day(-2))
  tap('post it')
  await closed()

  expect(await screen.findByText('posted rent, -$905.25.')).toBeTruthy()
  expect(screen.queryByRole('region', { name: /^overdue/ })).toBeNull()
  expect((await screen.findByRole('button', { name: /^landlord/ })).textContent).toContain('home-$905.25')
  const [row] = await person.server.register(checking, null)
  expect(row?.transaction).toMatchObject({ date: day(-2), occurrence_date: day(-3), payee: 'landlord' })

  tap('undo')
  await screen.findByRole('region', { name: 'overdue (1)' })
  expect(screen.queryByRole('button', { name: /^landlord/ })).toBeNull()
})

it('skips one, undoes it, and brings one back later', async () => {
  await weekly(0, { end_date: day(1) })
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  tap('skip this one')
  await closed()
  expect(await screen.findByText('skipped rent, today.')).toBeTruthy()
  expect(screen.queryByRole('region', { name: 'coming up' })).toBeNull()
  tap('undo')
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  tap('skip this one')
  await closed()
  await until(async () => (await person.server.skips(person.ledgerId)).length === 1)

  fireEvent.click(screen.getByRole('link', { name: 'recurring transactions (1)' }))
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  type('amount', '950')
  fireEvent.click(await screen.findByText('skipped (1)'))
  tap('bring back today')
  // The sheet stays open, with the amount that wasn't saved yet.
  expect(await screen.findByText('rent, today is back.')).toBeTruthy()
  await waitFor(() => expect(screen.queryByText('skipped (1)')).toBeNull())
  expect(within(screen.getByRole('dialog')).getByLabelText<HTMLInputElement>('amount').value).toBe('950')
  await until(async () => (await person.server.skips(person.ledgerId)).length === 0)
  fireEvent.click(screen.getByTestId('sheet-backdrop'))
  await closed()
  fireEvent.click(screen.getByRole('link', { name: 'back to checking' }))
  await screen.findByRole('region', { name: 'coming up' })
  expect(await person.server.skips(person.ledgerId)).toEqual([])
})

it('posts and skips offline, and sends both later', async () => {
  await weekly(1, { end_date: day(8) })
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click(await screen.findByRole('button', { name: /^rentyesterday/ }))
  person.server.fault = 'down'
  tap('post it')
  await closed()
  expect((await screen.findByRole('button', { name: /^landlord/ })).textContent).toContain('not sent yet')
  fireEvent.click(screen.getByRole('button', { name: /^rent/ }))
  tap('skip this one')
  await closed()
  expect(screen.queryByRole('region', { name: 'coming up' })).toBeNull()
  expect(screen.getByText('missing your latest changes')).toBeTruthy()
  tap('2 changes waiting to be sent')
  expect(screen.getByText('landlord, -$900.00')).toBeTruthy()
  expect(screen.getByText(`rent, ${formatDate(day(6), day(0))}, skipped`)).toBeTruthy()
  tap('close')

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await until(async () => (await person.server.pending(person.ledgerId, day(30))).length === 0)
  await waitFor(() => expect(screen.queryByText('missing your latest changes')).toBeNull())
})

it('says so when it was already posted somewhere else', async () => {
  await weekly(0, { end_date: day(1) })
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  const [occurrence] = await person.server.pending(person.ledgerId, day(0))
  await person.server.command('post_occurrence', { command_id: newId(), txn_id: newId(), rule_id: occurrence!.rule_id, occurrence_date: day(0) })
  tap('post it')
  expect(await screen.findByText('this one has already been posted.')).toBeTruthy()
  expect(await person.server.register(checking, null)).toHaveLength(1)
})

it('warns that a new schedule leaves the overdue ones behind', async () => {
  await weekly(15)
  await openApp(person, `/accounts/${checking}`)
  fireEvent.click((await screen.findAllByRole('button', { name: /^rent/ }))[0]!)
  tap('edit recurring transaction')
  expect(await screen.findByRole('dialog', { name: 'edit recurring transaction' })).toBeTruthy()
  expect(screen.queryByText(/overdue ones go away/)).toBeNull()
  type('next date', day(3))
  expect(screen.getByText(/the 3 overdue ones go away/)).toBeTruthy()
  tap('save')
  await closed()
  await waitFor(() => expect(screen.queryByRole('region', { name: /^overdue/ })).toBeNull())
  await waitFor(() => expect(rows('coming up')[0]).toContain(formatDate(day(3), day(0))))
})

it('shows a few overdue ones, and the rest when asked', async () => {
  await weekly(7 * 8 - 1, { end_date: day(-1) })
  await openApp(person, `/accounts/${checking}`)
  await screen.findByRole('region', { name: 'overdue (8)' })
  expect(rows('overdue (8)')).toHaveLength(6)
  tap('show all 8')
  expect(rows('overdue (8)')).toHaveLength(8)
})
