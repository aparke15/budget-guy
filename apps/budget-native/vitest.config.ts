import { defineConfig } from 'vitest/config'

// Only plain TypeScript is tested here; screens need a phone or a simulator.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } })
