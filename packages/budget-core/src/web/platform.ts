import { deviceDataOf, type Platform } from '../data/device.ts'
import { webStorage } from './device.ts'

/** What the data layer needs from a browser. */
export const webPlatform: Platform = {
  storage: webStorage,
  connectivity: {
    isOnline: () => globalThis.navigator?.onLine !== false,
    onOnline(listener) {
      if (typeof window === 'undefined') return () => undefined
      window.addEventListener('online', listener)
      return () => window.removeEventListener('online', listener)
    },
  },
  lifecycle: {
    onForeground(listener) {
      if (typeof document === 'undefined') return () => undefined
      const onChange = () => {
        if (document.visibilityState === 'visible') listener()
      }
      document.addEventListener('visibilitychange', onChange)
      return () => document.removeEventListener('visibilitychange', onChange)
    },
  },
}

/** What signing out clears, and counts first. */
export const deviceData = deviceDataOf(webStorage)
