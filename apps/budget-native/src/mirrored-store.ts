import type { KeyValueStore } from '@kit/auth-core'

/** Somewhere that keeps text under a key. Reading and writing can fail, and removing takes a moment. */
export interface Keeper {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): Promise<void>
}

/** Keys that were removed while the keeper wouldn't take it, kept somewhere else. Any of these can fail too. */
export interface Removed {
  has(key: string): boolean
  add(key: string): void
  delete(key: string): void
}

/**
 * A store that answers at once, over one that may not. The sign-in reads who is signed in many
 * times and has to get the same answer each time, whatever the keychain is doing: so what was read
 * or written is remembered, and the keychain is only asked once for each key.
 *
 * A write the keychain refuses is still remembered until the app closes. The person stays signed in
 * for now, and has to sign in again next time, which is better than being thrown out mid-entry.
 *
 * Removing has to hold, because what's kept is a credential and removing it is signing out. The
 * keychain only deletes in its own time, so the value is first written over with nothing, at once,
 * and nothing kept reads as not there. If the keychain won't take even that, the key is written
 * down in `removed`, which is kept somewhere else: what the keychain still has under it is never
 * read again, and is written over the next time the app opens.
 */
export function mirroredStore(keeper: Keeper, removed: Removed): KeyValueStore {
  const known = new Map<string, string | null>()

  /** Whether the keychain now has nothing under the key. */
  function blank(key: string): boolean {
    try {
      keeper.set(key, '')
      return true
    } catch {
      return false
    }
  }
  const attempt = (step: () => void) => {
    try {
      step()
    } catch {
      // Nothing more to try.
    }
  }

  return {
    getItem(key) {
      if (!known.has(key)) {
        let wasRemoved: boolean
        try {
          wasRemoved = removed.has(key)
        } catch {
          // No telling whether what the keychain has was removed. Nobody is signed in on a guess.
          return null
        }
        if (wasRemoved) {
          if (blank(key)) attempt(() => removed.delete(key))
          known.set(key, null)
          return null
        }
        try {
          known.set(key, keeper.get(key) || null)
        } catch {
          // Unreadable is the same as not there. It isn't remembered, so the next read asks again.
          return null
        }
      }
      return known.get(key) ?? null
    },
    setItem(key, value) {
      known.set(key, value)
      try {
        keeper.set(key, value)
        // What's there now is this, and no longer what was removed.
        attempt(() => removed.delete(key))
      } catch {
        // See above.
      }
    },
    removeItem(key) {
      known.set(key, null)
      if (!blank(key)) attempt(() => removed.add(key))
      void keeper.remove(key).catch(() => undefined)
    },
  }
}
