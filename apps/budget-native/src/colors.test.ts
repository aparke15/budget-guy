import { MONEY_TOKENS, THEME_TOKENS } from '@kit/palettes'
import { expect, it } from 'vitest'
import { colorsFor } from './colors.ts'

it('has every token in both modes, and goes dark unless the phone says light', () => {
  for (const mode of ['light', 'dark', null, undefined]) {
    const colors = colorsFor(mode)
    expect(colors.scheme).toBe(mode === 'light' ? 'light' : 'dark')
    for (const token of [...THEME_TOKENS, ...MONEY_TOKENS]) expect(colors[token], token).toMatch(/^#[0-9a-f]{6,8}$/)
  }
  expect(colorsFor('light').base).not.toBe(colorsFor('dark').base)
})
