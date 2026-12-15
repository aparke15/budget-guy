import { registerSW } from 'virtual:pwa-register'
import { isMidEntry } from './mid-entry.ts'

const CHECK_MS = 60 * 60 * 1000

/**
 * Registers the service worker and offers new versions. A deploy is noticed when the app comes back
 * to the foreground, and hourly while it stays open. The new version then waits: `onUpdate` gets
 * the function that switches to it, to put behind a button.
 */
export function watchForUpdates(onUpdate: (accept: () => void) => void): void {
  let accepted = false
  const activate = registerSW({
    immediate: true,
    onNeedRefresh() {
      onUpdate(() => {
        // On a page no service worker controls, such as a first visit, the new version didn't wait:
        // it has taken over already, and won't say so. Reloading is all that's left to do.
        if (!navigator.serviceWorker.controller) {
          location.reload()
          return
        }
        accepted = true
        void activate()
      })
    },
    // The new version has taken over: accepted here, or in another tab while this one was in use.
    onNeedReload() {
      if (accepted || !isMidEntry()) location.reload()
      else onUpdate(() => location.reload())
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      const check = () => {
        if (navigator.onLine && !registration.installing) registration.update().catch(() => undefined)
      }
      setInterval(check, CHECK_MS)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
    },
  })
}
