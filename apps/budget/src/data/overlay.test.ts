import { describe, expect, it } from 'vitest'
import { saveTransaction, toTransaction } from './commands.ts'
import type { Entry } from './device.ts'
import { accountsChangedSince, registerWithChanges, withChanges } from './overlay.ts'
import type { RegisterRow, Rows, Snapshot, Transaction } from './rows.ts'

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

  it('adds a new record after the others', () => {
    const rows = withChanges({ asOf: READ_AT, rows: [{ id: 'a', version: 1 }] }, [entry(lunch)], (r: Rows) => r.txn && { id: r.txn.id, version: 1 })
    expect(rows).toEqual([{ id: 'a', version: 1 }, { id: lunch.id, version: 1, waiting: true }])
  })
})
