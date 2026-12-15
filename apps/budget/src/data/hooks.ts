import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { createContext, use, useMemo, useSyncExternalStore } from 'react'
import type { Budget } from './budget.ts'
import * as commands from './commands.ts'
import { isSetAside, type Entry } from './device.ts'
import type { Outcome, OutboxState } from './outbox.ts'
import { accountsChangedSince, registerWithChanges, withChanges, type Shown, type ShownRegisterRow } from './overlay.ts'
import type { Account, Balance, Category, Ledger, RegisterRow, Snapshot, Transaction } from './rows.ts'
import type { Server, TroubleKind } from './server.ts'

/** Set by `BudgetProvider`, once the person's ledger is known. */
export const BudgetContext = createContext<{ budget: Budget; ledger: Ledger } | null>(null)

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

export const ledgerQuery = (server: Server) =>
  queryOptions({
    queryKey: ['ledger'],
    queryFn: () => server.ledger(Intl.DateTimeFormat().resolvedOptions().timeZone),
    // Nothing can change it yet.
    staleTime: Infinity,
  })

const accountsQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['accounts', ledgerId], queryFn: () => snapshot(server.accounts(ledgerId)) })

const categoriesQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['categories', ledgerId], queryFn: () => snapshot(server.categories(ledgerId)) })

const balancesQuery = (server: Server, ledgerId: string) =>
  queryOptions({ queryKey: ['balances', ledgerId], queryFn: () => snapshot(server.balances(ledgerId)) })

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

/** Every change the app can make. Each resolves with what became of it. See `Outcome`. */
export function useCommands() {
  const { budget, ledger } = useBudget()
  return useMemo(() => {
    const send = (command: commands.Command): Promise<Outcome> => budget.outbox.send(command)
    return {
      saveAccount: (input: commands.AccountInput, before?: Account) => send(commands.saveAccount(ledger.id, input, before)),
      archiveAccount: (account: Account, archived?: boolean) => send(commands.archiveAccount(account, archived)),
      saveCategory: (input: commands.CategoryInput, before?: Category) => send(commands.saveCategory(ledger.id, input, before)),
      archiveCategory: (category: Category, archived?: boolean) => send(commands.archiveCategory(category, archived)),
      saveTransaction: (input: commands.TransactionInput, before?: Transaction) =>
        send(commands.saveTransaction(ledger.id, input, before)),
      deleteTransaction: (transaction: Transaction) => send(commands.deleteTransaction(transaction)),
      restoreTransaction: (transaction: Transaction) => send(commands.restoreTransaction(transaction)),
    }
  }, [budget, ledger.id])
}
