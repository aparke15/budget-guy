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

// A request that takes too long is given up on (packages/budget-core/src/data/server.ts).
const signals = AbortSignal as { timeout?: (ms: number) => AbortSignal }
signals.timeout ??= (ms) => {
  const controller = new AbortController()
  setTimeout(() => controller.abort(new Error('the operation timed out.')), ms)
  return controller.signal
}
