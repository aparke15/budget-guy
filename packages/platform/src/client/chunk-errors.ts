import { isMidEntry } from './mid-entry.ts'

const RELOADED_AT = 'kit:chunk-reload'
const RETRY_AFTER_MS = 60_000

/** Notes the reload, and says whether one was already tried a moment ago. */
function alreadyReloaded(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED_AT))
    if (Date.now() - last < RETRY_AFTER_MS) return true
    sessionStorage.setItem(RELOADED_AT, String(Date.now()))
    return false
  } catch {
    // Without storage there's no telling a second failure from the first, so don't risk a loop.
    return true
  }
}

/**
 * After a deploy, a page that's still open can ask for a chunk that's gone. Reloading gets the new
 * version and its chunks. If that was just tried, the device's saved copy is broken and /repair.js
 * offers to replace it.
 *
 * Mid-entry, nothing reloads on its own: `onHeld` gets the reload to offer instead.
 */
export function reloadOnChunkError({
  onHeld,
  reload = () => location.reload(),
}: {
  onHeld: (reload: () => void) => void
  reload?: () => void
}): void {
  addEventListener('vite:preloadError', () => {
    // Reloading can't help offline. The screen that asked shows its own error.
    if (!navigator.onLine) return
    if (isMidEntry()) onHeld(reload)
    else if (alreadyReloaded()) dispatchEvent(new Event('kit:repair'))
    else reload()
  })
}
