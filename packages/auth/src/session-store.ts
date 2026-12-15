/** Where supabase-js keeps the session. Anything with these three works. */
export interface KeyValueStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/** Who is signed in. */
export interface Session {
  userId: string
  email: string | undefined
}

/**
 * The storage the session lives in, chosen the way supabase-js chooses it: localStorage if a write
 * to it works now, and memory if it's full or refused. The client and this package read the same
 * one, so they never disagree about who is signed in.
 */
export function chooseStore(): KeyValueStore {
  try {
    const probe = `kit-auth-probe-${Math.random()}`
    globalThis.localStorage.setItem(probe, probe)
    globalThis.localStorage.removeItem(probe)
    return globalThis.localStorage
  } catch {
    const memory = new Map<string, string>()
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
      removeItem: (key) => void memory.delete(key),
    }
  }
}

/** supabase-js's own default key for a project, named so it can be read here too. */
export const sessionKey = (supabaseUrl: string) => `sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`

const parse = (raw: string | null): unknown => {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

/**
 * Who the stored session is for, without asking the server and whether or not its access token has
 * expired. supabase-js's own `getSession` renews an expired token first, which takes many seconds
 * of retries offline and then answers with nobody.
 */
export function storedSession(store: KeyValueStore, key: string): Session | null {
  const user = (parse(store.getItem(key)) as { user?: { id?: unknown; email?: unknown } } | null)?.user
  if (typeof user?.id !== 'string') return null
  return { userId: user.id, email: typeof user.email === 'string' ? user.email : undefined }
}

/**
 * Whose data is on this device. It is written before the app first renders for someone and removed
 * once their data has been cleared, so anything on the device always belongs to the owner named
 * here. It outlives the session when the server ends that with changes still unsaved.
 */
export function ownerMark(store: KeyValueStore, key: string) {
  return {
    get(): Session | null {
      const mark = parse(store.getItem(key)) as { userId?: unknown; email?: unknown } | null
      if (typeof mark?.userId !== 'string') return null
      return { userId: mark.userId, email: typeof mark.email === 'string' ? mark.email : undefined }
    },
    set: (owner: Session) => store.setItem(key, JSON.stringify(owner)),
    remove: () => store.removeItem(key),
  }
}
