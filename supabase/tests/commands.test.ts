import { asAnon, asUser, rpc, startDatabase, type PGlite } from '@kit/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { call, day, everyRow, month, newId, openBudget, read, rows, type Refusal, type Rule, type SavedTxn } from './helpers.ts'

/*
 * What every command, table and view has to get right. The lists come from the database, so a new
 * one fails here until it's covered.
 */

type Budget = Awaited<ReturnType<typeof openBudget>>
type Args = Record<string, unknown>

let pg: PGlite

beforeAll(async () => {
  pg = await startDatabase()
})
afterAll(() => pg.close())

/** The functions in `budget` that signed-in people can call. */
const callable = async () =>
  (
    await pg.query<{ name: string; args: string[] | null; types: string[] | null }>(
      `select proname as name, proargnames as args,
         (select array_agg(format_type(t, null) order by n) from unnest(proargtypes) with ordinality a (t, n)) as types from pg_proc
       where pronamespace = 'budget'::regnamespace and has_function_privilege('authenticated', oid, 'execute') order by proname`,
    )
  ).rows

/** A rule that falls on this weekday: a week ago, today, and every week after. */
const weekly = { frequency: 'weekly', day_of_month: undefined, day_of_week: new Date(day(0)).getUTCDay(), start_date: day(-7) }

/** The tables and views in `budget`. */
const relations = async () =>
  (
    await pg.query<{ name: string; column: string }>(
      `select 'budget.' || c.relname as name, quote_ident(a.attname) as column from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum = 1
       where c.relnamespace = 'budget'::regnamespace and c.relkind in ('r', 'v') order by 1`,
    )
  ).rows

const reused = { issues: [{ code: 'invalid-input', message: 'this command id was already used for something else.', path: ['command_id'] }] }

describe('sending a command again', () => {
  let b: Budget
  let saved: SavedTxn
  let rule: Rule

  beforeAll(async () => {
    b = await openBudget(pg)
    saved = await b.save()
    rule = await b.rule(weekly)
  })

  /** For each command, one that is accepted. They run in this order. */
  const accepted: Record<string, () => Args> = {
    save_account: () => ({ ledger_id: b.ledger, id: newId(), name: 'cash', type: 'cash' }),
    archive_account: () => ({ id: b.savings, expected_version: 1 }),
    save_category: () => ({ ledger_id: b.ledger, id: newId(), name: 'fun', kind: 'expense' }),
    archive_category: () => ({ id: b.home, expected_version: 1 }),
    save_transaction: () => ({ ...b.txnArgs({ id: saved.txn.id, expected_version: 1, payee: 'edited' }), command_id: newId() }),
    delete_transaction: () => ({ id: saved.txn.id, expected_version: 2 }),
    restore_transaction: () => ({ id: saved.txn.id, expected_version: 3 }),
    save_rule: () => ({ ...b.ruleArgs({ ...weekly, id: rule.id, expected_version: 1, name: 'edited' }), command_id: newId() }),
    skip_occurrence: () => ({ rule_id: rule.id, occurrence_date: day(7) }),
    unskip_occurrence: () => ({ rule_id: rule.id, occurrence_date: day(7) }),
    post_occurrence: () => ({ rule_id: rule.id, occurrence_date: day(0), txn_id: newId() }),
    stop_rule: () => ({ id: rule.id, expected_version: 2 }),
    set_plan: () => ({ ledger_id: b.ledger, month: month(0), amounts: [{ category_id: b.food, planned_cents: 40_000 }] }),
    copy_plan: () => ({ ledger_id: b.ledger, from_month: month(0), to_month: month(1) }),
    remove_rule: () => ({ id: rule.id, expected_version: 3 }),
    delete_budget_data: () => ({}),
  }

  it('is covered for every command', async () => {
    const commands = (await callable()).filter((f) => f.args?.[0] === 'command_id').map((f) => f.name)
    expect(Object.keys(accepted).sort()).toEqual(commands)
  })

  it.each(Object.keys(accepted))('%s returns the first result and changes nothing', async (fn) => {
    const args = { command_id: newId(), ...accepted[fn]!() }
    const before = await everyRow(pg)
    const first = await call<object>(pg, b.user, fn, args)
    expect(first).not.toHaveProperty('issues')
    const after = await everyRow(pg)
    expect(after).not.toEqual(before)

    expect(await call(pg, b.user, fn, args)).toEqual(first)
    expect(await everyRow(pg)).toEqual(after)

    // With any argument changed it isn't the same command, and the first result would be a lie.
    const { args: names, types } = (await callable()).find((f) => f.name === fn)!
    for (const [i, name] of names!.entries()) {
      if (name === 'command_id') continue
      const value = (args as Args)[name]
      const other = { uuid: newId(), text: 'other', integer: 99, bigint: 99, boolean: value === false, date: '2001-02-03', jsonb: [] }[types![i]!]
      expect(other, `${name} ${types![i]}`).toBeDefined()
      expect(await call(pg, b.user, fn, { ...args, [name]: other }), name).toEqual(reused)
    }
    expect(await everyRow(pg)).toEqual(after)
  })

  it('an edit whose reply was lost is not refused as stale, even after later edits', async () => {
    const b = await openBudget(pg)
    const { txn } = await b.save()
    const edit = b.txnArgs({ id: txn.id, expected_version: 1, payee: 'mine' })
    const first = await call<SavedTxn>(pg, b.user, 'save_transaction', edit)
    expect(first.txn).toMatchObject({ version: 2, payee: 'mine' })
    await b.save({ id: txn.id, expected_version: 2, payee: 'later' })

    expect(await call(pg, b.user, 'save_transaction', edit)).toEqual(first)
    expect(await read(pg, b.user, 'select payee, version from budget.txn')).toEqual([{ payee: 'later', version: 3 }])
  })

  it('a refused command stays refused, and a new one can succeed', async () => {
    const b = await openBudget(pg)
    const account = newId()
    const args = b.txnArgs({ lines: [b.line(account, -5, b.food)] })
    const first = await call(pg, b.user, 'save_transaction', args)
    expect(first.issues[0]!.code).toBe('not-found')
    await call(pg, b.user, 'save_account', { command_id: newId(), ledger_id: b.ledger, id: account, name: 'late', type: 'cash' })
    expect(await call(pg, b.user, 'save_transaction', args)).toEqual(first)
    expect(await call(pg, b.user, 'save_transaction', { ...args, command_id: newId() })).toHaveProperty('txn')
  })

  it('with an id from a different command is refused', async () => {
    const b = await openBudget(pg)
    const args = b.txnArgs()
    await call(pg, b.user, 'save_transaction', args)
    expect(await call(pg, b.user, 'delete_transaction', { command_id: args.command_id, id: args.id, expected_version: 1 })).toEqual(reused)
    expect(await read(pg, b.user, 'select deleted_at from budget.txn')).toEqual([{ deleted_at: null }])
  })
})

describe('someone else', () => {
  let mine: Budget
  let hers: Budget
  let txn: SavedTxn
  let deleted: SavedTxn
  let rule: Rule

  beforeAll(async () => {
    ;[mine, hers] = [await openBudget(pg), await openBudget(pg)]
    await hers.oneOfEach()
    await mine.oneOfEach()
    rule = await mine.rule(weekly)
    await mine.skip(rule.id, day(7))
    txn = await mine.save()
    deleted = await mine.save()
    await call(pg, mine.user, 'delete_transaction', { command_id: newId(), id: deleted.txn.id, expected_version: 1 })
    await pg.query('insert into public.profile (user_id) values ($1), ($2)', [mine.user, hers.user])
  })

  it('sees nothing of mine in any table or view', async () => {
    const rows = (user: string, name: string) => read<{ row: string }>(pg, user, `select to_jsonb(t)::text as row from ${name} t`).then((r) => r.map((x) => x.row))
    for (const { name } of [...(await relations()), { name: 'public.profile' }]) {
      if (name === 'budget.command_log') {
        for (const user of [mine.user, hers.user]) await expect(rows(user, name)).rejects.toThrow(/permission denied/)
      } else if (name !== 'budget.export_log') {
        // Only when backups ran, which isn't anyone's.
        const [own, other] = [await rows(mine.user, name), await rows(hers.user, name)]
        expect(own.length, `${name} has something to see`).toBeGreaterThan(0)
        expect(own.filter((row) => other.includes(row)), name).toEqual([])
        expect(other.filter((row) => row.includes(mine.ledger) || row.includes(mine.user)), name).toEqual([])
      }
    }
  })

  /** The functions that return rows, each called so that it has something of mine to return. */
  const reads: Record<string, string> = {
    pending_occurrences: `pending_occurrences('-infinity', '${day(30)}')`,
    coming_up: `coming_up('-infinity', '${day(30)}')`,
    coming_up_by_account: `coming_up_by_account('-infinity', '${day(30)}')`,
    account_forecast: 'account_forecast()',
    account_projection: 'account_projection()',
    plan_vs_actual: `plan_vs_actual('${month(0)}')`,
  }

  it.each(Object.keys(reads))('gets nothing of mine from %s', async (fn) => {
    const [own, other] = [await rows(pg, mine.user, reads[fn]!), await rows(pg, hers.user, reads[fn]!)]
    expect(own.length).toBeGreaterThan(0)
    expect(other.length).toBeGreaterThan(0)
    expect(own.every((row) => JSON.stringify(row).includes(mine.ledger))).toBe(true)
    expect(other.every((row) => JSON.stringify(row).includes(hers.ledger))).toBe(true)
  })

  it('gets no dashboard for my ledger', async () => {
    const ask = async (user: string) => (await read<{ d: unknown }>(pg, user, 'select budget.dashboard($1) as d', [mine.ledger]))[0]!.d
    expect(await ask(mine.user)).toMatchObject({ ledger_id: mine.ledger })
    expect(await ask(hers.user)).toBeNull()
  })

  it('changes nothing of mine with any command', async () => {
    const herLine = (over: Args) => ({ ...hers.line(hers.checking, -5, hers.food), ...over })
    /** For each command, every way to point it at my records. */
    const attempts: Record<string, Args[]> = {
      save_account: [
        { ledger_id: mine.ledger, id: newId(), name: 'x', type: 'cash' },
        { ledger_id: mine.ledger, id: mine.checking, name: 'x', type: 'cash', expected_version: 1 },
        { ledger_id: hers.ledger, id: mine.checking, name: 'x', type: 'cash', expected_version: 1 },
        { ledger_id: hers.ledger, id: mine.checking, name: 'x', type: 'cash' },
      ],
      archive_account: [{ id: mine.checking, expected_version: 1 }],
      save_category: [
        { ledger_id: mine.ledger, id: newId(), name: 'x', kind: 'income' },
        { ledger_id: mine.ledger, id: mine.food, name: 'x', kind: 'income', expected_version: 1 },
        { ledger_id: hers.ledger, id: mine.food, name: 'x', kind: 'income', expected_version: 1 },
        { ledger_id: hers.ledger, id: mine.food, name: 'x', kind: 'income' },
      ],
      archive_category: [{ id: mine.food, expected_version: 1 }],
      save_transaction: [
        mine.txnArgs(),
        mine.txnArgs({ id: txn.txn.id, expected_version: 1 }),
        hers.txnArgs({ id: txn.txn.id, expected_version: 1 }),
        hers.txnArgs({ id: txn.txn.id }),
        hers.txnArgs({ lines: [herLine({ account_id: mine.checking })] }),
        hers.txnArgs({ lines: [herLine({ category_id: mine.food })] }),
        hers.txnArgs({ lines: [herLine({ id: txn.txn_line[0]!.id })] }),
        hers.txnArgs({ kind: 'transfer', lines: [hers.line(hers.checking, -5), hers.line(mine.checking, 5)] }),
        hers.txnArgs({ kind: 'opening', lines: [hers.line(mine.checking, 5)] }),
      ],
      delete_transaction: [{ id: txn.txn.id, expected_version: 1 }],
      restore_transaction: [{ id: deleted.txn.id, expected_version: 2 }],
      save_rule: [
        mine.ruleArgs(),
        mine.ruleArgs({ id: rule.id, expected_version: 1 }),
        hers.ruleArgs({ id: rule.id, expected_version: 1 }),
        hers.ruleArgs({ id: rule.id }),
        hers.ruleArgs({ account_id: mine.checking }),
        hers.ruleArgs({ category_id: mine.food }),
        hers.ruleArgs({ kind: 'transfer', category_id: null, amount_cents: 5, to_account_id: mine.savings }),
      ],
      stop_rule: [{ id: rule.id, expected_version: 1 }],
      remove_rule: [{ id: rule.id, expected_version: 1 }],
      post_occurrence: [{ rule_id: rule.id, occurrence_date: day(0), txn_id: newId() }],
      skip_occurrence: [{ rule_id: rule.id, occurrence_date: day(0) }],
      unskip_occurrence: [{ rule_id: rule.id, occurrence_date: day(7) }],
      set_plan: [
        { ledger_id: mine.ledger, month: month(0), amounts: [{ category_id: mine.food, planned_cents: 1, expected_version: 1 }] },
        { ledger_id: mine.ledger, month: month(1), amounts: [{ category_id: mine.food, planned_cents: 1 }] },
        { ledger_id: hers.ledger, month: month(0), amounts: [{ category_id: mine.food, planned_cents: 1, expected_version: 1 }] },
        { ledger_id: hers.ledger, month: month(1), amounts: [{ category_id: mine.food, planned_cents: 1 }] },
      ],
      copy_plan: [
        { ledger_id: mine.ledger, from_month: month(0), to_month: month(1) },
        { ledger_id: hers.ledger, from_month: month(2), to_month: month(1) },
      ],
    }
    // These only ever act on the caller, or answer about the caller.
    const others = ['delete_budget_data', 'ensure_ledger', 'my_ledger_ids', 'today', ...Object.keys(reads), 'rule_dates', 'forecast_window', 'dashboard']
    expect([...Object.keys(attempts), ...others].sort()).toEqual((await callable()).map((f) => f.name))

    const records = async () => ({ ...(await everyRow(pg)), 'budget.command_log': null })
    const before = await records()
    for (const [fn, calls] of Object.entries(attempts)) {
      for (const args of calls) {
        const answer = await call<Refusal>(pg, hers.user, fn, { ...args, command_id: newId() })
        expect(answer, `${fn} ${JSON.stringify(args)}`).toHaveProperty('issues')
        // Nothing in the answer says what my records are called.
        expect(JSON.stringify(answer)).not.toMatch(/checking|food/)
      }
    }
    expect(await records()).toEqual(before)
    expect(await read(pg, hers.user, 'select budget.today($1) as today', [mine.ledger])).toEqual([{ today: null }])
    expect(await read(pg, hers.user, 'select budget.my_ledger_ids() as id')).toEqual([{ id: hers.ledger }])
  })

  it('is told the same about my records as about ones that do not exist', async () => {
    const answers = async (fn: string, id: string, args: Args, key = 'id') => {
      const ask = (id: string) => call<Refusal>(pg, hers.user, fn, { ...args, [key]: id, command_id: newId() })
      const [about, missing] = [await ask(id), await ask(newId())]
      expect(about, fn).toHaveProperty('issues')
      expect(about, fn).toEqual(missing)
    }
    await answers('save_account', mine.checking, { ledger_id: hers.ledger, name: 'x', type: 'cash', expected_version: 1 })
    await answers('archive_account', mine.checking, { expected_version: 1 })
    await answers('save_category', mine.food, { ledger_id: hers.ledger, name: 'x', kind: 'income', expected_version: 1 })
    await answers('archive_category', mine.food, { expected_version: 1 })
    await answers('save_transaction', txn.txn.id, hers.txnArgs({ expected_version: 1 }))
    await answers('delete_transaction', txn.txn.id, { expected_version: 1 })
    await answers('restore_transaction', deleted.txn.id, { expected_version: 2 })
    await answers('save_rule', rule.id, hers.ruleArgs({ expected_version: 1 }))
    await answers('stop_rule', rule.id, { expected_version: 1 })
    await answers('remove_rule', rule.id, { expected_version: 1 })
    await answers('post_occurrence', rule.id, { occurrence_date: day(0), txn_id: newId() }, 'rule_id')
    await answers('skip_occurrence', rule.id, { occurrence_date: day(0) }, 'rule_id')
    await answers('unskip_occurrence', rule.id, { occurrence_date: day(7) }, 'rule_id')
    // A planned amount of mine, and one that isn't there: an edit to either is refused the same way.
    const edit = (category_id: string) => call<Refusal>(pg, hers.user, 'set_plan', { command_id: newId(), ledger_id: hers.ledger, month: month(0), amounts: [{ category_id, planned_cents: 1, expected_version: 1 }] })
    expect(await edit(mine.food)).toEqual(await edit(newId()))
  })

  it('gets her own answer for a command id I used', async () => {
    const command_id = newId()
    const args = mine.txnArgs({ command_id })
    const my = await call<SavedTxn>(pg, mine.user, 'save_transaction', args)
    const her = await hers.save({ command_id })
    expect(her.txn).toMatchObject({ ledger_id: hers.ledger })
    expect(my.txn).toMatchObject({ ledger_id: mine.ledger })
    expect(await call(pg, mine.user, 'save_transaction', args)).toEqual(my)
  })
})

it('nobody writes to a table or view directly, not even their own rows', async () => {
  const b = await openBudget(pg)
  await b.save()
  for (const { name, column } of await relations()) {
    for (const sql of [`insert into ${name} (${column}) values (null)`, `update ${name} set ${column} = null`, `delete from ${name}`, `truncate ${name}`]) {
      await expect(asUser(pg, b.user, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied|is not a table|cannot (insert into|update|delete from) view/)
    }
  }
})

it('anon reaches nothing', async () => {
  for (const { name } of [...(await relations()), { name: 'public.profile' }]) {
    await expect(asAnon(pg, (tx) => tx.query(`select * from ${name}`)), name).rejects.toThrow(/permission denied/)
  }
  const { rows } = await pg.query<{ sql: string }>(
    `select format('select budget.%I(%s)', proname, (select string_agg('null::' || format_type(t, null), ', ' order by n) from unnest(proargtypes) with ordinality a (t, n))) as sql
     from pg_proc where pronamespace = 'budget'::regnamespace and prorettype <> 'trigger'::regtype`,
  )
  expect(rows.length).toBeGreaterThan(10)
  for (const { sql } of rows) await expect(asAnon(pg, (tx) => tx.query(sql)), sql).rejects.toThrow(/permission denied/)
  await expect(asAnon(pg, (tx) => rpc(tx, 'public.delete_account'))).rejects.toThrow(/permission denied/)
})
