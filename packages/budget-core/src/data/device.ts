import type { Issue, Rows } from './rows.ts'

/*
 * What the app keeps on a device, and what it needs to know about one. The data layer is the same
 * in a browser and on a phone; these are the parts each has to supply. The browser's are in
 * ../web, on IndexedDB. A phone's are on SQLite.
 *
 * Each person's data is kept apart from everyone else's, so that nobody can be shown someone
 * else's, and signing out has one thing to delete.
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

/** What a query last read. It's only a copy: one that can't be read is dropped and read again. */
export interface SavedQuery {
  version: number
  key: readonly unknown[]
  data: unknown
  updatedAt: number
}

/** What others who share a person's data on this device say: another tab, in a browser. */
export interface Heard {
  /** The entries were written. */
  changed(): void
  /** Everything of this person's is being deleted. */
  cleared(): void
}

/** What this device keeps for one person: their changes, and a copy of what the server said last. */
export interface Device {
  readonly userId: string
  /** Every change kept, in the order they were made. */
  entries(): Promise<Entry[]>
  /**
   * Changes the entries based on what they are now, all at once or not at all. Nothing else can
   * write in between. An added entry gets the next `seq`.
   */
  rewrite(change: (entries: Entry[]) => { put?: Entry[]; add?: NewEntry[]; remove?: Entry[] }): Promise<void>
  /** Every saved query. */
  saved(): Promise<SavedQuery[]>
  /** Keeps what a query read, in place of what it read before. `hash` says which query. */
  save(hash: string, query: SavedQuery): Promise<void>
  /** Runs `work` while nothing else that shares this data runs its own. Where nothing does, it just runs it. */
  alone<T>(work: () => Promise<T>): Promise<T>
  /** Tells the others that the entries were written. */
  tellChanged(): void
  /** Hears from the others. Returns a function that stops it. */
  listen(heard: Heard): () => void
  /** Lets go of it. Nothing is deleted. Everything after this fails. */
  close(): void
}

export interface Storage {
  open(userId: string): Device
  /** Everyone with something on this device. That's one person, unless an earlier sign-out went wrong. */
  everyone(): Promise<string[]>
  /** Deletes everything this device has of someone, and tells whoever has it open. */
  clear(userId: string): Promise<void>
  /** Asks the device not to make room by deleting what's kept, where that has to be asked. */
  persist?(): void
}

export interface Connectivity {
  /** False only when the device is sure that it has no connection. */
  isOnline(): boolean
  /** Runs `listener` when a connection comes back. Returns a function that stops it. */
  onOnline(listener: () => void): () => void
}

export interface Lifecycle {
  /** Runs `listener` when the app comes back to the front. Returns a function that stops it. */
  onForeground(listener: () => void): () => void
}

export interface Platform {
  storage: Storage
  connectivity: Connectivity
  lifecycle: Lifecycle
  /**
   * True where TanStack Query has been told about the device's connection and focus (its
   * `onlineManager` and `focusManager`). Reads then wait for a connection instead of failing, and
   * each budget's reads have to be listening for it to come back, and for the app to return.
   */
  pausesReads?: boolean
}

/** Whether a change still exists only on this device. */
export const isUnsaved = (entry: Entry): boolean => entry.state !== 'saved'

/** Whether a change needs the person to decide what happens to it. */
export const isSetAside = (entry: Entry): boolean => entry.state === 'refused' || entry.state === 'held'

/**
 * What signing out needs to know and do. It works whether or not the budget is open, and covers
 * everyone with something here, so that nothing can be left behind for want of knowing whose it is.
 */
export const deviceDataOf = (storage: Storage) => ({
  async unsavedChanges(): Promise<number> {
    const counts = (await storage.everyone()).map(async (userId) => {
      const device = storage.open(userId)
      try {
        return (await device.entries()).filter(isUnsaved).length
      } finally {
        device.close()
      }
    })
    return (await Promise.all(counts)).reduce((sum, n) => sum + n, 0)
  },
  async clear(): Promise<void> {
    await Promise.all((await storage.everyone()).map((userId) => storage.clear(userId)))
  },
})
