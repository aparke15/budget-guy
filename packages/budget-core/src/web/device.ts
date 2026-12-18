import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Device, Entry, Heard, NewEntry, SavedQuery, Storage } from '../data/device.ts'

/*
 * What the app keeps in a browser, in one IndexedDB database per person: the changes that are
 * waiting to be sent, and a copy of what the server said last. A database each means that nobody can
 * be shown someone else's, and that signing out has one thing to delete.
 *
 * A browser can have the app open in several tabs. They tell each other what they wrote over a
 * BroadcastChannel, and take turns sending with a Web Lock.
 */

interface Schema extends DBSchema {
  entries: { key: number; value: Entry }
  /** What each query last read, by the query's hash. */
  cache: { key: string; value: SavedQuery }
}

type Database = IDBPDatabase<Schema>

const PREFIX = 'budget:'
const databaseName = (userId: string) => `${PREFIX}${userId}`

/** What tabs tell each other. */
type Message = 'changed' | 'cleared'

// Used only where Web Locks are missing, which also means old enough to have one window.
const inOrder = (() => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work)
    last = mine.catch(() => undefined)
    return mine
  }
})()

export class WebDevice implements Device {
  readonly userId: string
  #db: Promise<Database> | undefined
  #closed = false
  #channel: BroadcastChannel | undefined
  readonly #heard = new Set<Heard>()

  constructor(userId: string) {
    this.userId = userId
  }

  #open(): Promise<Database> {
    if (this.#closed) return Promise.reject(new Error('this device data is closed.'))
    this.#db ??= openDB<Schema>(databaseName(this.userId), 1, {
      upgrade(db) {
        db.createObjectStore('entries', { keyPath: 'seq', autoIncrement: true })
        db.createObjectStore('cache')
      },
      // This person's data is being deleted, here or in another tab.
      blocking: () => {
        const heard = [...this.#heard]
        this.close()
        for (const each of heard) each.cleared()
      },
      terminated: () => {
        this.#db = undefined
      },
    }).catch((error: unknown) => {
      this.#db = undefined
      throw error
    })
    return this.#db
  }

  /**
   * Runs one database transaction. iOS drops the connection of an app that was in the background,
   * and the first use afterwards fails. Nothing was written then, so it opens a new one and retries.
   */
  async use<T>(work: (db: Database) => Promise<T>): Promise<T> {
    const db = await this.#open()
    try {
      return await work(db)
    } catch (error) {
      const lost = error instanceof DOMException && (error.name === 'InvalidStateError' || error.name === 'UnknownError')
      if (!lost || this.#closed) throw error
      this.#db = undefined
      db.close()
      return work(await this.#open())
    }
  }

  entries(): Promise<Entry[]> {
    return this.use((db) => db.getAll('entries'))
  }

  /** Changes the entries based on what they are now. No other tab can write in between. */
  rewrite(change: (entries: Entry[]) => { put?: Entry[]; add?: NewEntry[]; remove?: Entry[] }): Promise<void> {
    return this.use(async (db) => {
      const tx = db.transaction('entries', 'readwrite')
      const { put = [], add = [], remove = [] } = change(await tx.store.getAll())
      await Promise.all([
        ...remove.map((entry) => tx.store.delete(entry.seq)),
        ...put.map((entry) => tx.store.put(entry)),
        // The database fills in `seq`.
        ...add.map((entry) => tx.store.add(entry as Entry)),
        tx.done,
      ])
    })
  }

  saved(): Promise<SavedQuery[]> {
    return this.use((db) => db.getAll('cache'))
  }

  async save(hash: string, query: SavedQuery): Promise<void> {
    await this.use((db) => db.put('cache', query, hash))
  }

  alone<T>(work: () => Promise<T>): Promise<T> {
    return globalThis.navigator?.locks ? (navigator.locks.request(`${databaseName(this.userId)}:outbox`, work) as Promise<T>) : inOrder(work)
  }

  /** One for both ways, because a channel doesn't hear what it says itself. */
  #tabs(): BroadcastChannel {
    if (!this.#channel) {
      this.#channel = new BroadcastChannel(databaseName(this.userId))
      this.#channel.onmessage = ({ data }: MessageEvent<Message>) => {
        for (const each of [...this.#heard]) each[data]()
      }
    }
    return this.#channel
  }

  tellChanged(): void {
    if (!this.#closed) this.#tabs().postMessage('changed' satisfies Message)
  }

  listen(heard: Heard): () => void {
    if (this.#closed) return () => undefined
    this.#heard.add(heard)
    this.#tabs()
    return () => this.#heard.delete(heard)
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#heard.clear()
    this.#channel?.close()
    void this.#db?.then(
      (db) => db.close(),
      () => undefined,
    )
  }
}

/** Deletes everything this browser has of someone, and tells every open tab. */
async function clear(userId: string): Promise<void> {
  // Open tabs stop first, so none of them writes anything back.
  const channel = new BroadcastChannel(databaseName(userId))
  channel.postMessage('cleared' satisfies Message)
  channel.close()

  // Emptied before it's deleted: a tab that is frozen in the background can hold up the delete.
  const device = new WebDevice(userId)
  await device.use(async (db) => {
    const tx = db.transaction(['entries', 'cache'], 'readwrite')
    await Promise.all([tx.objectStore('entries').clear(), tx.objectStore('cache').clear(), tx.done])
  })
  device.close()
  await Promise.race([deleteDB(databaseName(userId)), new Promise((resolve) => setTimeout(resolve, 1000))])
}

export const webStorage: Storage = {
  open: (userId) => new WebDevice(userId),
  everyone: async () =>
    (await indexedDB.databases()).flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : [])),
  clear,
  // Waiting changes exist only here, so ask the browser not to make room by deleting them.
  persist: () => void globalThis.navigator?.storage?.persist?.().catch(() => undefined),
}
