import { changedRecord, plannedArgs, type Command } from './commands.ts'
import { channelName, isSetAside, type Device, type Entry, type Message, type NewEntry } from './device.ts'
import { newId } from './ids.ts'
import type { Issue, Rows } from './rows.ts'
import { Trouble, type Server, type TroubleKind } from './server.ts'

/*
 * Changes on their way to the server. Each one is on the device before it's sent, so closing the app
 * or losing the connection can't lose it, and it carries an id that makes it safe to send again.
 *
 * They go one at a time, in the order they were made, from one tab at a time.
 */

/** What became of a change, as far as it's known. */
export type Outcome =
  | { status: 'saved'; rows: Rows }
  /** It's on this device and will be sent later. `rows` is what it will look like. */
  | { status: 'waiting'; rows: Rows }
  /** Nothing was changed, and nothing is kept: whoever sent it has the input and shows the issues. */
  | { status: 'refused'; issues: Issue[] }
  /** It wasn't sent, because an earlier change to the same record was refused. It's in the list of those. */
  | { status: 'held' }

export interface OutboxState {
  /** Everything kept, oldest first. Saved ones are still here until a newer read replaces them. */
  entries: Entry[]
  /** Why sending stopped, if it did. */
  trouble: TroubleKind | null
}

/** How long a form waits for an answer before the change counts as waiting. */
const PATIENCE_MS = 10_000
const FIRST_RETRY_MS = 2_000
const LAST_RETRY_MS = 5 * 60_000

// Used only where Web Locks are missing, which also means old enough to have one window.
const inOrder = (() => {
  let last: Promise<unknown> = Promise.resolve()
  return <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work, work)
    last = mine.catch(() => undefined)
    return mine
  }
})()

const oneTabAtATime = <T>(name: string, work: () => Promise<T>): Promise<T> =>
  globalThis.navigator?.locks ? (navigator.locks.request(name, work) as Promise<T>) : inOrder(work)

export class Outbox {
  readonly #device: Device
  readonly #server: Server
  readonly #onSaved: () => void
  readonly #onCleared: () => void
  readonly #channel: BroadcastChannel
  readonly #listeners = new Set<() => void>()
  readonly #forms = new Map<string, (entry: Entry | undefined) => void>()

  #state: OutboxState = { entries: [], trouble: null }
  #flushing: Promise<void> | null = null
  #nextFlush: Promise<void> | null = null
  #retry: ReturnType<typeof setTimeout> | undefined
  #retryMs = FIRST_RETRY_MS
  #closed = false
  #savedSome = false
  #lastRead = 0
  #shownRead = 0

  /**
   * `onSaved` runs when changes have reached the server and none are left to send, from this tab or
   * another: what was read before is out of date. `onCleared` runs when someone signs out.
   */
  constructor(options: { device: Device; server: Server; onSaved: () => void; onCleared: () => void }) {
    this.#device = options.device
    this.#server = options.server
    this.#onSaved = options.onSaved
    this.#onCleared = options.onCleared
    this.#channel = new BroadcastChannel(channelName(options.device.userId))
    this.#channel.onmessage = ({ data }: MessageEvent<Message>) => {
      if (data === 'cleared') this.#onCleared()
      else void this.#reload().catch(() => undefined)
    }
  }

  get state(): OutboxState {
    return this.#state
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  /** Reads what an earlier visit left behind. */
  async start(): Promise<void> {
    this.#set({ entries: await this.#device.entries() })
  }

  /**
   * Keeps a change on the device, shows it, and sends it. Resolves once the server has answered, or
   * as soon as it's clear that it won't for now. Rejects only if the device couldn't keep it.
   */
  async send(command: Command): Promise<Outcome> {
    const entry: NewEntry = {
      id: newId(),
      name: command.name,
      args: command.args,
      record: changedRecord(command.rows).id,
      rows: command.rows,
      madeAt: Date.now(),
      state: 'waiting',
    }
    await this.#device.rewrite(() => ({ add: [entry] }))

    const answered = new Promise<Entry | undefined>((resolve) => {
      this.#forms.set(entry.id, resolve)
      setTimeout(() => resolve(undefined), PATIENCE_MS)
    })
    await this.#changed()
    void this.flush()

    const answer = await answered
    this.#forms.delete(entry.id)
    switch (answer?.state) {
      case 'saved':
        return { status: 'saved', rows: answer.rows }
      case 'refused':
        await this.#device.rewrite(() => ({ remove: [answer] }))
        await this.#changed()
        return { status: 'refused', issues: answer.issues ?? [] }
      case 'held':
        return { status: 'held' }
      default:
        return { status: 'waiting', rows: command.rows }
    }
  }

  /**
   * Sends what's waiting. Call it whenever there's a new reason to think it will work. It resolves
   * after a try that began no earlier than the call, so one that was already failing doesn't count.
   */
  flush = (): Promise<void> => {
    if (this.#closed) return Promise.resolve()
    if (this.#flushing) {
      this.#nextFlush ??= this.#flushing.then(() => {
        this.#nextFlush = null
        return this.flush()
      })
      return this.#nextFlush
    }
    clearTimeout(this.#retry)
    this.#flushing = oneTabAtATime(`${channelName(this.#device.userId)}:outbox`, () => this.#drain())
      // The device's storage failed. The changes are still where they were.
      .catch(() => this.#stopped('unreachable'))
      .finally(() => {
        this.#flushing = null
      })
    return this.#flushing
  }

  async #drain(): Promise<void> {
    while (!this.#closed) {
      const entry = (await this.#device.entries()).find((e) => e.state === 'waiting')
      if (!entry) return this.#set({ trouble: null })
      if (globalThis.navigator?.onLine === false) return this.#stopped('unreachable')

      let answer: Rows | { issues: Issue[] }
      try {
        answer = await this.#server.command(entry.name, { ...entry.args, command_id: entry.id })
      } catch (error) {
        const kind = error instanceof Trouble ? error.kind : 'broken'
        if (kind !== 'broken') return this.#stopped(kind)
        // Sending it again would only fail again, and hold up everything behind it.
        answer = { issues: [{ code: 'broken', message: "this change couldn't be saved." }] }
      }
      if (this.#closed) return

      const settled: Entry =
        'issues' in answer
          ? { ...entry, state: 'refused', issues: answer.issues }
          : { ...entry, state: 'saved', rows: answer, savedAt: Date.now() }
      // A later change to the same record was made on top of this one, so without it that can't go.
      // It may have been added while this one was being sent.
      await this.#device.rewrite((now) => ({
        put: [
          settled,
          ...now
            .filter((e) => settled.state === 'refused' && e.state === 'waiting' && e.record === entry.record && e.seq > entry.seq)
            .map((e): Entry => ({ ...e, state: 'held' })),
        ],
      }))
      this.#retryMs = FIRST_RETRY_MS
      await this.#changed()
    }
  }

  #stopped(trouble: TroubleKind): void {
    if (this.#closed) return
    this.#set({ trouble })
    for (const answer of this.#forms.values()) answer(undefined)
    clearTimeout(this.#retry)
    this.#retry = setTimeout(() => void this.flush(), this.#retryMs)
    this.#retryMs = Math.min(this.#retryMs * 2, LAST_RETRY_MS)
  }

  /** Gives up on the refused change to a record, and on the ones that were held behind it. */
  async discard(record: string): Promise<void> {
    await this.#device.rewrite((entries) => ({ remove: entries.filter((e) => isSetAside(e) && e.record === record) }))
    await this.#changed()
  }

  /**
   * Sends the refused change to a record again, and the ones held behind it, as edits of the record
   * as it is now. A change that was refused as stale then goes through, on top of the other one.
   */
  async retry(record: string): Promise<void> {
    const isMine = (e: Entry) => isSetAside(e) && e.record === record
    const first = (await this.#device.entries()).find(isMine)
    if (!first) return
    const versions = await this.#versions(first.rows)

    await this.#device.rewrite((entries) => {
      const mine = entries.filter(isMine)
      return {
        remove: mine,
        // A refusal is final for its id, so each is a new command.
        add: onTopOf(
          versions,
          mine.map(({ seq: _seq, issues: _issues, ...entry }) => ({ ...entry, id: newId(), state: 'waiting' })),
        ),
      }
    })
    await this.#changed()
    void this.flush()
  }

  /** The versions the server has now of what a change is about: a record by its id, or planned amounts by category. */
  async #versions(rows: Rows): Promise<Map<string, number>> {
    const [planned] = rows.plan ?? []
    if (planned) {
      const plan = await this.#server.plan(planned.ledger_id, planned.month)
      return new Map(plan.map((amount) => [amount.category_id, amount.version]))
    }
    const { table, id } = changedRecord(rows)
    const version = table && (await this.#server.version(table, id))
    return new Map(version === null ? [] : [[id, version]])
  }

  /** Forgets saved changes that everything on screen is already newer than. */
  async forgetSavedUntil(time: number): Promise<void> {
    await this.#device.rewrite((entries) => ({
      remove: entries.filter((e) => e.state === 'saved' && (e.savedAt ?? 0) <= time),
    }))
  }

  close(): void {
    this.#closed = true
    clearTimeout(this.#retry)
    this.#channel.close()
    for (const answer of this.#forms.values()) answer(undefined)
    this.#listeners.clear()
  }

  /** After a write: every tab reads the entries again. */
  async #changed(): Promise<void> {
    if (!this.#closed) this.#channel.postMessage('changed' satisfies Message)
    await this.#reload()
  }

  async #reload(): Promise<void> {
    if (this.#closed) return
    const turn = ++this.#lastRead
    const entries = await this.#device.entries()
    // A later read finished first.
    if (turn < this.#shownRead) return
    this.#shownRead = turn

    const before = new Set(this.#state.entries.filter((e) => e.state === 'saved').map((e) => e.id))
    // A form that is still open shows the refusal itself.
    this.#set({ entries: entries.filter((e) => !(e.state === 'refused' && this.#forms.has(e.id))) })

    for (const entry of entries) if (entry.state !== 'waiting') this.#forms.get(entry.id)?.(entry)
    if (entries.some((e) => e.state === 'saved' && !before.has(e.id))) this.#savedSome = true
    if (this.#savedSome && !entries.some((e) => e.state === 'waiting')) {
      this.#savedSome = false
      this.#onSaved()
    }
  }

  #set(change: Partial<OutboxState>): void {
    if (this.#closed) return
    this.#state = { ...this.#state, ...change }
    for (const listener of this.#listeners) listener()
  }
}

/** The same changes, one after another, made to what the server has now. */
function onTopOf(versions: Map<string, number>, entries: NewEntry[]): NewEntry[] {
  const latest = new Map(versions)
  return entries.map((entry, i) => {
    if (!entry.rows.plan) {
      const version = versions.get(entry.record)
      // The record is gone. Sent as it is, the change is refused for that.
      return version === undefined ? entry : rebase(entry, version + i)
    }
    const plan = entry.rows.plan.map((amount) => {
      const version = (latest.get(amount.category_id) ?? 0) + 1
      latest.set(amount.category_id, version)
      return { ...amount, version }
    })
    return { ...entry, args: { ...entry.args, amounts: plannedArgs(plan) }, rows: { plan } }
  })
}

/** The same change, made to a different version of the record. A command that creates one has none. */
function rebase(entry: NewEntry, version: number): NewEntry {
  if (entry.args['expected_version'] == null) return entry
  const { account, category, txn, recurring_rule } = entry.rows
  return {
    ...entry,
    args: { ...entry.args, expected_version: version },
    rows: {
      ...entry.rows,
      ...(account && { account: { ...account, version: version + 1 } }),
      ...(category && { category: { ...category, version: version + 1 } }),
      ...(txn && { txn: { ...txn, version: version + 1 } }),
      ...(recurring_rule && { recurring_rule: { ...recurring_rule, version: version + 1 } }),
    },
  }
}
