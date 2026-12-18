import { QueryClient } from '@tanstack/react-query'
import type { Platform, SavedQuery } from './device.ts'
import { Outbox } from './outbox.ts'
import type { Snapshot } from './rows.ts'
import type { Server } from './server.ts'

/** Raise this when the shape of a saved query changes. Older copies are dropped and read again. */
const CACHE_VERSION = 1
const KEEP_SAVED_MS = 30 * 86_400_000

/** One person's budget, open on this device: the saved copy of the server's data, and the outbox. */
export interface Budget {
  server: Server
  /** Holds only this person's data, so the query keys don't need to say whose it is. */
  queries: QueryClient
  outbox: Outbox
  /** False only when the device is sure that it has no connection. */
  isOnline(): boolean
  close(): void
}

/**
 * `platform` is what the device supplies: see device.ts. `onCleared` runs when this person signs out on
 * this device, in any tab. The budget is closed by then.
 */
export async function openBudget({
  userId,
  server,
  platform: { storage, connectivity, lifecycle, pausesReads = false },
  onCleared = () => undefined,
}: {
  userId: string
  server: Server
  platform: Platform
  onCleared?: () => void
}): Promise<Budget> {
  const cleared = () => {
    close()
    onCleared()
  }
  const device = storage.open(userId)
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
    connectivity,
    onSaved: () => void queries.invalidateQueries({ predicate: canChange }),
    onCleared: cleared,
  })

  // Without this, a read that waited for a connection would never be told that there is one.
  if (pausesReads) queries.mount()

  let closed = false
  let stopWatching = () => undefined as void
  function close(): void {
    if (closed) return
    closed = true
    stopWatching()
    if (pausesReads) queries.unmount()
    outbox.close()
    device.close()
    queries.clear()
  }

  try {
    for (const { version, key, data, updatedAt } of await device.saved()) {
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
  const budget: Budget = { server, queries, outbox, isOnline: connectivity.isOnline, close }
  if (closed) return budget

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
    device.save(query.queryHash, saved).catch(() => undefined)
  })
  const stopOnline = connectivity.onOnline(() => void outbox.flush())
  const stopForeground = lifecycle.onForeground(() => void outbox.flush())
  stopWatching = () => {
    unsubscribe()
    stopOnline()
    stopForeground()
  }

  // Waiting changes exist only here.
  storage.persist?.()
  void outbox.flush()
  return budget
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
