import { describe, expect, it } from 'vitest'
import {
  deleteTransaction,
  postOccurrence,
  removeRule,
  saveRule,
  saveTransaction,
  setPlan,
  skipOccurrence,
  stopRule,
  toTransaction,
  unskipOccurrence,
  type Command,
} from './commands.ts'
import type { Entry } from './device.ts'
import {
  accountsChangedSince,
  actualsChangedSince,
  latestWithChanges,
  pendingWithChanges,
  planWithChanges,
  projectionsChangedSince,
  registerWithChanges,
  skipsWithChanges,
  withChanges,
} from './overlay.ts'
import type { Occurrence, RecurringRule, RegisterRow, Rows, Snapshot, Transaction } from './rows.ts'

const CHECKING = 'checking'
const READ_AT = 1000

const made = (payee: string, date: string, before?: Transaction, account_id = CHECKING): Transaction =>
  toTransaction(saveTransaction('ledger', { kind: 'standard', date, payee, lines: [{ account_id, category_id: 'food', amount_cents: -100 }] }, before).rows)!

const entry = (transaction: Transaction, over: Partial<Entry> = {}): Entry => {
  const { lines, ...txn } = transaction
  return { seq: 1, id: txn.id, name: 'save_transaction', args: {}, record: txn.id, rows: { txn, txn_line: lines }, madeAt: 0, state: 'waiting', ...over }
}
const page = (...transactions: Transaction[]): Snapshot<RegisterRow> => ({
  asOf: READ_AT,
  rows: transactions.map((transaction, i) => ({ amount_cents: -100, balance_cents: 500, position: 10 - i, transaction })),
})
const payees = (pages: Snapshot<RegisterRow>[], entries: Entry[], complete = true) =>
  registerWithChanges(pages, complete, CHECKING, entries).map((row) => row.transaction.payee)

describe('a change laid over what was read', () => {
  const lunch = made('lunch', '2026-12-10')

  it('counts until a read that began after it was saved', () => {
    const edited = entry(made('dinner', '2026-12-10', lunch), { state: 'saved' })
    expect(payees([page(lunch)], [{ ...edited, savedAt: READ_AT + 1 }])).toEqual(['dinner'])
    // Saved and read in the same millisecond: the server had it before the answer came back.
    expect(payees([page(lunch)], [{ ...edited, savedAt: READ_AT }])).toEqual(['lunch'])
    expect([...accountsChangedSince(READ_AT, [{ ...edited, savedAt: READ_AT }])]).toEqual([])
    expect([...accountsChangedSince(READ_AT, [{ ...edited, savedAt: READ_AT + 1 }])]).toEqual([CHECKING])
  })

  it("doesn't cover a version that is as new or newer", () => {
    const mine = entry(made('mine', '2026-12-10', lunch))
    const theirs = { ...lunch, payee: 'theirs', version: 2 }
    expect(payees([page(lunch)], [mine])).toEqual(['mine'])
    expect(payees([page(theirs)], [mine])).toEqual(['theirs'])
  })

  it("isn't shown once it was refused", () => {
    expect(payees([page(lunch)], [entry(made('mine', '2026-12-10', lunch), { state: 'refused' })])).toEqual(['lunch'])
  })

  it('takes a transaction off the register when it moves to another account', () => {
    expect(payees([page(lunch)], [entry(made('lunch', '2026-12-10', lunch, 'savings'))])).toEqual([])
  })

  it('goes where the server will put it, and is left out if that part is not loaded', () => {
    const older = made('older', '2026-12-01')
    const between = entry(made('between', '2026-12-05'))
    const before = entry(made('before', '2026-11-01'))
    expect(payees([page(lunch), page(older)], [between, before])).toEqual(['lunch', 'between', 'older', 'before'])
    expect(payees([page(lunch), page(older)], [between, before], false)).toEqual(['lunch', 'between', 'older'])
  })

  it("goes into every account's latest, up to a date", () => {
    const older = made('older', '2026-12-01')
    const latest = (complete: boolean, ...changes: Transaction[]) =>
      latestWithChanges({ asOf: READ_AT, rows: [lunch, older] }, complete, '2027-01-14', changes.map((change) => entry(change))).map((row) => row.payee)
    const changes = [made('soon', '2027-01-14'), made('much later', '2027-01-15'), made('elsewhere', '2026-12-05', undefined, 'savings'), made('before', '2026-11-01')]
    expect(latest(true, ...changes)).toEqual(['soon', 'lunch', 'elsewhere', 'older', 'before'])
    expect(latest(false, ...changes)).toEqual(['soon', 'lunch', 'elsewhere', 'older'])
    expect(latest(true, { ...lunch, version: 2, deleted_at: '2026-12-11' })).toEqual(['older'])
  })

  it('adds a new record after the others', () => {
    const rows = withChanges({ asOf: READ_AT, rows: [{ id: 'a', version: 1 }] }, [entry(lunch)], (r: Rows) => r.txn && { id: r.txn.id, version: 1 })
    expect(rows).toEqual([{ id: 'a', version: 1 }, { id: lunch.id, version: 1, waiting: true }])
  })
})

const sent = (...commands: Command[]): Entry[] =>
  commands.map(({ name, args, rows }, seq) => ({ seq, id: String(seq), name, args, record: '', rows, madeAt: 0, state: 'waiting' }))

describe('what is pending, with this device\'s changes', () => {
  const rent = saveRule('ledger', {
    ...{ account_id: CHECKING, kind: 'standard', name: 'rent', category_id: 'home', amount_cents: -100 },
    ...{ frequency: 'monthly', day_of_month: 1, start_date: '2026-01-01' },
  }).rows.recurring_rule!
  const on = (occurrence_date: string): Occurrence => {
    const { id: rule_id, kind, name, payee, account_id, to_account_id, category_id, amount_cents, posting } = rent
    return { rule_id, occurrence_date, kind, name, payee, account_id, to_account_id, category_id, amount_cents, posting }
  }
  const [november, december, january] = [on('2026-11-01'), on('2026-12-01'), on('2027-01-01')]
  const dates = (...commands: Command[]) =>
    pendingWithChanges({ asOf: READ_AT, rows: [november, december, january] }, sent(...commands)).map((row) => row.occurrence_date)
  const edited = (change: Partial<RecurringRule>) => saveRule('ledger', { ...rent, ...change }, rent)

  it('leaves out what was posted or skipped, until that is undone', () => {
    const post = postOccurrence('ledger', november, { date: '2026-11-03', amount_cents: -90 })
    expect(dates(post)).toEqual(['2026-12-01', '2027-01-01'])
    expect(dates(post, skipOccurrence(december))).toEqual(['2027-01-01'])
    expect(dates(post, deleteTransaction(toTransaction(post.rows)!))).toHaveLength(3)
    expect(dates(skipOccurrence(december), unskipOccurrence(december))).toHaveLength(3)
  })

  it('follows changes to the rule', () => {
    expect(dates(removeRule(rent))).toEqual([])
    expect(dates(stopRule(rent, '2026-12-15'))).toEqual(['2026-11-01', '2026-12-01'])
    expect(dates(edited({ start_date: '2027-01-01' }))).toEqual(['2027-01-01'])
    // The new dates come from the server.
    expect(dates(edited({ day_of_month: 5 }))).toEqual([])
    const [first] = pendingWithChanges({ asOf: READ_AT, rows: [november] }, sent(edited({ amount_cents: -120, account_id: 'joint' })))
    expect(first).toEqual({ ...november, amount_cents: -120, account_id: 'joint' })
  })

  it('knows which projections are missing something', () => {
    const changed = (...commands: Command[]) => [...projectionsChangedSince(READ_AT, sent(...commands), [rent])]
    expect(changed()).toEqual([])
    expect(changed(skipOccurrence(december))).toEqual([CHECKING])
    expect(changed(edited({ kind: 'transfer', to_account_id: 'savings' }))).toEqual([CHECKING, 'savings'])
  })

  it('adds and takes away what was skipped', () => {
    const skips = (...commands: Command[]) => skipsWithChanges({ asOf: READ_AT, rows: [{ rule_id: rent.id, occurrence_date: '2026-11-01' }] }, sent(...commands)).map((skip) => skip.occurrence_date)
    expect(skips(skipOccurrence(december))).toEqual(['2026-11-01', '2026-12-01'])
    expect(skips(skipOccurrence(december), unskipOccurrence(december), unskipOccurrence(november))).toEqual([])
  })
})

describe("a month's plan, with this device's changes", () => {
  const [DECEMBER, JANUARY] = ['2026-12-01', '2027-01-01']
  const [food] = setPlan('ledger', DECEMBER, [{ category_id: 'food', planned_cents: 40_000 }]).rows.plan!
  const amounts = (...commands: Command[]) =>
    [...planWithChanges({ asOf: READ_AT, rows: [food!] }, sent(...commands), DECEMBER).values()].map((row) => [row.category_id, row.planned_cents, row.waiting])

  it('covers the amounts that were changed, in that month', () => {
    const edit = setPlan('ledger', DECEMBER, [
      { category_id: 'food', planned_cents: 45_000, before: food! },
      { category_id: 'rent', planned_cents: 90_000 },
    ])
    expect(amounts()).toEqual([['food', 40_000, undefined]])
    expect(amounts(edit, setPlan('ledger', JANUARY, [{ category_id: 'pay', planned_cents: 1 }]))).toEqual([
      ['food', 45_000, true],
      ['rent', 90_000, true],
    ])
  })

  it('knows when what happened is missing something', () => {
    const transfer = saveTransaction('ledger', { kind: 'transfer', date: DECEMBER, lines: [{ account_id: 'a', amount_cents: -1 }, { account_id: 'b', amount_cents: 1 }] })
    expect(actualsChangedSince(READ_AT, sent(transfer))).toBe(false)
    expect(actualsChangedSince(READ_AT, [entry(made('lunch', DECEMBER))])).toBe(true)
  })
})
