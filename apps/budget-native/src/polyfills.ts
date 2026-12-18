import 'react-native-url-polyfill/auto'
import { getRandomValues, randomUUID } from 'expo-crypto'

/*
 * What the shared code uses that a browser has and React Native's JavaScript engine may not. Each
 * is added only where it's missing, so an engine that gains one is left alone.
 */

interface Missing {
  crypto?: { randomUUID?: () => string; getRandomValues?: typeof getRandomValues }
}

const scope = globalThis as Missing
scope.crypto ??= {}
// Ids for new records and commands (packages/budget-core/src/data/ids.ts).
scope.crypto.randomUUID ??= randomUUID
scope.crypto.getRandomValues ??= getRandomValues

// "the 1st of every month" (packages/budget-core/src/rules/describe.ts). English is all the app is in.
interface Plurals {
  PluralRules?: new (locale?: string, options?: { type?: 'cardinal' | 'ordinal' }) => { select(n: number): string }
}
const intl = Intl as Plurals
intl.PluralRules ??= class {
  readonly #ordinal: boolean
  constructor(_locale?: string, options?: { type?: 'cardinal' | 'ordinal' }) {
    this.#ordinal = options?.type === 'ordinal'
  }
  select(n: number): string {
    if (!this.#ordinal) return n === 1 ? 'one' : 'other'
    const [tens, ones] = [Math.abs(n) % 100, Math.abs(n) % 10]
    if (tens >= 11 && tens <= 13) return 'other'
    return ones === 1 ? 'one' : ones === 2 ? 'two' : ones === 3 ? 'few' : 'other'
  }
}

// A request that takes too long is given up on (packages/budget-core/src/data/server.ts).
const signals = AbortSignal as { timeout?: (ms: number) => AbortSignal }
signals.timeout ??= (ms) => {
  const controller = new AbortController()
  setTimeout(() => controller.abort(new Error('the operation timed out.')), ms)
  return controller.signal
}
