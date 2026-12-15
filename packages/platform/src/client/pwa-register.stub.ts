import type { RegisterSWOptions } from 'vite-plugin-pwa/types'

/** Stands in for the PWA plugin's module in tests: keeps the handlers, and counts activations. */
export const registered: { options: RegisterSWOptions; activations: number } = { options: {}, activations: 0 }

export function registerSW(options: RegisterSWOptions): () => Promise<void> {
  registered.options = options
  registered.activations = 0
  return async () => {
    registered.activations += 1
  }
}
