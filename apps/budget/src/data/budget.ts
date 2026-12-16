import { QueryClient } from '@tanstack/react-query'
import { Device } from './device.ts'
import { Outbox } from './outbox.ts'
import type { Snapshot } from './rows.ts'
import type { Server } from './server.ts'

/** Raise this when the shape of a saved query changes. Older copies are dropped and read again. */
const CACHE_VERSION = 1
const KEEP_SAVED_MS = 30 * 86_400_000

interface SavedQuery {
  version: number
  key: readonly unknown[]
  data: unknown
  updatedAt: number
}

/** One person's budget, open on this device: the saved copy of the server's data, and the outbox. */
export interface Budget {
  server: Server
  /** Holds only this person's data, so the query keys don't need to say whose it is. */
  queries: QueryClient
  outbox: Outbox
  close(): void
}

/** `onCleared` runs when this person signs out on this device, in any tab. The budget is closed by then. */
export async function openBudget({
  userId,
  server,
  onCleared = () => undefined,
}: {
  userId: string
  server: Server
  onCleared?: () => void
}): Promise<Budget> {
  const cleared = () => {
    close()
    onCleared()
  }
  const device = new Device(userId, cleared)
  const queries = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Offline, the saved copy is all there is. It's kept until the person signs out.
        gcTime: Infinity,
        // The Supabase client already sends a failed read again, for up to seven seconds.
        retry: false,
      },
    },
  })
  const outbox = new Outbox({
    device,
    server,
    onSaved: () => void queries.invalidateQueries({ predicate: canChange }),
    onCleared: cleared,
  })

  let closed = false
  let stopWatching = () => undefined as void
  function close(): void {
    if (closed) return
    closed = true
    stopWatching()
    outbox.close()
    device.close()
    queries.clear()
  }

  try {
    for (const { version, key, data, updatedAt } of (await device.use((db) => db.getAll('cache'))) as SavedQuery[]) {
      if (version === CACHE_VERSION) queries.setQueryData(key, data, { updatedAt })
    }
    await outbox.forgetSavedUntil(Math.max(oldestRead(queries), Date.now() - KEEP_SAVED_MS))
    await outbox.start()
    // The app was closed before it could read what a saved change did. However recent the copies are,
    // they're from before it, so each is read again as soon as a screen uses it.
    if (outbox.state.entries.some((entry) => entry.state === 'saved')) await queries.invalidateQueries({ predicate: canChange, refetchType: 'none' })
  } catch (error) {
    close()
    throw error
  }
  if (closed) return { server, queries, outbox, close }

  // Each answer is saved as it arrives: the app can be closed at any moment, and iOS ends it without
  // a word.
  const unsubscribe = queries.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    const { query } = event
    const saved: SavedQuery = {
      version: CACHE_VERSION,
      key: query.queryKey,
      data: query.state.data,
      updatedAt: query.state.dataUpdatedAt,
    }
    // It's only a copy. Without it the next visit reads from the server.
    device.use((db) => db.put('cache', saved, query.queryHash)).catch(() => undefined)
  })
  const wake = () => {
    if (document.visibilityState === 'visible') void outbox.flush()
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', outbox.flush)
    document.addEventListener('visibilitychange', wake)
  }
  stopWatching = () => {
    unsubscribe()
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', outbox.flush)
      document.removeEventListener('visibilitychange', wake)
    }
  }

  // Waiting changes exist only here, so ask the browser not to make room by deleting them.
  void globalThis.navigator?.storage?.persist?.().catch(() => undefined)
  void outbox.flush()
  return { server, queries, outbox, close }
}

/** Whether the changes the outbox sends can make a difference to a query. */
const canChange = ({ queryKey: [what] }: { queryKey: readonly unknown[] }) => what !== 'ledger' && what !== 'backup'

/** When the oldest saved list was read. Changes saved before then are in all of them. */
function oldestRead(queries: QueryClient): number {
  const reads = queries
    .getQueryCache()
    .getAll()
    .flatMap((query): Pick<Snapshot<unknown>, 'asOf'>[] => {
      const data = query.state.data as { asOf?: number; pages?: { asOf: number }[] } | undefined
      if (data?.pages) return data.pages
      return data?.asOf === undefined ? [] : [{ asOf: data.asOf }]
    })
  return Math.min(Infinity, ...reads.map((read) => read.asOf))
}
