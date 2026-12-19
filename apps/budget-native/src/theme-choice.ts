import { parseChoice, type ThemeChoice } from '@kit/palettes'
import Storage from 'expo-sqlite/kv-store'
import { useSyncExternalStore } from 'react'

/*
 * Which theme this phone shows. It's the phone's, not the person's: it stays when they sign out,
 * like the web app's, which keeps it in the browser.
 */

const KEY = 'theme'

function load(): ThemeChoice {
  try {
    return parseChoice(JSON.parse(Storage.getItemSync(KEY) ?? 'null'))
  } catch {
    return parseChoice(null)
  }
}

let choice = load()
const listeners = new Set<() => void>()

export function setThemeChoice(next: ThemeChoice): void {
  choice = next
  for (const listener of [...listeners]) listener()
  try {
    Storage.setItemSync(KEY, JSON.stringify(next))
  } catch {
    // Storage is full: the choice lasts until the app closes.
  }
}

export const useThemeChoice = (): ThemeChoice =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => choice,
  )
