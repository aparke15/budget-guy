import { defineConfig } from 'eslint/config'
import { react } from '../../eslint.base.js'

const BROWSER_ONLY = ['window', 'document', 'navigator', 'location', 'indexedDB', 'localStorage', 'sessionStorage', 'BroadcastChannel']

export default defineConfig([
  react,
  {
    // A phone runs this too. What only a browser has goes in src/web, behind the adapters in
    // src/data/device.ts.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/web/**', 'src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        ...BROWSER_ONLY.map((name) => ({ name, message: 'Only a browser has this. Use the adapters in src/data/device.ts.' })),
      ],
    },
  },
])
