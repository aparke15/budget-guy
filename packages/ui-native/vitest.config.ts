import { defineConfig } from 'vitest/config'

// Only plain TypeScript is tested here; what's drawn needs a phone or a simulator.
export default defineConfig({ test: { include: ['src/**/*.test.ts'] } })
