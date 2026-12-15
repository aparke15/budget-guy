import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Starting Postgres and the Workers runtime takes a few seconds, but much longer on a busy machine
  // or a small CI runner.
  test: { hookTimeout: 60_000, testTimeout: 60_000 },
})
