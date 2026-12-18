import type { KeyValueStore } from '@kit/auth-core'

/** Somewhere that keeps text under a key. Reading and writing can fail, and removing takes a moment. */
export interface Keeper {
  get(key: string): string | null
  set(key: string, value: string): void
  remove(key: string): Promise<void>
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
 * and nothing kept reads as not there. The credential is gone if either of the two works.
 */
export function mirroredStore(keeper: Keeper): KeyValueStore {
  const known = new Map<string, string | null>()
  return {
    getItem(key) {
      if (!known.has(key)) {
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
      } catch {
        // See above.
      }
    },
    removeItem(key) {
      known.set(key, null)
      try {
        keeper.set(key, '')
      } catch {
        // The delete below is what's left.
      }
      void keeper.remove(key).catch(() => undefined)
    },
  }
}
