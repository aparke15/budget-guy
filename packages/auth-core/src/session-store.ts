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

/** A store that lasts as long as the app stays open, for where nothing better will take a write. */
export function memoryStore(): KeyValueStore {
  const memory = new Map<string, string>()
  return {
    getItem: (key) => memory.get(key) ?? null,
    setItem: (key, value) => void memory.set(key, value),
    removeItem: (key) => void memory.delete(key),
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

/** Whose data is on this device. `isDeleted` once their login is gone and only their data here is left to clear. */
export interface Owner extends Session {
  isDeleted?: boolean
}

/**
 * Whose data is on this device. It is written before the app first renders for someone and removed
 * once their data has been cleared, so anything on the device always belongs to the owner named
 * here. It outlives the session when the server ends that with changes still unsaved.
 */
export function ownerMark(store: KeyValueStore, key: string) {
  return {
    get(): Owner | null {
      const mark = parse(store.getItem(key)) as { userId?: unknown; email?: unknown; isDeleted?: unknown } | null
      if (typeof mark?.userId !== 'string') return null
      return { userId: mark.userId, email: typeof mark.email === 'string' ? mark.email : undefined, isDeleted: mark.isDeleted === true }
    },
    set: (owner: Owner) => store.setItem(key, JSON.stringify(owner)),
    remove: () => store.removeItem(key),
  }
}
