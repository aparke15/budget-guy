import { asOwner, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { call, day, month, newId, openBudget, read, rows, type Refusal } from './helpers.ts'

let pg: PGlite
let b: Awaited<ReturnType<typeof openBudget>>

beforeAll(async () => {
  pg = await startDatabase()
})
beforeEach(async () => {
  b = await openBudget(pg)
})
afterAll(() => pg.close())

const refused = (code: string, message: string, ...path: (string | number)[]): Refusal => ({ issues: [{ code, message, ...(path.length ? { path } : {}) }] })
const invalid = (message: string, ...path: (string | number)[]) => refused('invalid-input', message, ...path)
const stale = (n: number) => refused('stale', 'this amount was changed somewhere else. check the latest version and try again.', 'amounts', n, 'expected_version')

type Plan = { category_id: string; month: string; planned_cents: number; version: number }
type Amount = { category_id?: unknown; planned_cents?: unknown; expected_version?: unknown }

const thisMonth = month(0)
const setPlan = <T = { plan: Plan[] }>(amounts: unknown, over: Record<string, unknown> = {}) => b.plan<T>(thisMonth, amounts as Amount[], over)
const copy = <T = { plan: Plan[] }>(from_month: unknown, to_month: unknown, over: Record<string, unknown> = {}) =>
  call<T>(pg, b.user, 'copy_plan', { command_id: newId(), ledger_id: b.ledger, from_month, to_month, ...over })
/** { category: [planned, version] } for a month. */
const planned = async (m = thisMonth) =>
  Object.fromEntries((await read<Plan>(pg, b.user, 'select category_id, planned_cents, version from budget.plan where month = $1', [m])).map((p) => [p.category_id, [p.planned_cents, p.version]]))
/** { category: [planned, actual] } for a month. */
const against = async (m = thisMonth) =>
  Object.fromEntries((await rows<{ category_id: string; planned_cents: number | null; actual_cents: number }>(pg, b.user, 'plan_vs_actual($1)', [m])).map((r) => [r.category_id, [r.planned_cents, r.actual_cents]]))

describe('setting a plan', () => {
  it('returns the amounts it set', async () => {
    const { plan } = await setPlan([{ category_id: b.food, planned_cents: 40_000 }, { category_id: b.home, planned_cents: 0 }])
    expect(plan).toHaveLength(2)
    expect(plan).toEqual(expect.arrayContaining([
      { ledger_id: b.ledger, category_id: b.food, month: thisMonth, planned_cents: 40_000, version: 1, updated_at: expect.any(String) },
      expect.objectContaining({ category_id: b.home, planned_cents: 0, version: 1 }),
    ]))
  })

  it('changes only the categories it names, and other months not at all', async () => {
    await setPlan([{ category_id: b.food, planned_cents: 40_000 }, { category_id: b.home, planned_cents: 90_000 }])
    await b.plan(month(1), [{ category_id: b.food, planned_cents: 1 }])
    const { plan } = await setPlan([{ category_id: b.food, planned_cents: 45_000, expected_version: 1 }])
    expect(plan).toEqual([expect.objectContaining({ category_id: b.food, planned_cents: 45_000, version: 2 })])
    expect(await planned()).toEqual({ [b.food]: [45_000, 2], [b.home]: [90_000, 1] })
    expect(await planned(month(1))).toEqual({ [b.food]: [1, 1] })
  })

  it('takes a whole amount however it is written', async () => {
    await setPlan([{ category_id: b.food, planned_cents: '500.0' }, { category_id: b.home, planned_cents: 1e13 }])
    expect(await planned()).toEqual({ [b.food]: [500, 1], [b.home]: [10_000_000_000_000, 1] })
  })

  it.each<[string, () => unknown, Refusal, Record<string, unknown>?]>([
    ['a month given as another day', () => [{ category_id: b.food, planned_cents: 1 }], invalid('give a month as its first day, like 2026-03-01.', 'month'), { month: '2026-03-02' }],
    ['no month', () => [{ category_id: b.food, planned_cents: 1 }], invalid('give a month as its first day, like 2026-03-01.', 'month'), { month: null }],
    ['a mistyped year', () => [{ category_id: b.food, planned_cents: 1 }], invalid('give a month as its first day, like 2026-03-01.', 'month'), { month: '0026-03-01' }],
    ['no amounts', () => [], invalid('a plan needs at least one amount.', 'amounts')],
    ['amounts that are not a list', () => ({ oops: true }), invalid('a plan needs at least one amount.', 'amounts')],
    ['too many amounts', () => Array.from({ length: 1001 }, () => ({ category_id: newId(), planned_cents: 1 })), invalid('a plan can set at most 1000 amounts at a time.', 'amounts')],
    ['an amount without a category', () => [{ planned_cents: 1 }], invalid('pick a category for this amount.', 'amounts', 0, 'category_id')],
    ['an unknown category', () => [{ category_id: newId(), planned_cents: 1 }], refused('not-found', 'that category no longer exists.', 'amounts', 0, 'category_id')],
    ['a category twice', () => [{ category_id: b.food, planned_cents: 1 }, { category_id: b.food, planned_cents: 2 }], { issues: [0, 1].map((n) => ({ code: 'invalid-input', message: 'a category can have one planned amount in a month.', path: ['amounts', n, 'category_id'] })) }],
    ['less than nothing', () => [{ category_id: b.home, planned_cents: 5 }, { category_id: b.food, planned_cents: -1 }], invalid('a planned amount is whole cents, from zero to 100 billion.', 'amounts', 1, 'planned_cents')],
    ['part of a cent', () => [{ category_id: b.food, planned_cents: 0.5 }], invalid('a planned amount is whole cents, from zero to 100 billion.', 'amounts', 0, 'planned_cents')],
    ['one cent too many', () => [{ category_id: b.food, planned_cents: 10_000_000_000_001 }], invalid('a planned amount is whole cents, from zero to 100 billion.', 'amounts', 0, 'planned_cents')],
    ['no amount', () => [{ category_id: b.food }], invalid('a planned amount is whole cents, from zero to 100 billion.', 'amounts', 0, 'planned_cents')],
    ['an amount that is not a number', () => [{ category_id: b.food, planned_cents: 'lots' }], invalid("that plan's amounts couldn't be read.", 'amounts')],
    ['a broken category id', () => [{ category_id: 'x', planned_cents: 1 }], invalid("that plan's amounts couldn't be read.", 'amounts')],
    ['an edit to an amount that was never set', () => [{ category_id: b.food, planned_cents: 1, expected_version: 1 }], stale(0)],
    ['a save without a ledger', () => [{ category_id: b.food, planned_cents: 1 }], refused('not-found', 'that budget no longer exists.', 'ledger_id'), { ledger_id: null }],
  ])('refuses %s', async (_, amounts, refusal, over) => {
    expect(await setPlan<Refusal>(amounts(), over)).toEqual(refusal)
    expect(await read(pg, b.user, 'select * from budget.plan')).toEqual([])
  })

  it('refuses a stale amount, and saves none of the others sent with it', async () => {
    await setPlan([{ category_id: b.food, planned_cents: 100 }])
    await setPlan([{ category_id: b.food, planned_cents: 200, expected_version: 1 }])
    // From the first version, from one that never existed, and as if it had never been set.
    for (const expected_version of [1, 3, undefined]) {
      expect(await setPlan<Refusal>([{ category_id: b.home, planned_cents: 5 }, { category_id: b.food, planned_cents: 300, expected_version }])).toEqual(stale(1))
    }
    expect(await planned()).toEqual({ [b.food]: [200, 2] })
  })

  it('takes several edits queued offline, each on top of the last', async () => {
    for (const [planned_cents, expected_version] of [[1, undefined], [2, 1], [3, 2]] as const) await setPlan([{ category_id: b.food, planned_cents, expected_version }])
    expect(await planned()).toEqual({ [b.food]: [3, 3] })
  })

  it('the database itself refuses a month that is not a first day, and less than nothing', async () => {
    const insert = (m: string, cents: number) => asOwner(pg, `insert into budget.plan (ledger_id, category_id, month, planned_cents) values ('${b.ledger}', '${b.food}', '${m}', ${cents})`)
    await expect(insert('2026-03-02', 1)).rejects.toThrow(/check constraint/)
    await expect(insert('2026-03-01', -1)).rejects.toThrow(/check constraint/)
    await insert('2026-03-01', 0)
    await expect(insert('2026-03-01', 5)).rejects.toThrow(/duplicate key/)
  })
})

describe('copying a plan', () => {
  it('fills an empty month with the same amounts', async () => {
    await setPlan([{ category_id: b.food, planned_cents: 40_000 }, { category_id: b.home, planned_cents: 0 }])
    const { plan } = await copy(thisMonth, month(1))
    expect(plan).toHaveLength(2)
    expect(plan[0]).toMatchObject({ month: month(1), version: 1 })
    expect(await planned(month(1))).toEqual({ [b.food]: [40_000, 1], [b.home]: [0, 1] })
    expect(await planned()).toEqual({ [b.food]: [40_000, 1], [b.home]: [0, 1] })
  })

  it('leaves what the other month already has, and archived categories', async () => {
    const old = await b.category('old')
    await setPlan([{ category_id: b.food, planned_cents: 40_000 }, { category_id: b.home, planned_cents: 90_000 }, { category_id: old, planned_cents: 7 }])
    await call(pg, b.user, 'archive_category', { command_id: newId(), id: old, expected_version: 1 })
    await b.plan(month(-1), [{ category_id: b.food, planned_cents: 5 }])

    expect((await copy(thisMonth, month(-1))).plan).toEqual([expect.objectContaining({ category_id: b.home, planned_cents: 90_000 })])
    expect(await planned(month(-1))).toEqual({ [b.food]: [5, 1], [b.home]: [90_000, 1] })
    // Again, from another device: there is nothing left to fill.
    expect(await copy(thisMonth, month(-1))).toEqual({ plan: [] })
  })

  it.each<[string, () => [unknown, unknown], Refusal]>([
    ['a month onto itself', () => [thisMonth, thisMonth], invalid('pick a different month to copy to.', 'to_month')],
    ['a month without a plan', () => [month(3), month(4)], refused('not-found', 'there is no plan for that month to copy.', 'from_month')],
    ['a month given as another day', () => [day(0).slice(0, 8) + '02', month(1)], invalid('give a month as its first day, like 2026-03-01.', 'from_month')],
    ['no month to copy to', () => [thisMonth, null], invalid('give a month as its first day, like 2026-03-01.', 'to_month')],
  ])('refuses %s', async (_, months, refusal) => {
    await setPlan([{ category_id: b.food, planned_cents: 40_000 }])
    expect(await copy<Refusal>(...months())).toEqual(refusal)
    expect(await read(pg, b.user, 'select * from budget.plan')).toHaveLength(1)
  })

  it('refuses a copy without a ledger', async () => {
    expect(await copy<Refusal>(thisMonth, month(1), { ledger_id: null })).toEqual(refused('not-found', 'that budget no longer exists.', 'ledger_id'))
  })
})

describe('plan against actual', () => {
  let pay: string
  beforeEach(async () => {
    pay = await b.category('pay', 'income')
    await setPlan([{ category_id: b.food, planned_cents: 40_000 }, { category_id: pay, planned_cents: 300_000 }])
  })

  it('adds up what was spent and earned in each category', async () => {
    await b.save({ lines: [b.line(b.checking, -2500, b.food)] })
    await b.save({ lines: [b.line(b.savings, -1500, b.food)] })
    await b.save({ lines: [b.line(b.checking, 250_000, pay)] })
    expect(await against()).toEqual({ [b.food]: [40_000, 4000], [pay]: [300_000, 250_000] })
  })

  it('a refund lowers what was spent', async () => {
    await b.save({ lines: [b.line(b.checking, -2500, b.food)] })
    await b.save({ payee: 'refund', lines: [b.line(b.checking, 1000, b.food)] })
    expect(await against()).toMatchObject({ [b.food]: [40_000, 1500] })
    // Even below nothing, when more came back than went out.
    await b.save({ payee: 'refund', lines: [b.line(b.checking, 5000, b.food)] })
    expect(await against()).toMatchObject({ [b.food]: [40_000, -3500] })
  })

  it('counts each part of a split under its own category, planned or not', async () => {
    await b.save({ lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
    expect(await against()).toEqual({ [b.food]: [40_000, 700], [b.home]: [null, 300], [pay]: [300_000, 0] })
  })

  it('leaves out transfers and opening balances', async () => {
    await b.save({ kind: 'opening', date: day(0), lines: [b.line(b.checking, 500_000)] })
    await b.save({ kind: 'transfer', lines: [b.line(b.checking, -20_000), b.line(b.savings, 20_000)] })
    const transfer = await b.once(day(0), { kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    await b.post(transfer.id, day(0))
    await b.save({ kind: 'adjustment', lines: [b.line(b.checking, 99)] })
    expect(await against()).toEqual({ [b.food]: [40_000, 0], [pay]: [300_000, 0] })
    // An adjustment that was given a category is spending like any other.
    await b.save({ kind: 'adjustment', lines: [b.line(b.checking, -50, b.food)] })
    expect(await against()).toMatchObject({ [b.food]: [40_000, 50] })
  })

  it('counts a posted occurrence, and not a pending one', async () => {
    const rule = await b.once(day(0), { category_id: b.food, amount_cents: -1200 })
    expect(await against()).toMatchObject({ [b.food]: [40_000, 0] })
    await b.post(rule.id, day(0))
    expect(await against()).toMatchObject({ [b.food]: [40_000, 1200] })
  })

  it('leaves out what was deleted, what is in another month, and what is dated after today', async () => {
    const { txn } = await b.save({ lines: [b.line(b.checking, -2500, b.food)] })
    await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })
    await b.save({ date: day(-40), lines: [b.line(b.checking, -1, b.food)] })
    await b.save({ date: day(1), lines: [b.line(b.checking, -2, b.food)] })
    await b.save({ date: day(40), lines: [b.line(b.checking, -4, b.food)] })
    expect(await against()).toEqual({ [b.food]: [40_000, 0], [pay]: [300_000, 0] })
    expect(await against(day(-40).slice(0, 8) + '01')).toEqual({ [b.food]: [null, 1] })
    expect(await against(day(40).slice(0, 8) + '01')).toEqual({})
  })

  it('takes any day of the month, and answers with its first', async () => {
    const [first] = await rows<{ month: string; ledger_id: string; kind: string }>(pg, b.user, 'plan_vs_actual($1)', [day(0)])
    expect(first).toMatchObject({ month: thisMonth, ledger_id: b.ledger })
    expect(await rows(pg, b.user, 'plan_vs_actual($1)', [null])).toEqual([])
  })
})
