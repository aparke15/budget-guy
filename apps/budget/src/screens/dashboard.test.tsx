// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { asUser, rpc, type PGlite } from '@kit/testing'
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { archiveAccount, saveAccount, saveCategory, saveRule, saveTransaction, setPlan, type AccountInput, type Command, type RuleInput } from '@kit/budget-core/data/commands'
import { newId } from '@kit/budget-core/data/ids'
import type { Account, Category, Rows } from '@kit/budget-core/data/rows'
import { newPerson, startBudgetDatabase, until, type TestServer } from '@kit/budget-core/data/testing'
import { addDays, formatDate, formatMonth, monthOf, todayIn } from '@kit/budget-core/dates'
import { formatCents } from '@kit/budget-core/money'
import { openApp } from './testing.tsx'

const today = todayIn('UTC')
const day = (n: number) => addDays(today, n)
const when = (n: number, weekday = true) => formatDate(day(n), today, { weekday })
const money = (cents: number) => formatCents(cents, 'USD')
const planTitle = `plan for ${formatMonth(monthOf(today), today)}`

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

async function run(command: Command): Promise<Rows> {
  const answer = await person.server.command(command.name, { ...command.args, command_id: newId() })
  if ('issues' in answer) throw new Error(answer.issues[0]?.message)
  return answer
}
/** An account with something in it from long ago, so that it isn't one of the latest transactions. */
async function account(name: string, cents: number, over: Partial<AccountInput> = {}): Promise<Account> {
  const made = (await run(saveAccount(person.ledgerId, { name, type: 'checking', ...over }))).account!
  if (cents !== 0) await run(saveTransaction(person.ledgerId, { kind: 'opening', date: '2020-01-01', cleared: true, lines: [{ account_id: made.id, amount_cents: cents }] }))
  return made
}
const category = async (name: string, kind: Category['kind'] = 'expense') => (await run(saveCategory(person.ledgerId, { name, kind }))).category!.id
const enter = (account_id: string, category_id: string | null, amount_cents: number, payee: string | null = null, date = today) =>
  run(saveTransaction(person.ledgerId, { kind: 'standard', date, payee, lines: [{ account_id, category_id, amount_cents }] }))
const move = (from: string, to: string, cents: number, date = today) =>
  run(
    saveTransaction(person.ledgerId, {
      kind: 'transfer',
      date,
      lines: [
        { account_id: from, amount_cents: -cents },
        { account_id: to, amount_cents: cents },
      ],
    }),
  )
/** A rule that falls on one date. */
const once = (date: string, over: Partial<RuleInput>) =>
  run(
    saveRule(person.ledgerId, {
      ...{ kind: 'standard', frequency: 'weekly', day_of_week: new Date(date).getUTCDay(), start_date: date, end_date: date },
      ...over,
    } as RuleInput),
  )

const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
const figure = (name: string) => screen.getByText(name, { selector: 'dt' }).parentElement!.textContent
const rows = (region: string) => {
  const section = screen.queryByRole('region', { name: region })
  return section ? within(section).getAllByRole('listitem').map((row) => row.textContent) : []
}

interface DatabaseDashboard {
  totals: Record<'now' | 'projected', { cash_cents: number; owed_cents: number; net_cents: number }>
  accounts: { name: string; current_cents: number; available_credit_cents: number | null; low_cents: number; low_date: string }[]
  coming_up: Record<'overdue' | 'next', { name: string }[]>
  plan: { totals: Record<'income' | 'expense', { planned_cents: number; actual_cents: number }> }
  recent: { amount_cents: number }[]
}

it('starts with the accounts', async () => {
  await openApp(person)
  expect(await screen.findByText(/^start with the accounts/)).toBeTruthy()
  expect(screen.queryByRole('region')).toBeNull()
  fireEvent.click(within(screen.getByRole('main')).getByRole('link', { name: 'accounts' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'accounts' })).toBeTruthy()
})

it('says what the database says', async () => {
  const everyday = await account('everyday', 100_000)
  const savings = await account('savings', 50_000, { type: 'savings' })
  const visa = await account('visa', -20_000, { type: 'credit', credit_limit_cents: 100_000 })
  await run(archiveAccount(await account('closed long ago', 7_700)))
  const [food, dining, pay] = [await category('food'), await category('eating out'), await category('pay', 'income')]
  await run(
    setPlan(person.ledgerId, monthOf(today), [
      { category_id: food, planned_cents: 40_000 },
      { category_id: dining, planned_cents: 5_000 },
      { category_id: pay, planned_cents: 300_000 },
    ]),
  )
  await enter(everyday.id, food, -25_000, 'grocer')
  await enter(visa.id, dining, -6_250, 'noodles')
  await move(everyday.id, savings.id, 10_000)
  await once(day(-2), { name: 'rent', category_id: food, account_id: everyday.id, amount_cents: -90_000 })
  await once(day(3), { name: 'payday', category_id: pay, account_id: everyday.id, amount_cents: 150_000 })
  await once(day(4), { name: 'card payment', kind: 'transfer', account_id: everyday.id, to_account_id: visa.id, amount_cents: 26_250 })
  await enter(everyday.id, food, -1_000, 'a trip', day(5))

  const { totals, accounts, coming_up, plan, recent } = await asUser(pg, person.userId, (tx) => rpc<DatabaseDashboard>(tx, 'budget.dashboard', { ledger_id: person.ledgerId }))
  await openApp(person)
  await screen.findByRole('region', { name: 'recent' })
  await screen.findByRole('region', { name: planTitle })
  await waitFor(() => expect(figure('cash')).toContain('in 30 days'))

  for (const name of ['cash', 'owed', 'net'] as const) {
    expect(figure(name)).toBe(`${name}${money(totals.now[`${name}_cents`])}${money(totals.projected[`${name}_cents`])} in 30 days`)
  }
  expect([figure('cash'), figure('owed'), figure('net')]).toEqual([
    'cash$1,250.00$1,577.50 in 30 days',
    'owed$262.50$0.00 in 30 days',
    'net$987.50$1,577.50 in 30 days',
  ])

  expect(rows('accounts')).toEqual(
    accounts.map(({ name, current_cents, available_credit_cents, low_cents, low_date }) => {
      const low = low_cents < current_cents ? `low point ${money(low_cents)}, ${formatDate(low_date, today, { weekday: false })}` : ''
      return `${name}${available_credit_cents === null ? low : `${money(available_credit_cents)} available`}${money(current_cents)}`
    }),
  )
  expect(rows('accounts')).toEqual([`everydaylow point -$250.00, today$650.00`, 'savings$600.00', 'visa$737.50 available-$262.50'])

  expect(rows('overdue (1)')).toEqual([`rent${when(-2)} · everyday · food-$900.00`])
  expect(coming_up.overdue.map(({ name }) => name)).toEqual(['rent'])
  expect(rows('coming up')).toEqual([
    `payday${when(3)} · everyday · pay+$1,500.00`,
    // Neither in nor out: it only moves.
    `card payment${when(4)} · transfer from everyday to visa$262.50`,
    `a trip${when(5)} · everyday · food-$10.00`,
  ])
  expect(coming_up.next).toHaveLength(3)

  const of = ({ planned_cents, actual_cents }: { planned_cents: number; actual_cents: number }) => `${money(actual_cents)} of ${money(planned_cents)}`
  expect(rows(planTitle)).toEqual([
    `expenses$137.50 left${of(plan.totals.expense)}`,
    `income$3,000.00 to come${of(plan.totals.income)}`,
    'eating out$12.50 over$62.50 of $50.00',
  ])

  expect(rows('recent').slice(0, 3)).toEqual([
    'transfer from everyday to savingstoday$100.00',
    'noodlestoday · visa · eating out-$62.50',
    'grocertoday · everyday · food-$250.00',
  ])
  expect(recent.slice(0, 3).map((row) => row.amount_cents)).toEqual([10_000, -6_250, -25_000])
})

it('keeps it short when there is little to say', async () => {
  await account('everyday', 100_000)
  await openApp(person)
  await screen.findByRole('region', { name: 'recent' })
  // Without a card, owed is nothing and net is the same as cash.
  expect(figure('cash')).toBe('cash$1,000.00')
  expect(screen.queryByText('owed')).toBeNull()
  expect(rows('accounts')).toEqual(['everyday$1,000.00'])
  expect(screen.queryByRole('region', { name: 'coming up' })).toBeNull()
  expect(rows('recent')).toEqual([`opening balance${formatDate('2020-01-01', today)} · everyday+$1,000.00`])
  fireEvent.click(screen.getByRole('link', { name: planTitle.replace('plan for', 'plan') }))
  expect(await screen.findByRole('heading', { level: 1, name: 'plan' })).toBeTruthy()
})

it('posts what is overdue, and everything follows, offline too', async () => {
  const everyday = await account('everyday', 100_000)
  const home = await category('home')
  await run(setPlan(person.ledgerId, monthOf(today), [{ category_id: home, planned_cents: 120_000 }]))
  await once(day(-1), { name: 'rent', payee: 'landlord', category_id: home, account_id: everyday.id, amount_cents: -90_000 })
  await openApp(person)
  await waitFor(() => expect(figure('cash')).toBe('cash$1,000.00$100.00 in 30 days'))
  await screen.findByRole('region', { name: planTitle })

  person.server.fault = 'down'
  fireEvent.click(await screen.findByRole('button', { name: /^rent/ }))
  // On a first of the month, yesterday was last month.
  type('date', today)
  tap('post it')
  await closed()
  expect(screen.queryByRole('region', { name: /^overdue/ })).toBeNull()
  expect(rows('recent')[0]).toBe('landlordtoday · everyday · homenot sent yet-$900.00')
  // The figures wait for the server to work them out.
  expect(figure('cash')).toContain('$1,000.00')
  expect(screen.getAllByText('missing your latest changes')).toHaveLength(3)

  person.server.fault = null
  fireEvent(window, new Event('online'))
  await waitFor(() => expect(figure('cash')).toBe('cash$100.00'))
  await waitFor(() => expect(rows(planTitle)).toEqual(['expenses$300.00 left$900.00 of $1,200.00']))
  expect(screen.queryByText(/missing your latest changes|not sent yet/)).toBeNull()
})

it('opens what it lists, to edit it', async () => {
  const everyday = await account('everyday', 100_000)
  const food = await category('food')
  for (let i = 1; i <= 6; i++) await enter(everyday.id, food, -100 * i, `shop ${i}`)
  await openApp(person)
  await screen.findByRole('region', { name: 'recent' })
  expect(rows('recent')).toHaveLength(6)
  tap('show all 7')
  expect(rows('recent')).toHaveLength(7)

  tap(/^shop 6/)
  type('amount', '7.50')
  tap('save')
  await closed()
  await waitFor(() => expect(rows('recent')[0]).toContain('-$7.50'))
  tap(/^shop 5/)
  tap('delete')
  await closed()
  expect(await screen.findByText('deleted shop 5.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^shop 5/ })).toBeNull()
  await until(async () => (await person.server.latest(person.ledgerId, today)).length === 6)
  await waitFor(() => expect(figure('cash')).toBe(`cash${money(100_000 - 750 - 1_000)}`))

  fireEvent.click(screen.getByRole('link', { name: /^everyday/ }))
  expect(await screen.findByRole('heading', { level: 1, name: 'everyday' })).toBeTruthy()
})
