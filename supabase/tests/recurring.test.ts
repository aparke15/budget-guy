import { asOwner, asService, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { call, day, newId, openBudget, read, rows, type Refusal, type SavedRule, type SavedTxn } from './helpers.ts'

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
const alreadyPosted = refused('already-posted', 'this one has already been posted.', 'occurrence_date')

type Occurrence = { rule_id: string; occurrence_date: string; name: string; amount_cents: number; kind: string; account_id: string; to_account_id: string | null }
type Coming = Occurrence & { date: string; pending: boolean; overdue: boolean; txn_id: string | null; payee: string | null }
type Projection = { account_id: string; today: string; through: string; current_cents: number; projected_cents: number; low_cents: number; low_date: string; overdue_count: number }

/** Pending occurrences as [date, rule name], in date order. */
const pending = async (from = '-infinity', to = day(400), x = b) =>
  (await rows<Occurrence>(pg, x.user, 'pending_occurrences($1, $2)', [from, to], `t.occurrence_date, t.name`)).map((o) => [o.occurrence_date, o.name])
const projection = async (account: string, days?: number, x = b) =>
  (await rows<Projection>(pg, x.user, days === undefined ? 'account_projection()' : `account_projection(${days})`)).find((p) => p.account_id === account)!
const forecast = async (account: string, days = 30) =>
  (await rows<{ account_id: string; date: string; change_cents: number; balance_cents: number }>(pg, b.user, `account_forecast(${days})`, [], 't.date'))
    .filter((f) => f.account_id === account)
    .map((f) => [f.date, f.change_cents, f.balance_cents])
const txns = (x = b) => read<{ id: string; date: string; rule_id: string | null; occurrence_date: string | null; deleted: boolean }>(
  pg, x.user, 'select id, date::text, rule_id, occurrence_date::text, deleted_at is not null as deleted from budget.txn order by id')
const postDue = (asOf?: string) => asService(pg, (tx) => rpc<{ posted: number }>(tx, 'budget.post_due_occurrences', asOf ? { as_of: asOf } : {}))

describe('the dates a rule falls on', () => {
  const dates = async (rule: Record<string, unknown>, from: string, to: string) =>
    (await pg.query<{ d: string }>(`select d::text from budget.rule_dates(jsonb_populate_record(null::budget.recurring_rule, $1::jsonb), $2, $3) d`, [rule, from, to])).rows.map((r) => r.d)
  const monthly = (day_of_month: number, start_date: string, end_date?: string) => ({ frequency: 'monthly', day_of_month, start_date, end_date })
  const weekly = (day_of_week: number, start_date: string, end_date?: string, frequency = 'weekly') => ({ frequency, day_of_week, start_date, end_date })
  const yearly = (start_date: string, end_date?: string) => ({ frequency: 'yearly', start_date, end_date })

  it('monthly: on its day, or the last day of a shorter month', async () => {
    expect(await dates(monthly(31, '2026-01-15', '2026-12-31'), '2026-01-01', '2026-12-31')).toEqual([
      '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30',
      '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31',
    ])
    expect(await dates(monthly(31, '2024-01-01'), '2024-02-01', '2024-02-29')).toEqual(['2024-02-29'])
    expect(await dates(monthly(30, '2026-01-01'), '2026-02-01', '2026-03-31')).toEqual(['2026-02-28', '2026-03-30'])
    expect(await dates(monthly(10, '2026-01-01'), '2026-03-01', '2026-03-31')).toEqual(['2026-03-10'])
  })

  it('monthly: not before the start date, even in the month it starts', async () => {
    expect(await dates(monthly(5, '2026-01-15'), '2026-01-01', '2026-03-31')).toEqual(['2026-02-05', '2026-03-05'])
  })

  it('weekly: every seven days, up to and including the end date', async () => {
    expect(await dates(weekly(1, '2026-01-05', '2026-02-16'), '2026-02-01', '2026-02-28')).toEqual(['2026-02-02', '2026-02-09', '2026-02-16'])
  })

  it('weekly: from the first of its weekday on or after the start date', async () => {
    // 21 April 2026 is a Tuesday.
    expect(await dates(weekly(2, '2026-04-21'), '2026-04-01', '2026-04-30')).toEqual(['2026-04-21', '2026-04-28'])
    expect(await dates(weekly(5, '2026-04-21'), '2026-04-01', '2026-04-30')).toEqual(['2026-04-24'])
    expect(await dates(weekly(0, '2026-04-21'), '2026-04-01', '2026-05-03')).toEqual(['2026-04-26', '2026-05-03'])
  })

  it('biweekly: every fourteen days from that first weekday, however far away the range is', async () => {
    expect(await dates(weekly(2, '2026-01-06', undefined, 'biweekly'), '2026-02-01', '2026-02-28')).toEqual(['2026-02-03', '2026-02-17'])
    expect(await dates(weekly(2, '2026-01-06', undefined, 'biweekly'), '2031-01-01', '2031-01-31')).toEqual(['2031-01-14', '2031-01-28'])
    // The range starts between two of them.
    expect(await dates(weekly(5, '2026-04-03', undefined, 'biweekly'), '2026-04-04', '2026-05-01')).toEqual(['2026-04-17', '2026-05-01'])
  })

  it('yearly: on the month and day it started, until it ends', async () => {
    const rule = yearly('2024-09-12', '2027-09-12')
    expect(await dates(rule, '2026-08-01', '2026-08-31')).toEqual([])
    expect(await dates(rule, '2026-09-01', '2026-09-30')).toEqual(['2026-09-12'])
    expect(await dates(rule, '2028-09-01', '2028-09-30')).toEqual([])
    expect(await dates(rule, '-infinity', 'infinity')).toEqual(['2024-09-12', '2025-09-12', '2026-09-12', '2027-09-12'])
  })

  it('yearly: one that starts on 29 February falls on 28 February in other years', async () => {
    const rule = yearly('2024-02-29')
    expect(await dates(rule, '2024-01-01', '2028-12-31')).toEqual(['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29'])
    // 2100 is not a leap year.
    expect(await dates(rule, '2100-01-01', '2100-12-31')).toEqual(['2100-02-28'])
  })

  it('counts both ends of the range and of the rule', async () => {
    const march = monthly(1, '2026-03-01', '2026-03-31')
    expect(await dates(march, '2026-03-01', '2026-03-01')).toEqual(['2026-03-01'])
    expect(await dates(monthly(31, '2026-03-01', '2026-03-31'), '2026-03-31', '2026-03-31')).toEqual(['2026-03-31'])
    expect(await dates(march, '2026-01-01', '2026-02-28')).toEqual([])
    expect(await dates(march, '2026-04-01', '2026-12-31')).toEqual([])
    expect(await dates(monthly(1, '2026-03-01'), '2026-04-01', '2026-03-01')).toEqual([])
  })

  it('needs both ends of the range, and stops at the year 2999', async () => {
    const rule = yearly('2990-06-01')
    expect(await pg.query(`select d from budget.rule_dates(jsonb_populate_record(null::budget.recurring_rule, $1::jsonb), null, null) d`, [rule])).toMatchObject({ rows: [] })
    expect(await dates(rule, '-infinity', 'infinity')).toHaveLength(10)
  })

  it('come out as pending occurrences, in the order they fall', async () => {
    const savings = { kind: 'transfer', to_account_id: b.savings, category_id: undefined }
    const rent = await b.rule({ name: 'Rent', amount_cents: -120_000, day_of_month: 5, start_date: '2026-01-05' })
    await b.rule({ name: 'Salary', amount_cents: 300_000, frequency: 'weekly', day_of_month: undefined, day_of_week: 3, start_date: '2026-04-01' })
    await b.rule({ name: 'Save', amount_cents: 5000, frequency: 'biweekly', day_of_month: undefined, day_of_week: 5, start_date: '2026-04-03', ...savings })
    await b.rule({ name: 'Gym', amount_cents: -4500, frequency: 'yearly', day_of_month: undefined, start_date: '2024-04-22' })

    expect(await pending('2026-04-01', '2026-04-30')).toEqual([
      ['2026-04-01', 'Salary'], ['2026-04-03', 'Save'], ['2026-04-05', 'Rent'], ['2026-04-08', 'Salary'], ['2026-04-15', 'Salary'],
      ['2026-04-17', 'Save'], ['2026-04-22', 'Gym'], ['2026-04-22', 'Salary'], ['2026-04-29', 'Salary'],
    ])
    expect(await pending('2026-04-22', '2026-04-22')).toEqual([['2026-04-22', 'Gym'], ['2026-04-22', 'Salary']])

    const [first] = await rows(pg, b.user, 'pending_occurrences($1, $2)', ['2026-04-05', '2026-04-05'])
    expect(first).toEqual({
      ledger_id: b.ledger, rule_id: rent.id, occurrence_date: '2026-04-05', kind: 'standard', name: 'Rent', payee: null,
      account_id: b.checking, to_account_id: null, category_id: b.home, amount_cents: -120_000, posting: 'confirm',
    })
    expect(await rows(pg, b.user, 'pending_occurrences($1, $2)', [null, null])).toEqual([])
  })
})

describe('saving a rule', () => {
  it('returns the rule', async () => {
    const args = b.ruleArgs({ name: ' rent ', payee: ' landlord ', end_date: day(90) })
    const saved = await call<SavedRule>(pg, b.user, 'save_rule', args)
    expect(saved.recurring_rule).toMatchObject({
      id: args.id, ledger_id: b.ledger, account_id: b.checking, kind: 'standard', to_account_id: null, category_id: b.home,
      name: 'rent', payee: 'landlord', amount_cents: -1000, frequency: 'monthly', day_of_month: 1, day_of_week: null,
      start_date: day(0), end_date: day(90), posting: 'confirm', removed_at: null, version: 1,
    })
    expect(await read(pg, b.user, 'select id, version from budget.recurring_rule')).toEqual([{ id: args.id, version: 1 }])
  })

  it('an edit replaces everything: what it leaves out is cleared', async () => {
    const rule = await b.rule({ payee: 'landlord', end_date: day(90), posting: 'auto' })
    const edited = await b.rule({ id: rule.id, expected_version: 1, kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 500, frequency: 'weekly', day_of_month: undefined, day_of_week: 0 })
    expect(edited).toMatchObject({ kind: 'transfer', to_account_id: b.savings, category_id: null, payee: null, frequency: 'weekly', day_of_month: null, day_of_week: 0, end_date: null, posting: 'confirm', version: 2 })
  })

  it.each<[string, () => Record<string, unknown>, Refusal]>([
    ['one without an id', () => ({ id: null }), invalid('a recurring transaction needs an id.', 'id')],
    ['one without a name', () => ({ name: ' \n ' }), invalid('a recurring transaction needs a name.', 'name')],
    ['a name that goes on and on', () => ({ name: 'x'.repeat(201) }), invalid("that's too long. use at most 200 characters.", 'name')],
    ['a payee that goes on and on', () => ({ payee: 'x'.repeat(201) }), invalid("that's too long. use at most 200 characters.", 'payee')],
    ['an unknown kind', () => ({ kind: 'split' }), invalid('pick whether this repeats as a transaction or as a transfer.', 'kind')],
    ['one without an account', () => ({ account_id: null }), invalid('a recurring transaction needs an account.', 'account_id')],
    ['an unknown account', () => ({ account_id: newId() }), refused('not-found', 'that account no longer exists.', 'account_id')],
    ['one without a category', () => ({ category_id: null }), invalid('pick a category for this recurring transaction.', 'category_id')],
    ['an unknown category', () => ({ category_id: newId() }), refused('not-found', 'that category no longer exists.', 'category_id')],
    ['a destination that is not for a transfer', () => ({ to_account_id: b.savings }), invalid('only recurring transfers can have a destination account.', 'to_account_id')],
    ['a transfer to nowhere', () => ({ kind: 'transfer', category_id: null, amount_cents: 5 }), invalid('pick the account this recurring transfer goes to.', 'to_account_id')],
    ['a transfer within one account', () => ({ kind: 'transfer', category_id: null, amount_cents: 5, to_account_id: b.checking }), invalid('a recurring transfer needs two different accounts.', 'to_account_id')],
    ['a transfer to an unknown account', () => ({ kind: 'transfer', category_id: null, amount_cents: 5, to_account_id: newId() }), refused('not-found', 'that account no longer exists.', 'to_account_id')],
    ['a transfer with a category', () => ({ kind: 'transfer', amount_cents: 5, to_account_id: b.savings }), invalid("a recurring transfer can't have a category.", 'category_id')],
    ['a transfer with a payee', () => ({ kind: 'transfer', category_id: null, amount_cents: 5, to_account_id: b.savings, payee: 'me' }), invalid("a recurring transfer can't have a payee.", 'payee')],
    ['a transfer of less than nothing', () => ({ kind: 'transfer', category_id: null, amount_cents: -5, to_account_id: b.savings }), invalid('a recurring transfer needs an amount above zero.', 'amount_cents')],
    ['one without an amount', () => ({ amount_cents: 0 }), invalid('a recurring transaction needs an amount.', 'amount_cents')],
    ['one cent too many', () => ({ amount_cents: 10_000_000_000_001 }), invalid('amounts must be at most 100 billion.', 'amount_cents')],
    ['an unknown frequency', () => ({ frequency: 'daily' }), invalid('pick how often this repeats.', 'frequency')],
    ['a monthly rule without a day', () => ({ day_of_month: null }), invalid('pick a day of the month.', 'day_of_month')],
    ['the 32nd', () => ({ day_of_month: 32 }), invalid('a day of the month is from 1 to 31.', 'day_of_month')],
    ['a monthly rule with a weekday', () => ({ day_of_week: 1 }), invalid('only something that repeats weekly or every 2 weeks has a day of the week.', 'day_of_week')],
    ['a weekly rule without a weekday', () => ({ frequency: 'weekly', day_of_month: null }), invalid('pick a day of the week.', 'day_of_week')],
    ['an eighth weekday', () => ({ frequency: 'biweekly', day_of_month: null, day_of_week: 7 }), invalid('a day of the week is from 0, for sunday, to 6.', 'day_of_week')],
    ['a yearly rule with a day of the month', () => ({ frequency: 'yearly' }), invalid('only something that repeats monthly has a day of the month.', 'day_of_month')],
    ['one without a start date', () => ({ start_date: null }), invalid('pick the date this starts.', 'start_date')],
    ['a mistyped year', () => ({ start_date: '0026-01-01' }), invalid('pick the date this starts.', 'start_date')],
    ['one that ends before it starts', () => ({ end_date: day(-1) }), invalid("this can't end before it starts.", 'end_date')],
    ['one that never ends, the wrong way', () => ({ end_date: 'infinity' }), invalid('pick the date this ends, or leave it out.', 'end_date')],
    ['an unknown way of posting', () => ({ posting: 'sometimes' }), invalid('pick whether this posts by itself or waits to be confirmed.', 'posting')],
    ['a save without a ledger', () => ({ ledger_id: null }), refused('not-found', 'that budget no longer exists.', 'ledger_id')],
    ['an edit to one that does not exist', () => ({ expected_version: 1 }), refused('not-found', 'that recurring transaction no longer exists.')],
  ])('refuses %s', async (_, over, refusal) => {
    expect(await call(pg, b.user, 'save_rule', b.ruleArgs(over()))).toEqual(refusal)
    expect(await read(pg, b.user, 'select id from budget.recurring_rule')).toEqual([])
  })

  it('says everything that is wrong at once', async () => {
    const { issues } = await call(pg, b.user, 'save_rule', b.ruleArgs({ name: '', amount_cents: 0, frequency: 'weekly', start_date: null }))
    expect(issues.map((i) => i.path?.[0])).toEqual(['name', 'amount_cents', 'day_of_month', 'day_of_week', 'start_date'])
  })

  it('refuses an id that is taken, and a stale edit', async () => {
    const rule = await b.rule()
    expect(await call(pg, b.user, 'save_rule', b.ruleArgs({ id: rule.id }))).toEqual(invalid('this recurring transaction already exists.', 'id'))
    await b.rule({ id: rule.id, expected_version: 1, name: 'laptop' })
    const stale = refused('stale', 'this recurring transaction was changed somewhere else. check the latest version and try again.', 'expected_version')
    expect(await call(pg, b.user, 'save_rule', b.ruleArgs({ id: rule.id, expected_version: 1, name: 'phone' }))).toEqual(stale)
    expect(await call(pg, b.user, 'stop_rule', { command_id: newId(), id: rule.id, expected_version: 1 })).toEqual(stale)
    expect(await call(pg, b.user, 'remove_rule', { command_id: newId(), id: rule.id, expected_version: 3 })).toEqual(stale)
    expect(await read(pg, b.user, 'select name, version, end_date, removed_at from budget.recurring_rule')).toEqual([{ name: 'laptop', version: 2, end_date: null, removed_at: null }])
  })
})

describe('the database itself', () => {
  const insert = (columns: string) => {
    const all: Record<string, string> = {
      id: `'${newId()}'`, ledger_id: `'${b.ledger}'`, account_id: `'${b.checking}'`, kind: `'standard'`, category_id: `'${b.food}'`, to_account_id: 'null',
      name: `'x'`, amount_cents: '-5', frequency: `'monthly'`, day_of_month: '1', day_of_week: 'null', start_date: `'2026-01-01'`, end_date: 'null', payee: 'null',
    }
    for (const pair of columns.split(';').filter(Boolean)) all[pair.split('=')[0]!.trim()] = pair.split('=')[1]!.trim()
    return `insert into budget.recurring_rule (${Object.keys(all).join(', ')}) values (${Object.values(all).join(', ')})`
  }

  it('accepts a rule that follows the rules', async () => {
    await asOwner(pg, insert(''))
    await asOwner(pg, insert(`kind = 'transfer'; category_id = null; to_account_id = '${b.savings}'; amount_cents = 5`))
    expect(await read(pg, b.user, 'select id from budget.recurring_rule')).toHaveLength(2)
  })

  it.each<[string, () => string | Promise<string>, RegExp]>([
    ['a rule without a category', () => insert('category_id = null'), /check constraint/],
    ['a transfer to nowhere', () => insert(`kind = 'transfer'; category_id = null; amount_cents = 5`), /check constraint/],
    ['a transfer within one account', () => insert(`kind = 'transfer'; category_id = null; amount_cents = 5; to_account_id = '${b.checking}'`), /check constraint/],
    ['a transfer of less than nothing', () => insert(`kind = 'transfer'; category_id = null; to_account_id = '${b.savings}'`), /check constraint/],
    ['a monthly rule without a day', () => insert('day_of_month = null'), /check constraint/],
    ['a weekly rule without a weekday', () => insert(`frequency = 'weekly'; day_of_month = null`), /check constraint/],
    ['a yearly rule with a weekday', () => insert(`frequency = 'yearly'; day_of_month = null; day_of_week = 1`), /check constraint/],
    ['a rule that ends before it starts', () => insert(`end_date = '2025-12-31'`), /check constraint/],
    ['a rule of nothing', () => insert('amount_cents = 0'), /check constraint/],
    ["another ledger's account", async () => insert(`account_id = '${(await openBudget(pg)).checking}'`), /foreign key constraint/],
    ["another ledger's category", async () => insert(`category_id = '${(await openBudget(pg)).food}'`), /foreign key constraint/],
  ])('refuses %s', async (_, write, message) => {
    await expect(asOwner(pg, await write())).rejects.toThrow(message)
  })

  it('refuses a second transaction for one occurrence, and half a link to a rule', async () => {
    const rule = await b.once(day(0))
    const { txn } = await b.post(rule.id, day(0))
    const other = await b.save()
    const link = (set: string) => asOwner(pg, `update budget.txn set ${set} where id = '${other.txn.id}'`)
    await expect(link(`rule_id = '${rule.id}', occurrence_date = '${day(0)}'`)).rejects.toThrow(/txn_occurrence_once/)
    await expect(link(`rule_id = '${rule.id}'`)).rejects.toThrow(/check constraint/)
    await expect(link(`rule_id = '${(await (await openBudget(pg)).rule()).id}', occurrence_date = '${day(0)}'`)).rejects.toThrow(/foreign key constraint/)
    // A deleted one is out of the way.
    await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })
    await link(`rule_id = '${rule.id}', occurrence_date = '${day(0)}'`)
  })

  it('makes ids that sort by the time they were made', async () => {
    const { rows: made } = await pg.query<{ a: string; b: string }>(`select budget.new_id()::text as a, (select budget.new_id()::text from pg_sleep(0.002)) as b`)
    expect(made[0]!.a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(made[0]!.a < made[0]!.b).toBe(true)
    expect(Math.abs(parseInt(made[0]!.a.replace('-', '').slice(0, 12), 16) - Date.now())).toBeLessThan(60_000)
  })
})

describe('posting an occurrence', () => {
  it('makes a transaction that says which occurrence it is', async () => {
    const rule = await b.once(day(-2), { payee: 'landlord', amount_cents: -120_000 })
    const txn_id = newId()
    const posted = await b.post(rule.id, day(-2), { txn_id })
    expect(posted.txn).toMatchObject({ id: txn_id, kind: 'standard', date: day(-2), payee: 'landlord', cleared: false, rule_id: rule.id, occurrence_date: day(-2), version: 1 })
    expect(posted.txn_line).toEqual([expect.objectContaining({ txn_id, account_id: b.checking, category_id: b.home, amount_cents: -120_000 })])
    expect(await b.balances()).toMatchObject({ checking: [-120_000, 0] })
    expect(await pending()).toEqual([])
  })

  it('takes the amount and the date it really happened', async () => {
    const paycheck = await b.once(day(-3), { name: 'pay', amount_cents: 250_000, category_id: b.food })
    const posted = await b.post(paycheck.id, day(-3), { amount_cents: 251_200, date: day(-1) })
    expect(posted.txn).toMatchObject({ date: day(-1), occurrence_date: day(-3) })
    expect(posted.txn_line[0]).toMatchObject({ amount_cents: 251_200 })
    expect(await pending()).toEqual([])
    // Changing the transaction afterwards, date included, doesn't bring the occurrence back.
    await b.save({ id: posted.txn.id, expected_version: 1, date: day(-10), lines: [b.line(b.checking, 99, b.food)] })
    expect(await pending()).toEqual([])
    expect(await txns()).toEqual([{ id: posted.txn.id, date: day(-10), rule_id: paycheck.id, occurrence_date: day(-3), deleted: false }])
  })

  it('makes a transfer with both sides', async () => {
    const rule = await b.once(day(0), { kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    const posted = await b.post(rule.id, day(0))
    expect(posted.txn).toMatchObject({ kind: 'transfer', payee: null })
    expect(posted.txn_line.map((l) => [l.account_id, l.amount_cents, l.category_id]).sort()).toEqual([[b.checking, -5000, null], [b.savings, 5000, null]].sort())
    expect(await b.balances()).toEqual({ checking: [-5000, 0], savings: [5000, 0] })
    expect(await b.post<Refusal>(rule.id, day(0), { amount_cents: 7000 })).toEqual(alreadyPosted)
  })

  it('happens once, whichever device asks second', async () => {
    const rule = await b.once(day(0))
    const first = { command_id: newId(), rule_id: rule.id, occurrence_date: day(0), txn_id: newId() }
    const posted = await call<SavedTxn>(pg, b.user, 'post_occurrence', first)
    // The other device, with its own command and its own id for the transaction.
    expect(await b.post<Refusal>(rule.id, day(0))).toEqual(alreadyPosted)
    expect(await b.post<Refusal>(rule.id, day(0), { amount_cents: -5, date: day(-1) })).toEqual(alreadyPosted)
    // And the first device again, because the reply was lost.
    expect(await call(pg, b.user, 'post_occurrence', first)).toEqual(posted)
    expect(await txns()).toHaveLength(1)
    expect(await b.balances()).toMatchObject({ checking: [-1000, 0] })
  })

  it.each<[string, (rule: string) => Record<string, unknown>, Refusal]>([
    ['a date the rule does not fall on', () => ({ occurrence_date: day(1) }), invalid("this recurring transaction doesn't fall on that date.", 'occurrence_date')],
    ['no date', () => ({ occurrence_date: null }), invalid("this recurring transaction doesn't fall on that date.", 'occurrence_date')],
    ['an unknown rule', () => ({ rule_id: newId() }), refused('not-found', 'that recurring transaction no longer exists.', 'rule_id')],
    ['a transaction without an id', () => ({ txn_id: null }), invalid('a transaction needs an id.', 'txn_id')],
    ['an amount of nothing', () => ({ amount_cents: 0 }), invalid('a transaction needs an amount.', 'amount_cents')],
    ['one cent too many', () => ({ amount_cents: -10_000_000_000_001 }), invalid('amounts must be at most 100 billion.', 'amount_cents')],
    ['a mistyped year', () => ({ date: '0026-01-01' }), invalid('pick a date for this transaction.', 'date')],
  ])('refuses %s', async (_, over, refusal) => {
    const rule = await b.once(day(0))
    expect(await call(pg, b.user, 'post_occurrence', { command_id: newId(), rule_id: rule.id, occurrence_date: day(0), txn_id: newId(), ...over(rule.id) })).toEqual(refusal)
    expect(await txns()).toEqual([])
  })

  it('refuses an id that is taken, and a transfer turned around', async () => {
    const { txn } = await b.save()
    const rule = await b.once(day(0), { kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    expect(await b.post<Refusal>(rule.id, day(0), { txn_id: txn.id })).toEqual(invalid('that id is already in use.', 'txn_id'))
    expect(await b.post<Refusal>(rule.id, day(0), { amount_cents: -5000 })).toEqual(invalid('a transfer needs an amount above zero.', 'amount_cents'))
  })

  it('early is fine: the transaction is dated when the rule falls, and is still coming up', async () => {
    const rule = await b.once(day(6))
    const { txn } = await b.post(rule.id, day(6))
    expect(txn.date).toBe(day(6))
    expect(await b.balances()).toMatchObject({ checking: [0, 0] })
    expect(await rows<Coming>(pg, b.user, 'coming_up($1, $2)', [day(0), day(30)])).toEqual([
      expect.objectContaining({ date: day(6), pending: false, overdue: false, txn_id: txn.id, rule_id: rule.id, name: 'rent', amount_cents: -1000 }),
    ])
  })
})

describe('deleting a posted transaction', () => {
  const remove = (id: string, expected_version: number) => call<SavedTxn>(pg, b.user, 'delete_transaction', { command_id: newId(), id, expected_version })
  const restore = <T = SavedTxn>(id: string, expected_version: number) => call<T>(pg, b.user, 'restore_transaction', { command_id: newId(), id, expected_version })

  it('makes its occurrence pending again, and restoring it posts it again', async () => {
    const rule = await b.once(day(-1))
    const { txn } = await b.post(rule.id, day(-1), { date: day(-4) })
    await remove(txn.id, 1)
    expect(await pending()).toEqual([[day(-1), 'rent']])
    expect((await restore(txn.id, 2)).txn).toMatchObject({ deleted_at: null, rule_id: rule.id, version: 3 })
    expect(await pending()).toEqual([])
  })

  it('lets it be posted again, and then refuses to restore the first', async () => {
    const rule = await b.once(day(-1))
    const first = await b.post(rule.id, day(-1))
    await remove(first.txn.id, 1)
    const second = await b.post(rule.id, day(-1), { amount_cents: -2000 })
    expect(second.txn).toMatchObject({ rule_id: rule.id, occurrence_date: day(-1) })

    expect(await restore<Refusal>(first.txn.id, 2)).toEqual(
      refused('already-posted', 'this was posted again after it was deleted. delete the newer transaction to restore this one.'),
    )
    expect(await b.balances()).toMatchObject({ checking: [-2000, 0] })
    await remove(second.txn.id, 1)
    expect((await restore(first.txn.id, 2)).txn).toMatchObject({ deleted_at: null, version: 3 })
    expect(await b.balances()).toMatchObject({ checking: [-1000, 0] })
  })

  it('refuses to restore it once the occurrence was skipped', async () => {
    const rule = await b.once(day(-1))
    const { txn } = await b.post(rule.id, day(-1))
    await remove(txn.id, 1)
    await b.skip(rule.id, day(-1))
    expect(await restore<Refusal>(txn.id, 2)).toEqual(refused('skipped', 'this was skipped after it was deleted. undo the skip to restore it.'))
    await call(pg, b.user, 'unskip_occurrence', { command_id: newId(), rule_id: rule.id, occurrence_date: day(-1) })
    expect((await restore(txn.id, 2)).txn.deleted_at).toBeNull()
  })

  it('still restores one whose rule was removed', async () => {
    const rule = await b.once(day(-1))
    const { txn } = await b.post(rule.id, day(-1))
    await remove(txn.id, 1)
    await call(pg, b.user, 'remove_rule', { command_id: newId(), id: rule.id, expected_version: 1 })
    expect((await restore(txn.id, 2)).txn).toMatchObject({ deleted_at: null, rule_id: rule.id })
  })
})

describe('editing a rule', () => {
  it('changes what is pending and leaves what was posted', async () => {
    const rule = await b.rule({ frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay(), start_date: day(-14), payee: 'shop' })
    expect(await pending('-infinity', day(7))).toEqual([[day(-14), 'rent'], [day(-7), 'rent'], [day(0), 'rent'], [day(7), 'rent']])
    await b.post(rule.id, day(-14))
    const before = await read(pg, b.user, 'select to_jsonb(t) as txn, (select jsonb_agg(l) from budget.txn_line l) as lines from budget.txn t')

    await b.rule({ id: rule.id, expected_version: 1, name: 'more rent', amount_cents: -3000, account_id: b.savings, category_id: b.food, frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay(), start_date: day(-14) })
    expect(await read(pg, b.user, 'select to_jsonb(t) as txn, (select jsonb_agg(l) from budget.txn_line l) as lines from budget.txn t')).toEqual(before)
    expect(await rows<Occurrence>(pg, b.user, 'pending_occurrences($1, $2)', ['-infinity', day(7)])).toEqual(
      [day(-7), day(0), day(7)].map((occurrence_date) => expect.objectContaining({ occurrence_date, name: 'more rent', amount_cents: -3000, account_id: b.savings, category_id: b.food })),
    )
  })

  it('to repeat on other days leaves the posted ones posted, and starts over from its start date', async () => {
    const rule = await b.rule({ frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay(), start_date: day(-14) })
    await b.post(rule.id, day(-14))
    await b.post(rule.id, day(-7))
    const moved = { id: rule.id, frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(1)).getUTCDay() }
    // With the start date moved along, nothing from before the change is overdue.
    await b.rule({ ...moved, expected_version: 1, start_date: day(0) })
    expect(await pending('-infinity', day(8))).toEqual([[day(1), 'rent'], [day(8), 'rent']])
    // With the old start date, the new days that nobody posted are.
    await b.rule({ ...moved, expected_version: 2, start_date: day(-14) })
    expect(await pending('-infinity', day(8))).toEqual([[day(-13), 'rent'], [day(-6), 'rent'], [day(1), 'rent'], [day(8), 'rent']])
    expect(await txns()).toHaveLength(2)
  })
})

describe('skipping', () => {
  const unskip = (rule_id: string, occurrence_date: string, user = b.user) => call(pg, user, 'unskip_occurrence', { command_id: newId(), rule_id, occurrence_date })

  it('takes an occurrence out of what is pending, and undoing it puts it back', async () => {
    const rule = await b.rule({ frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay() })
    expect(await b.skip(rule.id, day(7))).toEqual({ occurrence_skip: { ledger_id: b.ledger, rule_id: rule.id, occurrence_date: day(7), created_at: expect.any(String) } })
    expect(await pending('-infinity', day(14))).toEqual([[day(0), 'rent'], [day(14), 'rent']])
    expect(await unskip(rule.id, day(7))).toEqual({ deleted_occurrence_skip: { rule_id: rule.id, occurrence_date: day(7) } })
    expect(await pending('-infinity', day(14))).toEqual([[day(0), 'rent'], [day(7), 'rent'], [day(14), 'rent']])
    expect(await read(pg, b.user, 'select * from budget.occurrence_skip')).toEqual([])
  })

  it('twice, or undoing twice, is the same as once', async () => {
    const rule = await b.once(day(2))
    const first = await b.skip(rule.id, day(2))
    expect(await b.skip(rule.id, day(2))).toEqual(first)
    expect(await read(pg, b.user, 'select * from budget.occurrence_skip')).toHaveLength(1)
    const undone = await unskip(rule.id, day(2))
    expect(await unskip(rule.id, day(2))).toEqual(undone)
    expect(await pending()).toEqual([[day(2), 'rent']])
  })

  it('stands in the way of posting until it is undone', async () => {
    const rule = await b.once(day(0))
    await b.skip(rule.id, day(0))
    expect(await b.post<Refusal>(rule.id, day(0))).toEqual(refused('skipped', 'this one was skipped. undo the skip to post it.', 'occurrence_date'))
    await unskip(rule.id, day(0))
    expect(await b.post(rule.id, day(0))).toHaveProperty('txn')
  })

  it('is refused for one that is posted, a date the rule does not fall on, or an unknown rule', async () => {
    const rule = await b.rule({ frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay() })
    await b.post(rule.id, day(0))
    expect(await b.skip<Refusal>(rule.id, day(0))).toEqual(alreadyPosted)
    expect(await b.skip<Refusal>(rule.id, day(1))).toEqual(invalid("this recurring transaction doesn't fall on that date.", 'occurrence_date'))
    const unknown = refused('not-found', 'that recurring transaction no longer exists.', 'rule_id')
    expect(await b.skip<Refusal>(newId(), day(0))).toEqual(unknown)
    expect(await unskip(newId(), day(0))).toEqual(unknown)
    expect(await read(pg, b.user, 'select * from budget.occurrence_skip')).toEqual([])
  })
})

describe('stopping and removing', () => {
  const weekly = () => b.rule({ frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay(), start_date: day(-7) })
  const stop = <T = SavedRule>(id: string, expected_version: number, last_date?: string) => call<T>(pg, b.user, 'stop_rule', { command_id: newId(), id, expected_version, last_date })
  const remove = <T = SavedRule>(id: string, expected_version: number) => call<T>(pg, b.user, 'remove_rule', { command_id: newId(), id, expected_version })

  it('a stopped rule falls on today for the last time, and keeps what was already pending', async () => {
    const rule = await weekly()
    expect((await stop(rule.id, 1)).recurring_rule).toMatchObject({ end_date: day(0), version: 2, removed_at: null })
    expect(await pending()).toEqual([[day(-7), 'rent'], [day(0), 'rent']])
  })

  it('a rule can be stopped on a chosen date, and started again by saving it without one', async () => {
    const rule = await weekly()
    expect((await stop(rule.id, 1, day(13))).recurring_rule.end_date).toBe(day(13))
    expect(await pending()).toEqual([[day(-7), 'rent'], [day(0), 'rent'], [day(7), 'rent']])
    await b.rule({ id: rule.id, expected_version: 2, frequency: 'weekly', day_of_month: undefined, day_of_week: rule.day_of_week, start_date: day(-7) })
    expect(await pending('-infinity', day(14))).toHaveLength(4)
  })

  it('a rule cannot be stopped before it starts', async () => {
    const rule = await weekly()
    expect(await stop<Refusal>(rule.id, 1, day(-8))).toEqual(invalid("this hasn't started by then. remove it instead.", 'last_date'))
    expect(await stop<Refusal>(rule.id, 1, 'infinity')).toEqual(invalid('pick a last date.', 'last_date'))
    expect(await stop<Refusal>(newId(), 1)).toEqual(refused('not-found', 'that recurring transaction no longer exists.'))
  })

  it('a removed rule has nothing pending, and its transactions stay', async () => {
    const rule = await weekly()
    const { txn } = await b.post(rule.id, day(-7))
    await b.skip(rule.id, day(7))
    expect((await remove(rule.id, 1)).recurring_rule).toMatchObject({ removed_at: expect.any(String), version: 2 })
    expect(await pending()).toEqual([])
    expect(await txns()).toEqual([{ id: txn.id, date: day(-7), rule_id: rule.id, occurrence_date: day(-7), deleted: false }])
    expect(await b.balances()).toMatchObject({ checking: [-1000, 0] })
    expect(await projection(b.checking)).toMatchObject({ projected_cents: -1000, overdue_count: 0 })
  })

  it('a removed rule cannot be edited, stopped, posted or skipped', async () => {
    const rule = await weekly()
    await remove(rule.id, 1)
    const removed = refused('not-found', 'this recurring transaction was removed.')
    const removedRule = refused('not-found', 'this recurring transaction was removed.', 'rule_id')
    expect(await call(pg, b.user, 'save_rule', b.ruleArgs({ id: rule.id, expected_version: 2 }))).toEqual(removed)
    expect(await stop<Refusal>(rule.id, 2)).toEqual(removed)
    expect(await b.post<Refusal>(rule.id, day(0))).toEqual(removedRule)
    expect(await b.skip<Refusal>(rule.id, day(0))).toEqual(removedRule)
    expect(await postDue()).toEqual({ posted: 0 })
  })
})

describe('rules that post themselves', () => {
  it('only the server can run the job', async () => {
    await expect(asUser(pg, b.user, (tx) => rpc(tx, 'budget.post_due_occurrences'))).rejects.toThrow(/permission denied/)
  })

  it('post what is due today, once, however often the job runs', async () => {
    const auto = await b.once(day(0), { posting: 'auto', payee: 'landlord', amount_cents: -120_000 })
    await b.once(day(0), { name: 'by hand' })
    await b.once(day(1), { name: 'tomorrow', posting: 'auto' })

    expect(await postDue()).toEqual({ posted: 1 })
    expect(await postDue()).toEqual({ posted: 0 })
    expect(await postDue()).toEqual({ posted: 0 })
    const [txn] = await txns()
    expect(await txns()).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-7/), date: day(0), rule_id: auto.id, occurrence_date: day(0), deleted: false }])
    expect(await read(pg, b.user, 'select kind, payee, cleared, account_id, category_id, amount_cents from budget.txn_summary')).toEqual([
      { kind: 'standard', payee: 'landlord', cleared: false, account_id: b.checking, category_id: b.home, amount_cents: -120_000 },
    ])
    expect(await pending()).toEqual([[day(0), 'by hand'], [day(1), 'tomorrow']])
    // What it made is an ordinary transaction.
    expect(await call(pg, b.user, 'save_transaction', b.txnArgs({ id: txn!.id, expected_version: 1 }))).toHaveProperty('txn')
  })

  it('and the person posting the same one make one transaction between them', async () => {
    const [mine, jobs] = [await b.once(day(0), { posting: 'auto' }), await b.once(day(0), { posting: 'auto', name: 'other' })]
    await b.post(mine.id, day(0))
    expect(await postDue()).toEqual({ posted: 1 })
    expect(await b.post<Refusal>(jobs.id, day(0))).toEqual(alreadyPosted)
    expect(await txns()).toHaveLength(2)
  })

  it('post a transfer with both sides', async () => {
    await b.once(day(0), { posting: 'auto', kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    expect(await postDue()).toEqual({ posted: 1 })
    expect(await b.balances()).toEqual({ checking: [-5000, 0], savings: [5000, 0] })
  })

  it('leave alone one that was skipped, and one whose transaction was deleted', async () => {
    const [skipped, deleted] = [await b.once(day(0), { posting: 'auto', name: 'skipped' }), await b.once(day(0), { posting: 'auto', name: 'deleted' })]
    await b.skip(skipped.id, day(0))
    expect(await postDue()).toEqual({ posted: 1 })
    const [txn] = await txns()
    await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn!.id, expected_version: 1 })

    expect(await postDue()).toEqual({ posted: 0 })
    // Pending again, for the person to post or skip.
    expect(await pending()).toEqual([[day(0), 'deleted']])
    expect(await b.post(deleted.id, day(0))).toHaveProperty('txn')
  })

  it('leave what fell before the rule was last saved, and catch up on what the job missed since', async () => {
    const dow = new Date(day(0)).getUTCDay()
    const rule = await b.rule({ posting: 'auto', frequency: 'weekly', day_of_month: undefined, day_of_week: dow, start_date: day(-21) })
    // Made today: the three weeks before are overdue, and only today's is posted.
    expect(await postDue()).toEqual({ posted: 1 })
    expect(await pending('-infinity', day(0))).toEqual([[day(-21), 'rent'], [day(-14), 'rent'], [day(-7), 'rent']])

    // As if it was last saved ten days ago, and the job hasn't run since.
    await pg.query(`update budget.recurring_rule set updated_at = now() - interval '10 days' where id = $1`, [rule.id])
    expect(await postDue()).toEqual({ posted: 1 })
    expect(await pending('-infinity', day(0))).toEqual([[day(-21), 'rent'], [day(-14), 'rent']])
    expect((await txns()).map((t) => t.date).sort()).toEqual([day(-7), day(0)])
  })

  it('go by the date where the ledger is kept', async () => {
    const [ahead, behind] = [await openBudget(pg, 'Pacific/Kiritimati'), await openBudget(pg, 'Etc/GMT+12')]
    for (const x of [ahead, behind]) await x.once(day(3), { posting: 'auto' })
    const posted = async () => [(await txns(ahead)).length, (await txns(behind)).length]

    // An hour before that date starts in UTC: already the afternoon of it in Kiritimati.
    await postDue(`${day(2)}T23:00:00Z`)
    expect(await posted()).toEqual([1, 0])
    // Eleven hours into it in UTC: still the evening before on the other side of the date line.
    await postDue(`${day(3)}T11:00:00Z`)
    expect(await posted()).toEqual([1, 0])
    await postDue(`${day(3)}T12:00:00Z`)
    expect(await posted()).toEqual([1, 1])
  })
})

describe('what is coming up', () => {
  it('is pending occurrences and transactions dated after today, each once', async () => {
    const overdue = await b.once(day(-3), { name: 'overdue' })
    const transfer = await b.once(day(4), { name: 'save', kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    const future = await b.save({ date: day(2), payee: 'dentist', lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
    const moved = await b.save({ date: day(3), kind: 'transfer', lines: [b.line(b.savings, -40), b.line(b.checking, 40)] })
    await b.save({ date: day(0), payee: 'today' })
    await b.save({ date: day(-1), payee: 'yesterday' })
    await b.once(day(31), { name: 'too far' })
    await b.skip((await b.once(day(5), { name: 'skipped' })).id, day(5))

    const coming = await rows<Coming>(pg, b.user, 'coming_up($1, $2)', ['-infinity', day(30)], 't.date')
    expect(coming.map((c) => [c.date, c.name ?? c.payee, c.pending, c.overdue, c.amount_cents])).toEqual([
      [day(-3), 'overdue', true, true, -1000],
      [day(2), 'dentist', false, false, -1000],
      [day(3), null, false, false, 40],
      [day(4), 'save', true, false, 5000],
    ])
    expect(coming[0]).toMatchObject({ rule_id: overdue.id, occurrence_date: day(-3), txn_id: null, account_id: b.checking, category_id: b.home, kind: 'standard', posting: 'confirm' })
    // A split has no one category.
    expect(coming[1]).toMatchObject({ rule_id: null, occurrence_date: null, txn_id: future.txn.id, account_id: b.checking, to_account_id: null, category_id: null, kind: 'standard' })
    expect(coming[2]).toMatchObject({ txn_id: moved.txn.id, account_id: b.savings, to_account_id: b.checking, kind: 'transfer' })
    expect(coming[3]).toMatchObject({ rule_id: transfer.id, account_id: b.checking, to_account_id: b.savings, kind: 'transfer' })

    // From today on, the overdue one is out of range.
    expect(await rows<Coming>(pg, b.user, 'coming_up($1, $2)', [day(0), day(2)])).toHaveLength(1)
  })

  it('shows a transfer on both of its accounts', async () => {
    const rule = await b.once(day(4), { name: 'save', kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 5000 })
    const sides = () => rows<{ account_id: string; amount_cents: number; other_account_id: string; pending: boolean }>(pg, b.user, 'coming_up_by_account($1, $2)', [day(0), day(30)], 't.amount_cents')
    const both = [
      expect.objectContaining({ account_id: b.checking, amount_cents: -5000, other_account_id: b.savings }),
      expect.objectContaining({ account_id: b.savings, amount_cents: 5000, other_account_id: b.checking }),
    ]
    expect(await sides()).toEqual(both)
    expect((await sides()).map((s) => s.pending)).toEqual([true, true])
    // Posted early, it is a transaction with a future date, and each account sees the same.
    await b.post(rule.id, day(4))
    expect(await sides()).toEqual(both)
    expect((await sides()).map((s) => s.pending)).toEqual([false, false])
  })
})

describe('projections', () => {
  it('add what is overdue, what is dated ahead and what is pending to the current balance', async () => {
    await b.save({ kind: 'opening', date: day(-30), lines: [b.line(b.checking, 100_000)] })
    await b.once(day(-3), { name: 'overdue bill', amount_cents: -20_000 })
    await b.once(day(5), { name: 'pay', amount_cents: 50_000 })
    await b.save({ date: day(7), lines: [b.line(b.checking, -1000, b.food)] })
    await b.once(day(10), { name: 'rent', amount_cents: -150_000 })
    await b.once(day(30), { name: 'last day', amount_cents: 500 })
    await b.once(day(31), { name: 'too far', amount_cents: -999_999 })
    await b.skip((await b.once(day(8), { name: 'skipped', amount_cents: -999_999 })).id, day(8))
    const posted = await b.once(day(-2), { name: 'posted', amount_cents: -700 })
    await b.post(posted.id, day(-2))

    expect(await b.balances()).toMatchObject({ checking: [99_300, 0] })
    expect(await forecast(b.checking)).toEqual([
      [day(0), -20_000, 79_300],
      [day(5), 50_000, 129_300],
      [day(7), -1000, 128_300],
      [day(10), -150_000, -21_700],
      [day(30), 500, -21_200],
    ])
    expect(await projection(b.checking)).toEqual({
      ledger_id: b.ledger, account_id: b.checking, today: day(0), through: day(30),
      current_cents: 99_300, projected_cents: -21_200, low_cents: -21_700, low_date: day(10), overdue_count: 1,
    })
    // On another date: through day 6, and through today.
    expect(await projection(b.checking, 6)).toMatchObject({ through: day(6), projected_cents: 129_300, low_cents: 79_300, low_date: day(0) })
    expect(await projection(b.checking, 0)).toMatchObject({ through: day(0), projected_cents: 79_300, low_cents: 79_300, low_date: day(0) })
    // An account with nothing coming.
    expect(await projection(b.savings)).toMatchObject({ current_cents: 0, projected_cents: 0, low_cents: 0, low_date: day(0), overdue_count: 0 })
    expect(await forecast(b.savings)).toEqual([])
  })

  it('never put the low point above the current balance', async () => {
    await b.save({ kind: 'opening', date: day(-30), lines: [b.line(b.checking, 5000)] })
    await b.once(day(-1), { name: 'late pay', amount_cents: 100 })
    await b.once(day(3), { name: 'pay', amount_cents: 100 })
    expect(await projection(b.checking)).toMatchObject({ current_cents: 5000, projected_cents: 5200, low_cents: 5000, low_date: day(0), overdue_count: 1 })
  })

  it('give the first date of a low point that comes twice', async () => {
    await b.once(day(2), { amount_cents: -500 })
    await b.once(day(4), { amount_cents: 500, name: 'back' })
    await b.once(day(6), { amount_cents: -500, name: 'again' })
    expect(await projection(b.checking)).toMatchObject({ low_cents: -500, low_date: day(2), projected_cents: -500 })
  })

  it('show a recurring transfer on both accounts, and it cancels out', async () => {
    await b.save({ kind: 'opening', date: day(-30), lines: [b.line(b.checking, 40_000)] })
    await b.save({ kind: 'opening', date: day(-30), lines: [b.line(b.savings, 1000)] })
    const rule = await b.rule({ name: 'save', kind: 'transfer', to_account_id: b.savings, category_id: undefined, amount_cents: 30_000, frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(4)).getUTCDay(), start_date: day(-3) })
    const total = async (column: 'current_cents' | 'projected_cents') => (await rows<Projection>(pg, b.user, 'account_projection(12)')).reduce((sum, p) => sum + p[column], 0)

    // Twice in the next twelve days, and one is overdue.
    const expected = async () => {
      expect(await projection(b.checking, 12)).toMatchObject({ current_cents: 40_000, projected_cents: -50_000, low_cents: -50_000, low_date: day(11), overdue_count: 1 })
      expect(await projection(b.savings, 12)).toMatchObject({ current_cents: 1000, projected_cents: 91_000, low_cents: 1000, low_date: day(0), overdue_count: 1 })
      expect(await forecast(b.savings, 12)).toEqual([[day(0), 30_000, 31_000], [day(4), 30_000, 61_000], [day(11), 30_000, 91_000]])
      expect(await total('projected_cents')).toBe(41_000)
    }
    await expected()
    expect(await total('current_cents')).toBe(41_000)

    // Posting the overdue one moves it from the projection into the balance, and nothing else changes.
    await b.post(rule.id, day(-3))
    expect(await projection(b.checking, 12)).toMatchObject({ current_cents: 10_000, projected_cents: -50_000, low_cents: -50_000, overdue_count: 0 })
    expect(await projection(b.savings, 12)).toMatchObject({ current_cents: 31_000, projected_cents: 91_000, low_cents: 31_000, overdue_count: 0 })
    expect(await total('projected_cents')).toBe(41_000)
  })

  it('go by the date where the ledger is kept', async () => {
    const [ahead, behind] = [await openBudget(pg, 'Pacific/Kiritimati'), await openBudget(pg, 'Etc/GMT+12')]
    const today = async (x: typeof b) => (await read<{ today: string }>(pg, x.user, 'select budget.today($1)::text as today', [x.ledger]))[0]!.today
    // Today on the far side of the date line is yesterday, or the day before, on the near side.
    const date = await today(behind)
    for (const x of [ahead, behind]) await x.once(date)
    expect(await projection(ahead.checking, 30, ahead)).toMatchObject({ today: await today(ahead), overdue_count: 1 })
    expect(await projection(behind.checking, 30, behind)).toMatchObject({ today: date, overdue_count: 0, projected_cents: -1000 })
  })
})
