import type { Device, Entry, Heard, NewEntry, SavedQuery, Storage } from '../data/device.ts'

/*
 * What the app keeps on a phone, in one SQLite database file per person: the changes that are
 * waiting to be sent, and a copy of what the server said last. A file each means that nobody can be
 * shown someone else's, and that signing out has one thing to delete.
 *
 * It's written against the little of SQLite it needs, so the tests run it on Node's SQLite and the
 * app on Expo's. A phone runs the app once, so there are no tabs to take turns with: what the
 * browser does with locks and messages happens here inside one program.
 */

/** A database, or a transaction in one. */
export interface Queries {
  run(sql: string, params?: (string | number)[]): Promise<void>
  all<Row>(sql: string, params?: (string | number)[]): Promise<Row[]>
}

export interface Database extends Queries {
  /** Runs `work` in one transaction that nothing else writes during. All of it is kept, or none. */
  transaction<T>(work: (tx: Queries) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const inOrder = () => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work)
    last = mine.catch(() => undefined)
    return mine
  }
}

/** One connection to a database file, as SQLite libraries have them. */
export interface Connection extends Queries {
  /** Runs statements that take nothing and give nothing back. */
  exec(sql: string): Promise<void>
  close(): Promise<void>
}

/**
 * A database on one connection, doing one thing at a time. A transaction is the connection's, not
 * the caller's: without the queue, whatever else ran while one was open would land inside it, and be
 * undone with it. `begin immediate` takes the file's write lock at the start, so another connection
 * can't write in between either.
 */
export function oneAtATime(connection: Connection): Database {
  const turn = inOrder()
  return {
    run: (sql, params) => turn(() => connection.run(sql, params)),
    all: (sql, params) => turn(() => connection.all(sql, params)),
    transaction: (work) =>
      turn(async () => {
        await connection.exec('begin immediate')
        try {
          const result = await work(connection)
          await connection.exec('commit')
          return result
        } catch (error) {
          await connection.exec('rollback').catch(() => undefined)
          throw error
        }
      }),
    close: () => turn(() => connection.close()),
  }
}

/** Where the files are. Names are the ones this module makes up, and nothing else's. */
export interface Files {
  open(name: string): Promise<Database>
  /** The name of every database file there is. */
  list(): Promise<string[]>
  /** Deletes a database that isn't open. It's fine if there is none. */
  remove(name: string): Promise<void>
}

const PREFIX = 'budget-'
const SUFFIX = '.db'
/** A person's id is a UUID, which is safe in a file name. Anything else is refused. */
const fileName = (userId: string) => {
  if (!/^[0-9a-zA-Z-]+$/.test(userId)) throw new Error('that is not the id of a person.')
  return `${PREFIX}${userId}${SUFFIX}`
}

/**
 * The tables as they are now. Entries are kept as JSON: their shape is the outbox's to read
 * (ADR 0007), and the database only has to keep them in order. `autoincrement` means a number is
 * never used twice, even after the last entry is removed.
 */
const SCHEMA = [
  'create table if not exists entries (seq integer primary key autoincrement, entry text not null)',
  'create table if not exists cache (hash text primary key, query text not null)',
]

export function sqliteStorage(files: Files): Storage {
  /** Every device that is open, by person: what a browser's tabs find out from each other. */
  const open = new Map<string, Set<SqliteDevice>>()
  const turns = new Map<string, ReturnType<typeof inOrder>>()
  /** Files on their way to being let go of. One can't be deleted until then. */
  const closing = new Map<string, Set<Promise<void>>>()

  class SqliteDevice implements Device {
    readonly userId: string
    #db: Promise<Database> | undefined
    #closed: Promise<void> | undefined
    readonly #heard = new Set<Heard>()

    constructor(userId: string) {
      this.userId = userId
      fileName(userId)
      open.set(userId, (open.get(userId) ?? new Set()).add(this))
    }

    #open(): Promise<Database> {
      if (this.#closed) return Promise.reject(new Error('this device data is closed.'))
      this.#db ??= (async () => {
        const db = await files.open(fileName(this.userId))
        try {
          for (const statement of SCHEMA) await db.run(statement)
        } catch (error) {
          await db.close().catch(() => undefined)
          throw error
        }
        return db
      })().catch((error: unknown) => {
        this.#db = undefined
        throw error
      })
      return this.#db
    }

    async entries(): Promise<Entry[]> {
      return readEntries(await this.#open())
    }

    async rewrite(change: (entries: Entry[]) => { put?: Entry[]; add?: NewEntry[]; remove?: Entry[] }): Promise<void> {
      const db = await this.#open()
      await db.transaction(async (tx) => {
        const { put = [], add = [], remove = [] } = change(await readEntries(tx))
        for (const entry of remove) await tx.run('delete from entries where seq = ?', [entry.seq])
        for (const { seq, ...entry } of put) {
          await tx.run('insert into entries (seq, entry) values (?, ?) on conflict (seq) do update set entry = excluded.entry', [seq, JSON.stringify(entry)])
        }
        // The database fills in `seq`.
        for (const entry of add) await tx.run('insert into entries (entry) values (?)', [JSON.stringify(entry)])
      })
    }

    async saved(): Promise<SavedQuery[]> {
      const rows = await (await this.#open()).all<{ query: string }>('select query from cache')
      // It's only a copy. One that can't be read is as good as one that isn't there.
      return rows.flatMap(({ query }) => {
        try {
          return [JSON.parse(query) as SavedQuery]
        } catch {
          return []
        }
      })
    }

    async save(hash: string, query: SavedQuery): Promise<void> {
      const text = JSON.stringify(query)
      await (await this.#open()).run('insert into cache (hash, query) values (?, ?) on conflict (hash) do update set query = excluded.query', [hash, text])
    }

    alone<T>(work: () => Promise<T>): Promise<T> {
      let turn = turns.get(this.userId)
      if (!turn) turns.set(this.userId, (turn = inOrder()))
      return turn(work)
    }

    #others(): SqliteDevice[] {
      return [...(open.get(this.userId) ?? [])].filter((device) => device !== this)
    }

    tellChanged(): void {
      if (this.#closed) return
      for (const device of this.#others()) for (const heard of [...device.#heard]) heard.changed()
    }

    listen(heard: Heard): () => void {
      if (this.#closed) return () => undefined
      this.#heard.add(heard)
      return () => this.#heard.delete(heard)
    }

    /** Tells whoever listens that this person's data is going, and lets go of it. */
    cleared(): Promise<void> {
      const heard = [...this.#heard]
      const closed = this.closed()
      for (const each of heard) each.cleared()
      return closed
    }

    /** Resolves once the file is let go of, so it can be deleted. */
    closed(): Promise<void> {
      if (this.#closed) return this.#closed
      this.#heard.clear()
      open.get(this.userId)?.delete(this)
      const closed = (async () => {
        const db = await this.#db?.catch(() => undefined)
        this.#db = undefined
        await db?.close().catch(() => undefined)
      })()
      this.#closed = closed
      const others = closing.get(this.userId) ?? new Set()
      closing.set(this.userId, others.add(closed))
      void closed.then(() => others.delete(closed))
      return closed
    }

    close(): void {
      void this.closed()
    }
  }

  return {
    open: (userId) => new SqliteDevice(userId),
    everyone: async () =>
      (await files.list()).flatMap((name) => (name.startsWith(PREFIX) && name.endsWith(SUFFIX) ? [name.slice(PREFIX.length, -SUFFIX.length)] : [])),
    async clear(userId) {
      // Whoever has it open stops first, so nothing is written back.
      await Promise.all([...(open.get(userId) ?? [])].map((device) => device.cleared()))
      await Promise.all(closing.get(userId) ?? [])
      await files.remove(fileName(userId))
    },
  }
}

async function readEntries(db: Queries): Promise<Entry[]> {
  const rows = await db.all<{ seq: number; entry: string }>('select seq, entry from entries order by seq')
  return rows.map(({ seq, entry }) => ({ ...(JSON.parse(entry) as NewEntry), seq }))
}
