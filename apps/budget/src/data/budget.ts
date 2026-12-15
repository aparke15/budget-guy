import { QueryClient } from '@tanstack/react-query'
import { Device } from './device.ts'
import { Outbox } from './outbox.ts'
import type { Snapshot } from './rows.ts'
import { Trouble, type Server } from './server.ts'

/** Raise this when the shape of a saved query changes. Older copies are dropped and read again. */
const CACHE_VERSION = 1
const SAVE_EVERY_MS = 1_000
const KEEP_SAVED_MS = 30 * 86_400_000

interface SavedQueries {
  version: number
  queries: { key: readonly unknown[]; data: unknown; updatedAt: number }[]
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
        retry: (failures, error) => failures < 2 && error instanceof Trouble && error.kind === 'unreachable',
      },
    },
  })
  const outbox = new Outbox({
    device,
    server,
    onSaved: () => void queries.invalidateQueries({ predicate: (query) => query.queryKey[0] !== 'ledger' }),
    onCleared: cleared,
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    timer = undefined
    const saved: SavedQueries = {
      version: CACHE_VERSION,
      // By what they hold, not by their status: a read that failed still has the last good answer.
      queries: queries
        .getQueryCache()
        .getAll()
        .filter((query) => query.state.data !== undefined)
        .map((query) => ({ key: query.queryKey, data: query.state.data, updatedAt: query.state.dataUpdatedAt })),
    }
    // It's only a copy. Without it the next visit reads from the server.
    device.use((db) => db.put('cache', saved, 'queries')).catch(() => undefined)
  }

  let closed = false
  let stopWatching = () => undefined as void
  function close(): void {
    if (closed) return
    closed = true
    clearTimeout(timer)
    stopWatching()
    outbox.close()
    device.close()
    queries.clear()
  }

  try {
    const saved = (await device.use((db) => db.get('cache', 'queries'))) as SavedQueries | undefined
    if (saved?.version === CACHE_VERSION) {
      for (const { key, data, updatedAt } of saved.queries) queries.setQueryData(key, data, { updatedAt })
    }
    await outbox.forgetSavedUntil(Math.max(oldestRead(queries), Date.now() - KEEP_SAVED_MS))
    await outbox.start()
  } catch (error) {
    close()
    throw error
  }
  if (closed) return { server, queries, outbox, close }

  const unsubscribe = queries.getQueryCache().subscribe((event) => {
    if (event.type === 'updated' && event.action.type === 'success') timer ??= setTimeout(save, SAVE_EVERY_MS)
  })
  const wake = () => {
    if (document.visibilityState === 'visible') void outbox.flush()
    else if (timer) {
      // iOS may end the app without another word.
      clearTimeout(timer)
      save()
    }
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
