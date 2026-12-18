import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { tokensCss } from './css.ts'

it('matches tokens.css (if not, run `pnpm --filter @kit/theme tokens`)', () => {
  expect(readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')).toBe(tokensCss())
})
