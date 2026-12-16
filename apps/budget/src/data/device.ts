import { deleteDB, openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Issue, Rows } from './rows.ts'

/*
 * What the app keeps on this device, in one IndexedDB database per person: the changes that are
 * waiting to be sent, and a copy of what the server said last. A database each means that nobody can
 * be shown someone else's, and that signing out has one thing to delete.
 */

/** A change on its way to the server. The shape has to stay readable by later versions of the app. */
export interface Entry {
  /** The order changes were made in, which is the order they are sent in. */
  seq: number
  /** The command's id. It's the same each time the command is sent, so it only ever runs once. */
  id: string
  name: string
  args: Record<string, unknown>
  /** The id of the record it changes. */
  record: string
  /** The record as the person sees it: their change, then what the server answered. */
  rows: Rows
  madeAt: number
  /**
   * - waiting: not answered yet
   * - saved: kept until what was read from the server is newer than it
   * - refused: the server said no, for the reasons in `issues`
   * - held: not sent, because an earlier change to the same record was refused
   */
  state: 'waiting' | 'saved' | 'refused' | 'held'
  savedAt?: number
  issues?: Issue[]
}

export type NewEntry = Omit<Entry, 'seq'>

interface Schema extends DBSchema {
  entries: { key: number; value: Entry }
  /** What each query last read, by the query's hash. */
  cache: { key: string; value: unknown }
}

type Database = IDBPDatabase<Schema>

const PREFIX = 'budget:'
const databaseName = (userId: string) => `${PREFIX}${userId}`
export const channelName = databaseName

/** What tabs tell each other. */
export type Message = 'changed' | 'cleared'

export class Device {
  readonly userId: string
  #db: Promise<Database> | undefined
  #closed = false
  readonly #onGone: () => void

  /** `onGone` runs when this person's data is being deleted, here or in another tab. */
  constructor(userId: string, onGone: () => void = () => undefined) {
    this.userId = userId
    this.#onGone = onGone
  }

  #open(): Promise<Database> {
    if (this.#closed) return Promise.reject(new Error('this device data is closed.'))
    this.#db ??= openDB<Schema>(databaseName(this.userId), 1, {
      upgrade(db) {
        db.createObjectStore('entries', { keyPath: 'seq', autoIncrement: true })
        db.createObjectStore('cache')
      },
      blocking: () => {
        this.close()
        this.#onGone()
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

  close(): void {
    if (this.#closed) return
    this.#closed = true
    void this.#db?.then(
      (db) => db.close(),
      () => undefined,
    )
  }
}

/** Whether a change still exists only on this device. */
export const isUnsaved = (entry: Entry): boolean => entry.state !== 'saved'

/** Whether a change needs the person to decide what happens to it. */
export const isSetAside = (entry: Entry): boolean => entry.state === 'refused' || entry.state === 'held'

/** Everyone with something on this device. That's one person, unless an earlier sign-out went wrong. */
const everyoneHere = async (): Promise<string[]> =>
  (await indexedDB.databases()).flatMap(({ name }) => (name?.startsWith(PREFIX) ? [name.slice(PREFIX.length)] : []))

/**
 * What signing out needs to know and do. It works whether or not the budget is open, and covers
 * everyone with something here, so that nothing can be left behind for want of knowing whose it is.
 */
export const deviceData = {
  async unsavedChanges(): Promise<number> {
    const counts = (await everyoneHere()).map(async (userId) => {
      const device = new Device(userId)
      try {
        return (await device.entries()).filter(isUnsaved).length
      } finally {
        device.close()
      }
    })
    return (await Promise.all(counts)).reduce((sum, n) => sum + n, 0)
  },
  async clear(): Promise<void> {
    await Promise.all((await everyoneHere()).map(clearPerson))
  },
}

/** Deletes everything this device has of someone, and tells every open tab. */
export async function clearPerson(userId: string): Promise<void> {
  // Open tabs stop first, so none of them writes anything back.
  const channel = new BroadcastChannel(channelName(userId))
  channel.postMessage('cleared' satisfies Message)
  channel.close()

  // Emptied before it's deleted: a tab that is frozen in the background can hold up the delete.
  const device = new Device(userId)
  await device.use(async (db) => {
    const tx = db.transaction(['entries', 'cache'], 'readwrite')
    await Promise.all([tx.objectStore('entries').clear(), tx.objectStore('cache').clear(), tx.done])
  })
  device.close()
  await Promise.race([deleteDB(databaseName(userId)), new Promise((resolve) => setTimeout(resolve, 1000))])
}
