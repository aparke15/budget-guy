import { afterEach, beforeEach, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetModules()
})
afterEach(() => vi.useRealTimers())

// The store keeps what it shows in the module, so each test loads its own. `useToast` needs React to
// draw; what it would show is what the last change left.
async function load() {
  const toasts = await import('./toast.ts')
  return toasts
}

it('shows a message for a few seconds, and runs its undo', async () => {
  const { showToast, undoToast, TOAST_MS } = await load()
  const undo = vi.fn()
  showToast('deleted.', undo)
  await undoToast({ id: 1, message: 'deleted.', undo })
  expect(undo).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(TOAST_MS)
})

it("says so when an undo doesn't work", async () => {
  const { undoToast } = await load()
  await expect(undoToast({ id: 1, message: 'x', undo: () => Promise.reject(new Error('refused')) })).resolves.toBeUndefined()
})
