import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Starting Postgres takes about two seconds, but much longer on a busy machine or a small CI runner.
  test: { hookTimeout: 60_000, testTimeout: 60_000 },
})
