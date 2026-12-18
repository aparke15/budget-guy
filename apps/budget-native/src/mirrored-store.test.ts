import { expect, it, vi } from 'vitest'
import { mirroredStore, type Keeper } from './mirrored-store.ts'

function keeper(start: Record<string, string> = {}) {
  const kept = new Map(Object.entries(start))
  const fake: Keeper & { kept: Map<string, string>; broken: boolean; reads: number } = {
    kept,
    broken: false,
    reads: 0,
    get(key) {
      fake.reads++
      if (fake.broken) throw new Error('the keychain is locked')
      return kept.get(key) ?? null
    },
    set(key, value) {
      if (fake.broken) throw new Error('the keychain is locked')
      kept.set(key, value)
    },
    remove: vi.fn(async (key: string) => void kept.delete(key)),
  }
  return fake
}

it('reads what was kept, and asks only once', () => {
  const kept = keeper({ session: 'ann' })
  const store = mirroredStore(kept)
  expect([store.getItem('session'), store.getItem('session'), store.getItem('other'), store.getItem('other')]).toEqual(['ann', 'ann', null, null])
  expect(kept.reads).toBe(2)
})

it('says what was written or removed at once, and passes it on', async () => {
  const kept = keeper({ session: 'ann' })
  const store = mirroredStore(kept)
  store.setItem('session', 'ben')
  expect(store.getItem('session')).toBe('ben')
  expect(kept.kept.get('session')).toBe('ben')

  store.removeItem('session')
  expect(store.getItem('session')).toBeNull()
  await vi.waitFor(() => expect(kept.kept.has('session')).toBe(false))
})

it('removes for good even when the keychain never gets to deleting', () => {
  const kept = keeper({ session: 'ann' })
  kept.remove = vi.fn(() => Promise.reject(new Error('not now')))
  mirroredStore(kept).removeItem('session')
  // The app starts again, and reads what the keychain has.
  expect(kept.kept.get('session')).toBe('')
  expect(mirroredStore(kept).getItem('session')).toBeNull()
})

it('keeps going when the keychain refuses, and asks it again later', () => {
  const kept = keeper({ session: 'ann' })
  const store = mirroredStore(kept)
  kept.broken = true
  expect(store.getItem('session')).toBeNull()
  store.setItem('owner', 'ann')
  expect(store.getItem('owner')).toBe('ann')

  kept.broken = false
  expect(store.getItem('session')).toBe('ann')
})
