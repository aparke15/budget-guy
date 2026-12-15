import type { ThemeController } from '@kit/theme'
import { useSyncExternalStore } from 'react'

const PREFERS_LIGHT = '(prefers-color-scheme: light)'

/** Whether the theme on the page is light or dark, kept up as the theme or the device changes. */
export function useScheme(theme: ThemeController): 'light' | 'dark' {
  return useSyncExternalStore(
    (listener) => {
      const unsubscribe = theme.subscribe(listener)
      // The "system" theme follows the device. The theme puts it on the page first, then this reads it.
      const device = matchMedia(PREFERS_LIGHT)
      device.addEventListener('change', listener)
      return () => {
        unsubscribe()
        device.removeEventListener?.('change', listener)
      }
    },
    () => (document.documentElement.dataset['scheme'] === 'light' ? 'light' : 'dark'),
  )
}
