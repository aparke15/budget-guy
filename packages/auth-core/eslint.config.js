import { defineConfig } from 'eslint/config'
import { base } from '../../eslint.base.js'

const BROWSER_ONLY = ['window', 'document', 'navigator', 'location', 'history', 'localStorage', 'sessionStorage', 'BroadcastChannel']

export default defineConfig([
  base,
  {
    // A phone runs this too. What only a browser has is passed in: see AuthOptions.
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', ...BROWSER_ONLY.map((name) => ({ name, message: 'Only a browser has this. Take it as an option.' }))],
    },
  },
])
