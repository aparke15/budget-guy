import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    // Made by the PWA plugin in an app's build. Tests stand in for it.
    alias: { 'virtual:pwa-register': new URL('./src/client/pwa-register.stub.ts', import.meta.url).pathname },
  },
})
