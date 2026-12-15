import { asOwner, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { call, day, newId, openBudget, read, type Refusal, type SavedTxn } from './helpers.ts'

let pg: PGlite
let b: Awaited<ReturnType<typeof openBudget>>

beforeAll(async () => {
  pg = await startDatabase()
})
beforeEach(async () => {
  b = await openBudget(pg)
})
afterAll(() => pg.close())

/** A refusal with one issue. */
const refused = (code: string, message: string, ...path: (string | number)[]): Refusal => ({ issues: [{ code, message, ...(path.length ? { path } : {}) }] })
const invalid = (message: string, ...path: (string | number)[]) => refused('invalid-input', message, ...path)

describe('saving', () => {
  it('returns the transaction and its lines', async () => {
    const args = b.txnArgs({ payee: ' corner shop ', memo: '', lines: [{ ...b.line(b.checking, -1250, b.food), memo: 'lunch' }] })
    const saved = await call<SavedTxn>(pg, b.user, 'save_transaction', args)
    expect(saved.txn).toMatchObject({ id: args.id, kind: 'standard', date: day(0), payee: 'corner shop', memo: null, cleared: false, deleted_at: null, version: 1 })
    expect(saved.txn_line).toEqual([expect.objectContaining({ txn_id: args.id, account_id: b.checking, category_id: b.food, amount_cents: -1250, memo: 'lunch' })])
    expect(await read(pg, b.user, 'select id, version from budget.txn')).toEqual([{ id: args.id, version: 1 }])
  })

  it('a transfer moves both balances in one transaction', async () => {
    await b.save({ kind: 'opening', lines: [b.line(b.checking, 50_000)], cleared: true })
    const saved = await b.save({ kind: 'transfer', lines: [b.line(b.checking, -20_000), b.line(b.savings, 20_000)] })
    expect(saved.txn_line).toHaveLength(2)
    expect(await b.balances()).toEqual({ checking: [30_000, 50_000], savings: [20_000, 0] })
    expect(await read(pg, b.user, `select id from budget.txn where kind = 'transfer'`)).toEqual([{ id: saved.txn.id }])
  })

  it('a split is one transaction with several categories', async () => {
    const saved = await b.save({ lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
    expect(saved.txn_line.map((l) => [l.category_id, l.amount_cents])).toEqual([
      [b.food, -700],
      [b.home, -300],
    ])
    expect(await b.balances()).toMatchObject({ checking: [-1000, 0] })
  })

  it('an adjustment is one line, with or without a category', async () => {
    await b.save({ kind: 'adjustment', lines: [b.line(b.checking, 25)] })
    await b.save({ kind: 'adjustment', lines: [b.line(b.checking, 50, b.food)] })
    expect(await b.balances()).toMatchObject({ checking: [75, 0] })
  })

  it('an edit replaces everything: what it leaves out is cleared', async () => {
    const { txn } = await b.save({ payee: 'shop', memo: 'note' })
    const second = await b.save({ id: txn.id, expected_version: 1, kind: 'adjustment', cleared: true, lines: [b.line(b.checking, 5)] })
    expect(second.txn).toMatchObject({ kind: 'adjustment', cleared: true, payee: null, memo: null, version: 2 })
    expect((await b.save({ id: txn.id, expected_version: 2, payee: 'shop' })).txn).toMatchObject({ kind: 'standard', cleared: false, payee: 'shop', version: 3 })
  })

  it('takes a whole amount however it is written', async () => {
    // As JSON text, because JSON.stringify would write 5.0 as 5.
    const lines = (amount: string) => JSON.stringify([b.line(b.checking, 0, b.food)]).replace('"amount_cents":0', `"amount_cents":${amount}`)
    for (const [amount, cents] of [['-5.0', -5], ['"-1250.00"', -1250], ['-1e3', -1000]] as const) {
      const saved = await b.save({ lines: lines(amount) })
      expect(saved.txn_line?.map((l) => l.amount_cents), amount).toEqual([cents])
    }
  })

  it('drops whitespace around text, of any kind', async () => {
    const saved = await b.save({ payee: '\u00a0corner shop\n', memo: '\t\u3000', lines: [{ ...b.line(b.checking, -5, b.food), memo: '\ufeff lunch\r\n' }] })
    expect(saved.txn).toMatchObject({ payee: 'corner shop', memo: null })
    expect(saved.txn_line[0]).toMatchObject({ memo: 'lunch' })
  })

  it('an edit replaces the lines and raises the version', async () => {
    const first = await b.save({ lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
    const kept = { id: first.txn_line[0]!.id, account_id: b.savings, category_id: b.food, amount_cents: -900 }
    const second = await b.save({ id: first.txn.id, expected_version: 1, lines: [kept], date: day(-3) })
    expect(second.txn).toMatchObject({ id: first.txn.id, version: 2, date: day(-3) })
    expect(second.txn_line).toEqual([expect.objectContaining(kept)])
    expect(await b.balances()).toEqual({ checking: [0, 0], savings: [-900, 0] })
  })
})

describe('refuses', () => {
  const transfer = (...amounts: number[]) => ({ kind: 'transfer', lines: amounts.map((amount, i) => b.line([b.checking, b.savings][i]!, amount)) })

  it.each<[string, () => Record<string, unknown>, Refusal]>([
    ['a split across two accounts', () => ({ lines: [b.line(b.checking, -700, b.food), b.line(b.savings, -300, b.home)] }), invalid('every part of a split must be on the same account.', 'lines')],
    ['a split with a part that has no category', () => ({ lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300)] }), invalid('each split needs a category.', 'lines', 1, 'category_id')],
    ['a split with a part that has no amount', () => ({ lines: [b.line(b.checking, 0, b.food), b.line(b.checking, -300, b.home)] }), invalid('each split needs an amount.', 'lines', 0, 'amount_cents')],
    ['a transaction without a category', () => ({ lines: [b.line(b.checking, -700)] }), invalid('pick a category for this transaction.', 'lines', 0, 'category_id')],
    ['a transaction without lines', () => ({ lines: [] }), invalid('a transaction needs an amount.', 'lines')],
    ['a transfer within one account', () => ({ kind: 'transfer', lines: [b.line(b.checking, -700), b.line(b.checking, 700)] }), invalid('a transfer must move money between two different accounts.', 'lines')],
    ['a transfer that loses money', () => transfer(-700, 699), invalid('a transfer must take the same amount out of one account as it puts in the other.', 'lines')],
    ['a transfer with one side', () => transfer(-700), invalid('a transfer needs exactly two sides.', 'lines')],
    ['a transfer with a category', () => ({ kind: 'transfer', lines: [b.line(b.checking, -700), b.line(b.savings, 700, b.food)] }), invalid("a transfer can't have a category.", 'lines', 1, 'category_id')],
    ['an opening balance with a category', () => ({ kind: 'opening', lines: [b.line(b.checking, 700, b.food)] }), invalid("an opening balance can't have a category.", 'lines', 0, 'category_id')],
    ['an opening balance in parts', () => ({ kind: 'opening', lines: [b.line(b.checking, 700), b.line(b.savings, 1)] }), invalid("an opening balance can't be split.", 'lines')],
    ['an adjustment in parts', () => ({ kind: 'adjustment', lines: [b.line(b.checking, 700), b.line(b.checking, 1)] }), invalid("an adjustment can't be split.", 'lines')],
    ['an unknown account', () => ({ lines: [b.line(newId(), -700, b.food)] }), refused('not-found', 'that account no longer exists.', 'lines', 0, 'account_id')],
    ['an unknown category', () => ({ lines: [b.line(b.checking, -700, newId())] }), refused('not-found', 'that category no longer exists.', 'lines', 0, 'category_id')],
    ['part of a cent', () => ({ lines: [b.line(b.checking, -0.5, b.food)] }), invalid('amounts must be whole cents, and at most 100 billion.', 'lines', 0, 'amount_cents')],
    ['more than JavaScript can add up', () => ({ lines: [b.line(b.checking, 1e15, b.food)] }), invalid('amounts must be whole cents, and at most 100 billion.', 'lines', 0, 'amount_cents')],
    ['less than JavaScript can add up', () => ({ lines: [b.line(b.checking, -1e15, b.food)] }), invalid('amounts must be whole cents, and at most 100 billion.', 'lines', 0, 'amount_cents')],
    ['one cent too many', () => ({ lines: [b.line(b.checking, 10_000_000_000_001, b.food)] }), invalid('amounts must be whole cents, and at most 100 billion.', 'lines', 0, 'amount_cents')],
    ['a split in too many parts', () => ({ lines: Array.from({ length: 101 }, () => b.line(b.checking, -1, b.food)) }), invalid('a split can have at most 100 parts.', 'lines')],
    ['a payee that goes on and on', () => ({ payee: 'x'.repeat(201) }), invalid("that's too long. use at most 200 characters.", 'payee')],
    ['a memo that goes on and on', () => ({ memo: 'x'.repeat(2001) }), invalid("that's too long. use at most 2000 characters.", 'memo')],
    ['a line with a memo that goes on and on', () => ({ lines: [{ ...b.line(b.checking, -1, b.food), memo: 'x'.repeat(2001) }] }), invalid("that's too long. use at most 2000 characters.", 'lines', 0, 'memo')],
    ['a line without an id', () => ({ lines: [{ ...b.line(b.checking, -1, b.food), id: null }] }), invalid('each line needs an id of its own.', 'lines', 0, 'id')],
    ['one without an id', () => ({ id: null }), invalid('a transaction needs an id.', 'id')],
    ['one that may or may not have cleared', () => ({ cleared: null }), invalid('say whether this transaction has cleared.', 'cleared')],
    ['a mistyped year', () => ({ date: '0026-01-01' }), invalid('pick a date for this transaction.', 'date')],
    ['an unknown kind', () => ({ kind: 'refund' }), invalid('pick what kind of transaction this is.', 'kind')],
    ['a date that never comes', () => ({ date: 'infinity' }), invalid('pick a date for this transaction.', 'date')],
    ['lines that are not lines', () => ({ lines: { oops: true } }), invalid("that transaction's lines couldn't be read.", 'lines')],
    ['a line with a broken id', () => ({ lines: [{ ...b.line(b.checking, 1, b.food), id: 'x' }] }), invalid("that transaction's lines couldn't be read.", 'lines')],
    ['a save without a ledger', () => ({ ledger_id: null }), refused('not-found', 'that budget no longer exists.', 'ledger_id')],
    ['an edit to one that does not exist', () => ({ expected_version: 1 }), refused('not-found', 'that transaction no longer exists.')],
  ])('%s', async (_, args, refusal) => {
    expect(await b.save<Refusal>(args())).toEqual(refusal)
    expect(await read(pg, b.user, 'select id from budget.txn')).toEqual([])
    expect(await b.balances()).toEqual({ checking: [0, 0], savings: [0, 0] })
  })

  it('a line id used twice, or by another transaction', async () => {
    const line = b.line(b.checking, -1, b.food)
    const taken = invalid('each line needs an id of its own.', 'lines', 0, 'id')
    expect(await b.save<Refusal>({ lines: [line, line] })).toEqual({ issues: [...taken.issues, { ...taken.issues[0], path: ['lines', 1, 'id'] }] })
    await b.save({ lines: [line] })
    expect(await b.save<Refusal>({ lines: [line] })).toEqual(taken)
  })

  it('with every issue at once, so a form can show them all', async () => {
    const { issues } = await b.save<Refusal>({ lines: [b.line(b.checking, 0, b.food), b.line(b.savings, -1)] })
    expect(issues.map((i) => i.path)).toEqual([['lines'], ['lines', 0, 'amount_cents'], ['lines', 1, 'category_id']])
  })

  it('nothing that is just within the limits', async () => {
    const lines = Array.from({ length: 100 }, () => ({ ...b.line(b.checking, -100_000_000_000, b.food), memo: 'x'.repeat(2000) }))
    expect((await b.save({ payee: 'x'.repeat(200), memo: 'x'.repeat(2000), lines })).txn_line).toHaveLength(100)
    expect((await b.save({ lines: [b.line(b.checking, -10_000_000_000_000, b.food)], date: '2999-12-31' })).txn_line).toHaveLength(1)
  })

  it('creating one that already exists', async () => {
    const { txn } = await b.save()
    expect(await b.save<Refusal>({ id: txn.id })).toEqual(invalid('this transaction already exists.', 'id'))
  })
})

describe('opening balances', () => {
  const opening = (over = {}) => ({ kind: 'opening', lines: [b.line(b.checking, 500)], ...over })
  const taken = invalid('checking already has an opening balance.', 'lines', 0, 'account_id')

  it('are one per account', async () => {
    const first = await b.save(opening())
    expect(await b.save<Refusal>(opening())).toEqual(taken)
    await b.save(opening({ lines: [b.line(b.savings, 900)] }))
    // Changing it is fine.
    await b.save(opening({ id: first.txn.id, expected_version: 1, lines: [b.line(b.checking, 600)] }))
    expect(await b.balances()).toEqual({ checking: [600, 0], savings: [900, 0] })
  })

  it('make room for another when deleted, and then cannot come back', async () => {
    const { txn } = await b.save(opening())
    await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })
    await b.save(opening({ lines: [b.line(b.checking, 700)] }))
    expect(await call(pg, b.user, 'restore_transaction', { command_id: newId(), id: txn.id, expected_version: 2 })).toEqual(taken)
    expect(await b.balances()).toMatchObject({ checking: [700, 0] })
  })
})

describe('a stale edit', () => {
  it('is refused, and changes nothing', async () => {
    const { txn } = await b.save({ payee: 'first' })
    await b.save({ id: txn.id, expected_version: 1, payee: 'laptop' })
    const stale = refused('stale', 'this transaction was changed somewhere else. check the latest version and try again.', 'expected_version')
    expect(await b.save<Refusal>({ id: txn.id, expected_version: 1, payee: 'phone' })).toEqual(stale)
    expect(await call(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })).toEqual(stale)
    // One made on top of an edit that never arrived is no better.
    expect(await b.save<Refusal>({ id: txn.id, expected_version: 3, payee: 'phone' })).toEqual(stale)
    expect(await read(pg, b.user, 'select payee, version, deleted_at from budget.txn')).toEqual([{ payee: 'laptop', version: 2, deleted_at: null }])
  })

  it('does not include several edits queued offline, each on top of the last', async () => {
    const args = b.txnArgs()
    const queue = [args, { ...args, command_id: newId(), expected_version: 1, payee: 'a' }, { ...args, command_id: newId(), expected_version: 2, payee: 'b' }]
    for (const command of queue) await call(pg, b.user, 'save_transaction', command)
    expect(await read(pg, b.user, 'select payee, version from budget.txn')).toEqual([{ payee: 'b', version: 3 }])
  })
})

it('deleting takes a transaction out of every balance, and restoring puts it back', async () => {
  const { txn, txn_line } = await b.save({ kind: 'transfer', lines: [b.line(b.checking, -500), b.line(b.savings, 500)], cleared: true })
  const deleted = await call<SavedTxn>(pg, b.user, 'delete_transaction', { command_id: newId(), id: txn.id, expected_version: 1 })
  expect(deleted.txn).toMatchObject({ version: 2, deleted_at: expect.any(String) })
  expect(await b.balances()).toEqual({ checking: [0, 0], savings: [0, 0] })
  expect(await read(pg, b.user, 'select * from budget.account_register')).toEqual([])
  expect(await b.save<Refusal>({ id: txn.id, expected_version: 2 })).toEqual(refused('not-found', 'this transaction was deleted. restore it to make changes.'))

  const restored = await call<SavedTxn>(pg, b.user, 'restore_transaction', { command_id: newId(), id: txn.id, expected_version: 2 })
  expect(restored).toEqual({ txn: { ...txn, version: 3, updated_at: expect.any(String) }, txn_line })
  expect(await b.balances()).toEqual({ checking: [-500, -500], savings: [500, 500] })
})

describe('balances', () => {
  it('leave a future-dated transaction out of the current balance until its day', async () => {
    const { txn } = await b.save({ date: day(2) })
    expect(await b.balances()).toMatchObject({ checking: [0, 0] })
    await b.save({ id: txn.id, expected_version: 1, date: day(0) })
    expect(await b.balances()).toMatchObject({ checking: [-1000, 0] })
  })

  it('use the date where the ledger is kept', async () => {
    // 26 hours apart, so it is always a later date in the first one.
    const [ahead, behind] = [await openBudget(pg, 'Pacific/Kiritimati'), await openBudget(pg, 'Etc/GMT+12')]
    const today = async (x: typeof b) => (await read<{ today: string }>(pg, x.user, 'select budget.today($1)::text as today', [x.ledger]))[0]!.today
    const date = await today(ahead)
    expect(date > (await today(behind))).toBe(true)
    for (const x of [ahead, behind]) await x.save({ date })
    expect(await ahead.balances()).toMatchObject({ checking: [-1000, 0] })
    expect(await behind.balances()).toMatchObject({ checking: [0, 0] })
  })

  it('count what has cleared, whatever its date', async () => {
    await b.save({ kind: 'opening', lines: [b.line(b.checking, 10_000)], cleared: true, date: day(-30) })
    await b.save({ cleared: false })
    await b.save({ cleared: true, date: day(2) })
    expect(await b.balances()).toMatchObject({ checking: [9000, 9000] })
  })

  it('come out the same as the register on its last row up to today', async () => {
    const split = await b.save({ date: day(-1), lines: [b.line(b.checking, -700, b.food), b.line(b.checking, -300, b.home)] })
    const transfer = await b.save({ date: day(-2), kind: 'transfer', lines: [b.line(b.checking, -2000), b.line(b.savings, 2000)] })
    const sameDay = await b.save({ date: day(-1) })
    const future = await b.save({ date: day(5) })
    // Entered last, but it opens its day.
    const opening = await b.save({ date: day(-2), kind: 'opening', lines: [b.line(b.checking, 10_000)] })

    const register = (account: string) =>
      read(pg, b.user, 'select position, txn_id, amount_cents, balance_cents from budget.account_register where account_id = $1 order by position', [account])
    expect(await register(b.checking)).toEqual([
      { position: 1, txn_id: opening.txn.id, amount_cents: 10_000, balance_cents: 10_000 },
      { position: 2, txn_id: transfer.txn.id, amount_cents: -2000, balance_cents: 8000 },
      { position: 3, txn_id: split.txn.id, amount_cents: -1000, balance_cents: 7000 },
      { position: 4, txn_id: sameDay.txn.id, amount_cents: -1000, balance_cents: 6000 },
      { position: 5, txn_id: future.txn.id, amount_cents: -1000, balance_cents: 5000 },
    ])
    expect(await register(b.savings)).toEqual([{ position: 1, txn_id: transfer.txn.id, amount_cents: 2000, balance_cents: 2000 }])
    expect(await b.balances()).toEqual({ checking: [6000, 0], savings: [2000, 0] })
  })
})

describe('the database itself', () => {
  // Written as the tables' owner, going around the commands.
  const sql = (kind: string, lines: [account: string, amount: number, category?: string][]) => {
    const id = newId()
    return [
      `insert into budget.txn (id, ledger_id, kind, date) values ('${id}', '${b.ledger}', '${kind}', current_date);`,
      ...lines.map(
        ([account, amount, category]) =>
          `insert into budget.txn_line (id, ledger_id, txn_id, account_id, category_id, amount_cents) values ('${newId()}', '${b.ledger}', '${id}', '${account}', ${category ? `'${category}'` : 'null'}, ${amount});`,
      ),
    ].join('\n')
  }
  const count = async () => (await read(pg, b.user, 'select id from budget.txn')).length
  const fine = (kind = 'standard') => sql(kind, [[b.checking, -5, b.food]])

  it('accepts writes that follow the rules', async () => {
    await asOwner(pg, sql('transfer', [[b.checking, -5], [b.savings, 5]]))
    await asOwner(pg, sql('standard', [[b.checking, -5, b.food], [b.checking, -6, b.home]]))
    await asOwner(pg, sql('opening', [[b.checking, 5]]))
    expect(await count()).toBe(3)
  })

  it.each<[string, () => string | Promise<string>, RegExp]>([
    ['a transfer within one account', () => sql('transfer', [[b.checking, -5], [b.checking, 5]]), /two different accounts/],
    ['a transfer that loses money', () => sql('transfer', [[b.checking, -5], [b.savings, 4]]), /the same amount/],
    ['half a transfer', () => sql('transfer', [[b.checking, -5]]), /exactly two sides/],
    ['a split across two accounts', () => sql('standard', [[b.checking, -5, b.food], [b.savings, -5, b.food]]), /same account/],
    ['a line without a category', () => sql('standard', [[b.checking, -5]]), /pick a category/],
    ['a transaction without lines', () => sql('standard', []), /needs an amount/],
    ['a line of nothing', () => sql('adjustment', [[b.checking, 0]]), /check constraint/],
    ['a line of too much', () => sql('adjustment', [[b.checking, -10_000_000_000_001]]), /check constraint/],
    ['a split in too many parts', () => sql('standard', Array.from({ length: 101 }, () => [b.checking, -1, b.food])), /at most 100 parts/],
    ['a mistyped year', () => fine().replace('current_date', `'0026-01-01'`), /check constraint/],
    ['a payee that goes on and on', () => `${fine()} update budget.txn set payee = repeat('x', 201) where ledger_id = '${b.ledger}'`, /check constraint/],
    ['a memo that goes on and on', () => `${fine()} update budget.txn set memo = repeat('x', 2001) where ledger_id = '${b.ledger}'`, /check constraint/],
    ['a line with a memo that goes on and on', () => `${fine()} update budget.txn_line set memo = repeat('x', 2001) where ledger_id = '${b.ledger}'`, /check constraint/],
    ['two opening balances', () => sql('opening', [[b.checking, 5]]) + sql('opening', [[b.checking, 6]]), /already has an opening balance/],
    ["another ledger's account", async () => sql('standard', [[(await openBudget(pg)).checking, -5, b.food]]), /foreign key constraint/],
    ["another ledger's category", async () => sql('standard', [[b.checking, -5, (await openBudget(pg)).food]]), /foreign key constraint/],
  ])('refuses %s', async (_, write, message) => {
    await expect(asOwner(pg, await write())).rejects.toThrow(message)
    expect(await count()).toBe(0)
  })

  it('refuses a change that breaks a transaction that was fine', async () => {
    const { txn, txn_line } = await b.save({ kind: 'transfer', lines: [b.line(b.checking, -5), b.line(b.savings, 5)] })
    const other = await b.save()
    const line = `where id = '${txn_line[0]!.id}'`
    await expect(asOwner(pg, `delete from budget.txn_line ${line}`)).rejects.toThrow(/exactly two sides/)
    await expect(asOwner(pg, `update budget.txn_line set amount_cents = 7 ${line}`)).rejects.toThrow(/the same amount/)
    await expect(asOwner(pg, `update budget.txn set kind = 'adjustment' where id = '${txn.id}'`)).rejects.toThrow(/can't be split/)
    await expect(asOwner(pg, `update budget.txn_line set txn_id = '${other.txn.id}', category_id = '${b.food}' ${line}`)).rejects.toThrow(/exactly two sides/)
  })

  it('refuses to drop an account or category that is in use', async () => {
    await b.save()
    await expect(asOwner(pg, `delete from budget.account where id = '${b.checking}'`)).rejects.toThrow(/foreign key constraint/)
    await expect(asOwner(pg, `delete from budget.category where id = '${b.food}'`)).rejects.toThrow(/foreign key constraint/)
  })
})
