import { startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { call, day, month, newId, openBudget, read, rows } from './helpers.ts'

type Totals = { cash_cents: number; owed_cents: number; net_cents: number }
type Item = { date: string; name: string | null; payee: string | null; amount_cents: number; pending: boolean; overdue: boolean; account_id: string; rule_id: string | null; txn_id: string | null }
type DashboardAccount = {
  id: string; name: string; type: string; credit_limit_cents: number | null; current_cents: number; cleared_cents: number; available_credit_cents: number | null
  projected_cents: number; low_cents: number; low_date: string; overdue_count: number
  next: (Omit<Item, 'account_id'> & { other_account_id: string | null }) | null
}
type Dashboard = {
  ledger_id: string
  today: string
  totals: { through: string; now: Totals; projected: Totals }
  accounts: DashboardAccount[]
  coming_up: { overdue: Item[]; next: Item[] }
  plan: {
    month: string
    categories: { category_id: string; name: string; kind: string; group_name: string | null; color: string | null; archived: boolean; planned_cents: number | null; actual_cents: number }[]
    totals: Record<'income' | 'expense', { planned_cents: number; actual_cents: number }>
  }
  recent: { txn_id: string; date: string; payee: string | null; amount_cents: number }[]
}

let pg: PGlite
beforeAll(async () => {
  pg = await startDatabase()
})
afterAll(() => pg.close())

const dashboard = async (x: { user: string; ledger: string }, ledger = x.ledger) =>
  (await read<{ dashboard: Dashboard }>(pg, x.user, 'select budget.dashboard($1) as dashboard', [ledger]))[0]!.dashboard

describe('a budget with a bit of everything', () => {
  let b: Awaited<ReturnType<typeof openBudget>>
  let card: string
  let cash: string
  let pay: string
  let d: Dashboard

  beforeAll(async () => {
    b = await openBudget(pg)
    card = newId()
    await call(pg, b.user, 'save_account', { command_id: newId(), ledger_id: b.ledger, id: card, name: 'card', type: 'credit', credit_limit_cents: 100_000 })
    cash = await b.account('wallet', 'cash')
    const old = await b.account('old', 'savings')
    pay = await b.category('pay', 'income')

    await b.save({ kind: 'opening', date: day(-90), lines: [b.line(b.checking, 100_000)], cleared: true })
    await b.save({ kind: 'opening', date: day(-90), lines: [b.line(b.savings, 50_000)] })
    await b.save({ kind: 'opening', date: day(-90), lines: [b.line(old, 7777)] })
    await call(pg, b.user, 'archive_account', { command_id: newId(), id: old, expected_version: 1 })
    await b.save({ date: day(0), payee: 'grocer', lines: [b.line(card, -30_000, b.food)] })
    await b.save({ date: day(0), payee: 'refund', lines: [b.line(card, 5000, b.food)] })
    await b.save({ date: day(0), payee: 'employer', lines: [b.line(b.checking, 20_000, pay)] })

    await b.once(day(-61), { name: 'ancient', amount_cents: -100 })
    await b.once(day(-60), { name: 'edge', amount_cents: -10 })
    await b.once(day(-3), { name: 'overdue bill', amount_cents: -2000 })
    await b.save({ date: day(2), payee: 'dentist', lines: [b.line(b.savings, -700, b.home)] })
    await b.once(day(5), { name: 'payday', amount_cents: 50_000, category_id: pay })
    await b.once(day(10), { name: 'card payment', kind: 'transfer', to_account_id: card, category_id: undefined, amount_cents: 25_000 })
    await b.once(day(14), { name: 'two weeks', amount_cents: -1 })
    await b.once(day(15), { name: 'after the list', amount_cents: -3 })
    await b.once(day(31), { name: 'too far', amount_cents: -999_999 })
    await b.skip((await b.once(day(3), { name: 'skipped', amount_cents: -999_999 })).id, day(3))
    await b.plan(month(0), [{ category_id: b.food, planned_cents: 40_000 }, { category_id: pay, planned_cents: 300_000 }, { category_id: b.home, planned_cents: 90_000 }])

    d = await dashboard(b)
  })

  it('says whose it is, and what day it is there', () => {
    expect(d).toMatchObject({ ledger_id: b.ledger, today: day(0) })
    expect(Object.keys(d).sort()).toEqual(['accounts', 'coming_up', 'ledger_id', 'plan', 'recent', 'today', 'totals'])
  })

  it('adds up cash, owed and net, now and in 30 days', () => {
    expect(d.totals).toEqual({
      through: day(30),
      now: { cash_cents: 170_000, owed_cents: 25_000, net_cents: 145_000 },
      // The card payment leaves checking and lands on the card, so net doesn't move with it.
      projected: { cash_cents: 170_000 - 100 - 10 - 2000 - 700 + 50_000 - 25_000 - 1 - 3, owed_cents: 0, net_cents: 145_000 - 100 - 10 - 2000 - 700 + 50_000 - 1 - 3 },
    })
  })

  it('lists every account that is not archived, with what its projection says', async () => {
    expect(d.accounts.map((a) => a.name)).toEqual(['checking', 'savings', 'card', 'wallet'])
    const projections = await rows<{ account_id: string; current_cents: number; projected_cents: number; low_cents: number; low_date: string; overdue_count: number }>(pg, b.user, 'account_projection(30)')
    const balances = await read<{ account_id: string; current_cents: number; cleared_cents: number }>(pg, b.user, 'select account_id, current_cents, cleared_cents from budget.account_balance')
    for (const account of d.accounts) {
      const p = projections.find((x) => x.account_id === account.id)!
      const { current_cents, cleared_cents } = balances.find((x) => x.account_id === account.id)!
      expect(account).toMatchObject({
        current_cents, cleared_cents, projected_cents: p.projected_cents, low_cents: p.low_cents, low_date: p.low_date, overdue_count: p.overdue_count,
      })
    }
    const [checking, savings, plastic, wallet] = d.accounts
    expect(checking).toMatchObject({ id: b.checking, type: 'checking', current_cents: 120_000, cleared_cents: 100_000, available_credit_cents: null, low_cents: 117_890, low_date: day(0), overdue_count: 3 })
    expect(savings).toMatchObject({ current_cents: 50_000, projected_cents: 49_300, low_cents: 49_300, low_date: day(2), overdue_count: 0 })
    expect(plastic).toMatchObject({ id: card, credit_limit_cents: 100_000, current_cents: -25_000, available_credit_cents: 75_000, projected_cents: 0, low_cents: -25_000, low_date: day(0) })
    expect(wallet).toMatchObject({ id: cash, current_cents: 0, projected_cents: 0, low_cents: 0, low_date: day(0), overdue_count: 0, next: null })
  })

  it('gives each account the next thing coming to it, as that account sees it', () => {
    const [checking, savings, plastic] = d.accounts
    expect(checking!.next).toMatchObject({ date: day(5), name: 'payday', amount_cents: 50_000, pending: true, overdue: false, txn_id: null, other_account_id: null })
    expect(savings!.next).toMatchObject({ date: day(2), payee: 'dentist', amount_cents: -700, pending: false, rule_id: null })
    expect(plastic!.next).toMatchObject({ date: day(10), name: 'card payment', amount_cents: 25_000, other_account_id: b.checking })
  })

  it('lists what is overdue from the last 60 days, then the next 14 days', async () => {
    expect(d.coming_up.overdue.map((c) => [c.date, c.name])).toEqual([[day(-60), 'edge'], [day(-3), 'overdue bill']])
    expect(d.coming_up.next.map((c) => [c.date, c.name ?? c.payee, c.amount_cents, c.pending])).toEqual([
      [day(2), 'dentist', -700, false],
      [day(5), 'payday', 50_000, true],
      [day(10), 'card payment', 25_000, true],
      [day(14), 'two weeks', -1, true],
    ])
    const behind = (await rows<Item & { ledger_id?: string }>(pg, b.user, 'coming_up($1, $2)', [day(-60), day(14)])).map(({ ledger_id: _, ...item }) => item)
    const listed = [...d.coming_up.overdue, ...d.coming_up.next]
    expect(listed).toHaveLength(behind.length)
    expect(listed).toEqual(expect.arrayContaining(behind))
  })

  it("has this month's plan against actual, with totals", async () => {
    expect(d.plan.month).toBe(month(0))
    expect(d.plan.categories).toEqual([
      { category_id: b.food, name: 'food', kind: 'expense', group_name: null, color: null, archived: false, planned_cents: 40_000, actual_cents: 25_000 },
      { category_id: b.home, name: 'home', kind: 'expense', group_name: null, color: null, archived: false, planned_cents: 90_000, actual_cents: 0 },
      { category_id: pay, name: 'pay', kind: 'income', group_name: null, color: null, archived: false, planned_cents: 300_000, actual_cents: 20_000 },
    ])
    expect(d.plan.totals).toEqual({ income: { planned_cents: 300_000, actual_cents: 20_000 }, expense: { planned_cents: 130_000, actual_cents: 25_000 } })
    const behind = await rows<{ category_id: string; planned_cents: number; actual_cents: number }>(pg, b.user, 'plan_vs_actual($1)', [day(0)])
    expect(d.plan.categories.map((c) => [c.category_id, c.planned_cents, c.actual_cents]).sort()).toEqual(behind.map((c) => [c.category_id, c.planned_cents, c.actual_cents]).sort())
  })

  it('lists recent transactions, newest first, and none from the future', () => {
    expect(d.recent.map((t) => [t.date, t.payee, t.amount_cents])).toEqual([
      [day(0), 'employer', 20_000],
      [day(0), 'refund', 5000],
      [day(0), 'grocer', -30_000],
      [day(-90), null, 7777],
      [day(-90), null, 50_000],
      [day(-90), null, 100_000],
    ])
  })

  it('is not for anyone else', async () => {
    const other = await openBudget(pg)
    expect(await dashboard(other, b.ledger)).toBeNull()
    expect(await dashboard(other, newId())).toBeNull()
    expect(await dashboard(b)).toEqual(d)
  })
})

it('an empty budget has zeros and empty lists', async () => {
  const b = await openBudget(pg)
  const d = await dashboard(b)
  const nothing = { cash_cents: 0, owed_cents: 0, net_cents: 0 }
  expect(d.totals).toEqual({ through: day(30), now: nothing, projected: nothing })
  expect(d.accounts).toHaveLength(2)
  expect(d.accounts[0]).toEqual({
    id: b.checking, name: 'checking', type: 'checking', credit_limit_cents: null, current_cents: 0, cleared_cents: 0, available_credit_cents: null,
    projected_cents: 0, low_cents: 0, low_date: day(0), overdue_count: 0, next: null,
  })
  expect(d.coming_up).toEqual({ overdue: [], next: [] })
  expect(d.plan).toEqual({ month: month(0), categories: [], totals: { income: { planned_cents: 0, actual_cents: 0 }, expense: { planned_cents: 0, actual_cents: 0 } } })
  expect(d.recent).toEqual([])

  // With every account archived there is nothing to add up, and still an answer.
  for (const id of [b.checking, b.savings]) await call(pg, b.user, 'archive_account', { command_id: newId(), id, expected_version: 1 })
  expect(await dashboard(b)).toMatchObject({ accounts: [], totals: { now: nothing, projected: nothing } })
})

it('shows the ten most recent transactions, without the deleted ones', async () => {
  const b = await openBudget(pg)
  const saved = []
  for (let i = 0; i < 12; i++) saved.push(await b.save({ date: day(-i), payee: `shop ${i}` }))
  await b.save({ date: day(1), payee: 'tomorrow' })
  await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: saved[0]!.txn.id, expected_version: 1 })
  const d = await dashboard(b)
  expect(d.recent.map((t) => t.payee)).toEqual(Array.from({ length: 10 }, (_, i) => `shop ${i + 1}`))
  expect(d.recent[0]).toEqual({
    txn_id: saved[1]!.txn.id, kind: 'standard', date: day(-1), payee: 'shop 1', memo: null, cleared: false, rule_id: null, occurrence_date: null,
    account_id: b.checking, to_account_id: null, category_id: b.food, amount_cents: -1000, line_count: 1,
  })
})

it('a card over its head, in credit, or without a limit', async () => {
  const b = await openBudget(pg)
  const card = async (name: string, balance: number, credit_limit_cents?: number) => {
    const id = newId()
    await call(pg, b.user, 'save_account', { command_id: newId(), ledger_id: b.ledger, id, name, type: 'credit', credit_limit_cents })
    await b.save({ kind: 'adjustment', lines: [b.line(id, balance)] })
  }
  await card('over', -120_000, 100_000)
  await card('in credit', 500, 100_000)
  await card('no limit', -500)
  const d = await dashboard(b)
  expect(d.accounts.slice(2).map((a) => [a.name, a.available_credit_cents])).toEqual([['over', -20_000], ['in credit', 100_000], ['no limit', null]])
  expect(d.totals.now).toEqual({ cash_cents: 0, owed_cents: 120_000, net_cents: -120_000 })
})

it('goes by the date where the ledger is kept', async () => {
  const [ahead, behind] = [await openBudget(pg, 'Pacific/Kiritimati'), await openBudget(pg, 'Etc/GMT+12')]
  const today = async (x: typeof ahead) => (await read<{ today: string }>(pg, x.user, 'select budget.today($1)::text as today', [x.ledger]))[0]!.today
  const date = await today(ahead)
  for (const x of [ahead, behind]) await x.save({ date })
  expect(await dashboard(ahead)).toMatchObject({ today: date, recent: [{ date }], coming_up: { next: [] } })
  expect(await dashboard(behind)).toMatchObject({ today: await today(behind), recent: [], coming_up: { next: [{ date }] } })
})
