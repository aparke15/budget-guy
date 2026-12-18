import { MONEY_TOKENS, THEME_TOKENS } from '@kit/palettes'
import { expect, it } from 'vitest'
import { themeFor, tint } from './tokens.ts'

it('follows the phone unless a theme was picked, and goes dark unless the phone says light', () => {
  expect(themeFor({ name: 'system' }, 'light')).toMatchObject({ scheme: 'light', colors: { base: '#ffffff' } })
  for (const mode of ['dark', null, undefined]) expect(themeFor({ name: 'system' }, mode).scheme).toBe('dark')
  expect(themeFor({ name: 'paper' }, 'dark').scheme).toBe('light')
  expect(themeFor({ name: 'a theme that was retired' }, 'light').scheme).toBe('light')
})

it('has every token, whatever the theme', () => {
  const custom = { base: '#102030', ink: '#f0f0f0', accent: '#a3e635' }
  for (const theme of [themeFor({ name: 'system' }, 'dark'), themeFor({ name: 'custom', custom }, 'light')]) {
    for (const token of [...THEME_TOKENS, ...MONEY_TOKENS]) expect(theme.colors[token], token).toMatch(/^#[0-9a-f]{6,8}$/)
  }
  expect(themeFor({ name: 'custom', custom }, 'light')).toMatchObject({ scheme: 'dark', colors: { base: '#102030' } })
})

it('makes a tint the way the web does', () => {
  expect(tint('#6ee7b7')).toBe('#6ee7b724')
  expect(tint('#000000', 100)).toBe('#000000ff')
})
