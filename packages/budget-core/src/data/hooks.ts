import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery, type FetchQueryOptions, type InfiniteData } from '@tanstack/react-query'
import { createContext, use, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { Budget } from './budget.ts'
import { addDays, addMonths, monthOf, todayIn } from '../dates.ts'
import { checkAccount, checkCategory, checkPlan, checkPost, checkRule, checkTransaction } from './checks.ts'
import * as commands from './commands.ts'
import { isSetAside, type Entry } from './device.ts'
import type { Outcome, OutboxState } from './outbox.ts'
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
  type Shown,
  type ShownRegisterRow,
} from './overlay.ts'
import type {
  Account,
  Balance,
  Category,
  Issue,
  Ledger,
  Occurrence,
  OccurrenceSkip,
  PlannedAmount,
  Projection,
  RecurringRule,
  RegisterRow,
  Snapshot,
  Transaction,
} from './rows.ts'
import { LATEST_READ, Trouble, type Server, type TroubleKind } from './server.ts'

/** Set by `BudgetProvider`, once the person's ledger is known. */
export const BudgetContext = createContext<{
  budget: Budget
  ledger: Ledger
  /** Deletes the ledger and everything in it, for good, and opens a new one. See `useDeleteBudget`. */
  deleteBudget: (commandId: string) => Promise<void>
} | null>(null)

function useBudget() {
  const context = use(BudgetContext)
  if (!context) throw new Error('this has to be inside a <BudgetProvider>.')
  return context
}

export const useLedger = (): Ledger => useBudget().ledger

// Reads ----------------------------------------------------------------------------------------------

async function snapshot<T>(read: Promise<T[]>): Promise<Snapshot<T>> {
  // The request has only just been made, so anything saved before now is in the answer.
  const asOf = Date.now()
  return { asOf, rows: await read }
}

export const ledgerQuery = ({ server, isOnline }: Pick<Budget, 'server' | 'isOnline'>) =>
  queryOptions({
    queryKey: ['ledger'],
    queryFn: () => server.ledger(Intl.DateTimeFormat().resolvedOptions().timeZone),
    // It only changes when the person deletes their budget on another device, and then everything
    // here is about one that's gone. So it's asked for each time the app opens, and now and then.
    refetchOnMount: () => (isOnline() ? 'always' : true),
    staleTime: 5 * 60_000,
  })

const backupQuery = (server: Server) =>
  queryOptions({
    queryKey: ['backup'],
    queryFn: async () => {
      const askedAt = Date.now()
      return { askedAt, at: await server.lastBackup() }
    },
    // There's one a night.
    staleTime: 60 * 60_000,
  })

const accountsQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['accounts', ledgerId], queryFn: () => snapshot(server.accounts(ledgerId)) })

const categoriesQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['categories', ledgerId], queryFn: () => snapshot(server.categories(ledgerId)) })

const balancesQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['balances', ledgerId], queryFn: () => snapshot(server.balances(ledgerId)) })

const rulesQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['rules', ledgerId], queryFn: () => snapshot(server.rules(ledgerId)) })

/** As far ahead as the projections look. */
const AHEAD_DAYS = 30

const pendingQuery = (server: Server, { id, time_zone }: Ledger) =>
  queryOptions({ queryKey: ['pending', id], queryFn: () => snapshot(server.pending(id, addDays(todayIn(time_zone), AHEAD_DAYS))) })

const latestQuery = (server: Server, { id, time_zone }: Ledger) =>
  queryOptions({ queryKey: ['latest', id], queryFn: () => snapshot(server.latest(id, addDays(todayIn(time_zone), AHEAD_DAYS))) })

const skipsQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['skips', ledgerId], queryFn: () => snapshot(server.skips(ledgerId)) })

const projectionsQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['projections', ledgerId], queryFn: () => snapshot(server.projections(ledgerId)) })

const planQuery = (server: Server, ledgerId: string, month: string) =>
  queryOptions({ queryKey: ['plan', ledgerId, month], queryFn: () => snapshot(server.plan(ledgerId, month)) })

const actualsQuery = (server: Server, ledgerId: string, month: string) =>
  queryOptions({ queryKey: ['actuals', ledgerId, month], queryFn: () => snapshot(server.actuals(ledgerId, month)) })

const registerQuery = (server: Server, ledgerId: string, accountId: string) =>
  infiniteQueryOptions({
    queryKey: ['register', ledgerId, accountId],
    queryFn: ({ pageParam }) => snapshot(server.register(accountId, pageParam)),
    initialPageParam: null as number | null,
    getNextPageParam: (last: Snapshot<RegisterRow>) => {
      const position = last.rows.at(-1)?.position
      // Position 1 is the account's first transaction.
      return position == null || position === 1 ? undefined : position
    },
  })

/** A read as a screen uses it. `data` is there whenever anything was ever read, however old. */
export interface Read<T> {
  data: T | undefined
  /** The last try failed, or there's no connection. */
  stuck: boolean
  /** When `data` was read. */
  asOf: number | undefined
}

/** Every account, archived ones included, in the order the person gave them. */
export function useAccounts(): Read<Shown<Account>[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(accountsQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const accounts = useMemo(
    () => data && withChanges(data, entries, (rows) => rows.account).sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1)),
    [data, entries],
  )
  return { data: accounts, stuck: isError || isPaused, asOf: data?.asOf }
}

/** Every category, archived ones included, by name. */
export function useCategories(): Read<Shown<Category>[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(categoriesQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const categories = useMemo(
    () => data && withChanges(data, entries, (rows) => rows.category).sort((a, b) => a.name.localeCompare(b.name)),
    [data, entries],
  )
  return { data: categories, stuck: isError || isPaused, asOf: data?.asOf }
}

const namesOf = (rows: { id: string; name: string }[] = []) => new Map(rows.map((row) => [row.id, row.name]))

/** What accounts and categories are called, by id. */
export function useNames(): { accounts: Map<string, string>; categories: Map<string, string> } {
  const { data: accounts } = useAccounts()
  const { data: categories } = useCategories()
  return useMemo(() => ({ accounts: namesOf(accounts), categories: namesOf(categories) }), [accounts, categories])
}

/**
 * Each account's balance, by account id, as the server last worked it out. `outdated` says that this
 * device has changes to the account that aren't in it yet. A new account has no balance at first.
 */
export function useBalances(): Read<Map<string, Balance & { outdated: boolean }>> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(balancesQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const balances = useMemo(() => {
    if (!data) return undefined
    const changed = accountsChangedSince(data.asOf, entries)
    return new Map(data.rows.map((row) => [row.account_id, { ...row, outdated: changed.has(row.account_id) }]))
  }, [data, entries])
  return { data: balances, stuck: isError || isPaused, asOf: data?.asOf }
}

/** Every recurring rule in use, the ended ones included, by name. */
export function useRules(): Read<Shown<RecurringRule>[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(rulesQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const rules = useMemo(
    () =>
      data &&
      withChanges(data, entries, (rows) => rows.recurring_rule)
        .filter((rule) => rule.removed_at === null)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [data, entries],
  )
  return { data: rules, stuck: isError || isPaused, asOf: data?.asOf }
}

/** What rules say should have happened by now or will in the next 30 days, soonest first. */
export function usePending(): Read<Occurrence[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(pendingQuery(budget.server, ledger), budget.queries)
  const { entries } = useEntries()
  const pending = useMemo(
    () =>
      data &&
      pendingWithChanges(data, entries).sort((a, b) =>
        a.occurrence_date === b.occurrence_date ? a.name.localeCompare(b.name) : a.occurrence_date < b.occurrence_date ? -1 : 1,
      ),
    [data, entries],
  )
  return { data: pending, stuck: isError || isPaused, asOf: data?.asOf }
}

/** What was skipped, latest first. */
export function useSkips(): Read<OccurrenceSkip[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(skipsQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const skips = useMemo(
    () => data && skipsWithChanges(data, entries).sort((a, b) => (a.occurrence_date < b.occurrence_date ? 1 : -1)),
    [data, entries],
  )
  return { data: skips, stuck: isError || isPaused, asOf: data?.asOf }
}

/** Where each account's balance is heading, by account id. `outdated` is as in `useBalances`. */
export function useProjections(): Read<Map<string, Projection & { outdated: boolean }>> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(projectionsQuery(budget.server, ledger.id), budget.queries)
  const { entries } = useEntries()
  const { data: rules } = useRules()
  const projections = useMemo(() => {
    if (!data) return undefined
    const changed = projectionsChangedSince(data.asOf, entries, rules ?? [])
    return new Map(data.rows.map((row) => [row.account_id, { ...row, outdated: changed.has(row.account_id) }]))
  }, [data, entries, rules])
  return { data: projections, stuck: isError || isPaused, asOf: data?.asOf }
}

/** What's planned in a month, by category. The month is its first day. */
export function usePlan(month: string): Read<Map<string, Shown<PlannedAmount>>> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(planQuery(budget.server, ledger.id, month), budget.queries)
  const { entries } = useEntries()
  const plan = useMemo(() => data && planWithChanges(data, entries, month), [data, entries, month])
  return { data: plan, stuck: isError || isPaused, asOf: data?.asOf }
}

/** What happened in a month up to today, in cents by category. `outdated` is as in `useBalances`, for all of it. */
export function useActuals(month: string): Read<{ cents: Map<string, number>; outdated: boolean }> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(actualsQuery(budget.server, ledger.id, month), budget.queries)
  const { entries } = useEntries()
  const actuals = useMemo(
    () =>
      data && {
        cents: new Map(data.rows.map((row) => [row.category_id, row.actual_cents])),
        outdated: actualsChangedSince(data.asOf, entries),
      },
    [data, entries],
  )
  return { data: actuals, stuck: isError || isPaused, asOf: data?.asOf }
}

/** The latest transactions of every account, newest first. The ones dated in the next 30 days come before them. */
export function useLatest(): Read<Shown<Transaction>[]> {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused } = useQuery(latestQuery(budget.server, ledger), budget.queries)
  const { entries } = useEntries()
  const through = addDays(todayIn(ledger.time_zone), AHEAD_DAYS)
  const latest = useMemo(() => data && latestWithChanges(data, data.rows.length < LATEST_READ, through, entries), [data, through, entries])
  return { data: latest, stuck: isError || isPaused, asOf: data?.asOf }
}

/** An account's transactions, newest first. `more` loads older ones, and is missing when there are none. */
export function useRegister(accountId: string): Read<ShownRegisterRow[]> & { more?: () => void; loadingMore: boolean } {
  const { budget, ledger } = useBudget()
  const { data, isError, isPaused, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery(
    registerQuery(budget.server, ledger.id, accountId),
    budget.queries,
  )
  const { entries } = useEntries()
  const pages = data?.pages
  const rows = useMemo(
    () => pages && registerWithChanges(pages, !hasNextPage, accountId, entries),
    [pages, hasNextPage, accountId, entries],
  )
  return {
    data: rows,
    stuck: isError || isPaused,
    asOf: pages && Math.min(...pages.map((page) => page.asOf)),
    ...(hasNextPage && { more: () => void fetchNextPage() }),
    loadingMore: isFetchingNextPage,
  }
}

export interface Recent {
  /** The account of the last transaction that was entered. */
  accountId: string | undefined
  /** Who money went to or came from, the latest first, each with what it was for last time. */
  payees: { name: string; isIncoming: boolean; categoryId: string | null }[]
}

/** What to start a new transaction from, going by what's on this device. It's worked out once, when the form opens. */
export function useRecent(): Recent {
  const { queries, outbox } = useBudget().budget
  const [recent] = useState(() => {
    const read = queries
      .getQueriesData<InfiniteData<Snapshot<RegisterRow>>>({ queryKey: ['register'] })
      .flatMap(([, data]) => data?.pages.flatMap((page) => page.rows.map((row) => row.transaction)) ?? [])
    const made = outbox.state.entries.flatMap((entry) => commands.toTransaction(entry.rows) ?? [])
    const latest = [...read, ...made]
      .filter((transaction) => transaction.kind === 'standard' && transaction.deleted_at === null)
      // Ids sort by when they were made.
      .sort((a, b) => (a.id < b.id ? 1 : -1))

    const payees = new Map<string, Recent['payees'][number]>()
    for (const { payee, lines } of latest) {
      const [line] = lines
      if (!payee || !line || payees.has(payee.toLowerCase())) continue
      payees.set(payee.toLowerCase(), { name: payee, isIncoming: line.amount_cents > 0, categoryId: lines.length === 1 ? line.category_id : null })
    }
    return { accountId: latest[0]?.lines[0]?.account_id, payees: [...payees.values()] }
  })
  return recent
}

/**
 * Reads everything once on a new device, so that every screen opens offline before it has been
 * visited. After that, each screen keeps its own copy up to date.
 */
export function useOfflineCopies(): void {
  const {
    budget: { server, queries },
    ledger,
  } = useBudget()
  const { data: accounts } = useQuery(accountsQuery(server, ledger.id), queries)
  useEffect(() => {
    if (!accounts) return
    const isMissing = (key: readonly unknown[]) => queries.getQueryData(key) === undefined
    const copy = <T, K extends readonly unknown[]>(query: FetchQueryOptions<T, Error, T, K>) => {
      if (isMissing(query.queryKey)) void queries.prefetchQuery(query)
    }
    copy(categoriesQuery(server, ledger.id))
    copy(balancesQuery(server, ledger.id))
    copy(rulesQuery(server, ledger.id))
    copy(pendingQuery(server, ledger))
    copy(skipsQuery(server, ledger.id))
    copy(projectionsQuery(server, ledger.id))
    copy(latestQuery(server, ledger))
    const month = monthOf(todayIn(ledger.time_zone))
    for (const each of [month, addMonths(month, -1)]) {
      copy(planQuery(server, ledger.id, each))
      copy(actualsQuery(server, ledger.id, each))
    }
    for (const { id } of accounts.rows) {
      const register = registerQuery(server, ledger.id, id)
      if (isMissing(register.queryKey)) void queries.prefetchInfiniteQuery(register)
    }
  }, [accounts, server, queries, ledger])
}

/**
 * Reads again everything that a screen is showing, for pull to refresh, and sends what's waiting.
 * Resolves when it's done, whether or not it worked: each read says for itself when it's stuck.
 */
export function useReadAgain(): () => Promise<void> {
  const { queries, outbox } = useBudget().budget
  return useCallback(async () => {
    await outbox.flush()
    await queries.invalidateQueries()
  }, [queries, outbox])
}

/** A backup is made every night, so after this long they have stopped. */
const BACKUP_IS_OLD_MS = 3 * 86_400_000

/**
 * When everything was last backed up, as a time, or null if it never was. Undefined until it's known.
 * `isOld` is about when the server was asked, so a device that was offline for a week doesn't say it.
 */
export function useLastBackup(): { at: number | null; isOld: boolean } | undefined {
  const { budget } = useBudget()
  const { data } = useQuery(backupQuery(budget.server), budget.queries)
  if (!data) return undefined
  const at = data.at === null ? null : Date.parse(data.at)
  return { at, isOld: at !== null && data.askedAt - at > BACKUP_IS_OLD_MS }
}

// Changes --------------------------------------------------------------------------------------------

function useEntries(): OutboxState {
  const { outbox } = useBudget().budget
  return useSyncExternalStore(outbox.subscribe, () => outbox.state)
}

export interface Changes {
  waiting: Entry[]
  /** Refused changes, each with the ones held behind it, by record. */
  setAside: { record: string; entries: Entry[] }[]
  /** Why the waiting ones aren't being sent, if they aren't. */
  trouble: TroubleKind | null
  retry: (record: string) => Promise<void>
  discard: (record: string) => Promise<void>
}

/** What this device has that the server doesn't. */
export function useChanges(): Changes {
  const { outbox } = useBudget().budget
  const { entries, trouble } = useEntries()
  return useMemo(() => {
    const setAside = new Map<string, Entry[]>()
    for (const entry of entries.filter(isSetAside)) {
      setAside.set(entry.record, [...(setAside.get(entry.record) ?? []), entry])
    }
    return {
      waiting: entries.filter((entry) => entry.state === 'waiting'),
      setAside: [...setAside].map(([record, entries]) => ({ record, entries })),
      trouble,
      retry: (record) => outbox.retry(record),
      discard: (record) => outbox.discard(record),
    }
  }, [entries, trouble, outbox])
}

/**
 * Deletes the whole budget, on the server and then on this device, and starts an empty one. It goes
 * straight to the server: waiting in the outbox, it could delete what was entered since. Rejects with
 * a `Trouble` if there was no answer. The same `commandId` is then safe to send again.
 */
export const useDeleteBudget = () => useBudget().deleteBudget

/** The two balances an account has. See GLOSSARY.md. */
export type BalanceFigure = 'current_cents' | 'cleared_cents'

/** Every change the app can make. Each resolves with what became of it. See `Outcome`. */
export function useCommands() {
  const { budget, ledger } = useBudget()
  return useMemo(() => {
    /** Refuses what the server would refuse, without sending it. See checks.ts. */
    const send = async (command: commands.Command, issues: Issue[] = []): Promise<Outcome> =>
      issues.length > 0 ? { status: 'refused', issues } : budget.outbox.send(command)
    return {
      saveAccount: (input: commands.AccountInput, before?: Account) =>
        send(commands.saveAccount(ledger.id, input, before), checkAccount(input)),
      /** A new account, and what was in it on a date. An amount below zero is owed. */
      addAccount: async (input: commands.AccountInput, opening: { date: string; amount_cents: number } | null): Promise<Outcome> => {
        const issues = checkAccount(input)
        if (issues.length > 0) return { status: 'refused', issues }
        const account = commands.saveAccount(ledger.id, input)
        // Both are kept right away, so closing the app now can't lose the second. They go in order.
        const outcomes = await Promise.all([
          send(account),
          ...(opening
            ? [
                send(
                  commands.saveTransaction(ledger.id, {
                    kind: 'opening',
                    date: opening.date,
                    // It's what the bank said.
                    cleared: true,
                    lines: [{ account_id: account.rows.account!.id, amount_cents: opening.amount_cents }],
                  }),
                ),
              ]
            : []),
        ])
        return outcomes.find((outcome) => outcome.status === 'refused') ?? outcomes[0]
      },
      /** The order accounts are listed in everywhere. Leave out the archived ones. */
      orderAccounts: async (accounts: Account[]): Promise<Outcome> => {
        const outcomes = await Promise.all(commands.orderAccounts(ledger.id, accounts).map((command) => send(command)))
        return outcomes.find(({ status }) => status === 'refused' || status === 'held') ?? outcomes[0] ?? { status: 'saved', rows: {} }
      },
      /**
       * Archives an account, or brings it back. `ending` is what to stop first, as of today. One that
       * hasn't started by then can't be stopped, so it's removed.
       */
      archiveAccount: async (account: Account, archived = true, ending: RecurringRule[] = []): Promise<Outcome> => {
        const today = todayIn(ledger.time_zone)
        // What can't be undone comes after what can, and the account goes last: if something it was to
        // take along is refused, it stays where the person can see that.
        const steps = [
          ending.filter((rule) => rule.start_date <= today).map((rule) => commands.stopRule(rule, today)),
          ending.filter((rule) => rule.start_date > today).map((rule) => commands.removeRule(rule)),
        ]
        for (const step of steps) {
          const outcomes = await Promise.all(step.map((command) => send(command)))
          const failed = outcomes.find(({ status }) => status === 'refused' || status === 'held')
          if (failed) return failed
        }
        return send(commands.archiveAccount(account, archived))
      },
      /** `others` is every category, so a name that's taken can be refused offline too. */
      saveCategory: (input: commands.CategoryInput, others: Category[], before?: Category) =>
        send(commands.saveCategory(ledger.id, input, before), checkCategory(input, others, before)),
      archiveCategory: (category: Category, archived?: boolean) => send(commands.archiveCategory(category, archived)),
      saveTransaction: (input: commands.TransactionInput, before?: Transaction) =>
        send(commands.saveTransaction(ledger.id, input, before), checkTransaction(input)),
      /**
       * Brings a balance to what it really is, with an adjustment dated today. `from` is the balance the
       * person compared it with, and the server has to say that it's still that: going by an older one,
       * the difference would hold something that is already in it, or on its way there.
       */
      adjustBalance: async (accountId: string, figure: BalanceFigure, from: number, to: number): Promise<Outcome> => {
        const refused = (message: string): Outcome => ({ status: 'refused', issues: [{ code: 'balance', message }] })
        let latest: Snapshot<Balance>
        try {
          if (!budget.isOnline()) throw new Trouble('unreachable', 'offline')
          latest = await budget.queries.fetchQuery({ ...balancesQuery(budget.server, ledger.id), staleTime: 0 })
        } catch {
          return refused("this needs a connection, to check the app's balance first.")
        }
        if (accountsChangedSince(latest.asOf, budget.outbox.state.entries).has(accountId)) {
          return refused("the app's balance doesn't have your latest changes yet. try again once they're sent.")
        }
        if (latest.rows.find((balance) => balance.account_id === accountId)?.[figure] !== from) {
          return refused("the app's balance changed just now. check the difference again.")
        }
        const input: commands.TransactionInput = {
          kind: 'adjustment',
          date: todayIn(ledger.time_zone),
          // It's what the bank said.
          cleared: true,
          lines: [{ account_id: accountId, amount_cents: to - from }],
        }
        return send(commands.saveTransaction(ledger.id, input), checkTransaction(input))
      },
      deleteTransaction: (transaction: Transaction) => send(commands.deleteTransaction(transaction)),
      restoreTransaction: (transaction: Transaction) => send(commands.restoreTransaction(transaction)),
      saveRule: (input: commands.RuleInput, before?: RecurringRule) => send(commands.saveRule(ledger.id, input, before), checkRule(input)),
      stopRule: (rule: RecurringRule, lastDate: string) => send(commands.stopRule(rule, lastDate)),
      removeRule: (rule: RecurringRule) => send(commands.removeRule(rule)),
      postOccurrence: (occurrence: Occurrence, input: commands.PostInput) =>
        send(commands.postOccurrence(ledger.id, occurrence, input), checkPost(occurrence, input)),
      skipOccurrence: (occurrence: OccurrenceSkip) => send(commands.skipOccurrence(occurrence)),
      unskipOccurrence: (occurrence: OccurrenceSkip) => send(commands.unskipOccurrence(occurrence)),
      setPlan: (month: string, amounts: commands.PlanInput[]) => send(commands.setPlan(ledger.id, month, amounts), checkPlan(amounts)),
    }
  }, [budget, ledger])
}
