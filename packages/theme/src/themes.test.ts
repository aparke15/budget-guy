import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { contrast, mix, textOn } from './color.ts'
import { tokensCss } from './css.ts'
import {
  BUILT_IN_THEMES,
  builtInTokens,
  checkCustomTheme,
  customFrom,
  customTokens,
  MONEY_TOKENS,
  parseChoice,
  schemeOf,
  SCHEMES,
  SYSTEM_THEMES,
  THEME_TOKENS,
  TINT_PERCENT,
  type Tokens,
} from './themes.ts'

const SURFACES = ['base', 'panel', 'raised'] as const

/** Money colors are used as text, on every surface and on their own tint over it. */
function expectReadableMoney(tokens: Tokens) {
  for (const surface of SURFACES)
    for (const kind of MONEY_TOKENS) {
      const [bg, color] = [tokens[surface], tokens[kind]]
      expect(contrast(color, bg), `${kind} on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(
        contrast(color, mix(bg, color, TINT_PERCENT / 100)),
        `${kind} on its tint over ${surface}`,
      ).toBeGreaterThanOrEqual(4.5)
    }
}

describe('color math', () => {
  it('measures contrast the WCAG way and picks readable text', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrast('#777777', '#777777')).toBe(1)
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(textOn('#a3e635')).toBe('#000000')
    expect(textOn('#15803d')).toBe('#ffffff')
  })
})

describe('theme data', () => {
  it('gives every theme every token, as hex', () => {
    expect(new Set(BUILT_IN_THEMES.map((t) => t.id)).size).toBe(BUILT_IN_THEMES.length)
    for (const t of BUILT_IN_THEMES) {
      expect(Object.keys(t.tokens), t.id).toEqual([...THEME_TOKENS])
      for (const [token, value] of Object.entries(t.tokens))
        expect(value, `${t.id} ${token}`).toMatch(/^#([0-9a-f]{6}|[0-9a-f]{8})$/)
      expect(schemeOf(t.tokens), t.id).toBe(t.scheme)
    }
    for (const scheme of ['dark', 'light'] as const) {
      expect(Object.keys(SCHEMES[scheme])).toEqual([...MONEY_TOKENS])
      expect(BUILT_IN_THEMES.find((t) => t.id === SYSTEM_THEMES[scheme])?.scheme).toBe(scheme)
    }
  })

  it('matches tokens.css (if not, run `pnpm --filter @kit/theme tokens`)', () => {
    expect(readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')).toBe(tokensCss())
  })
})

describe('contrast', () => {
  it.each(BUILT_IN_THEMES.map((t) => [t.id, builtInTokens(t)] as const))('%s is readable', (_, tokens) => {
    for (const surface of SURFACES) {
      const bg = tokens[surface]
      expect(contrast(tokens.ink, bg), `ink on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens.dim, bg), `dim on ${surface}`).toBeGreaterThanOrEqual(4.5)
      expect(contrast(tokens.accent, bg), `accent on ${surface}`).toBeGreaterThanOrEqual(3)
      expect(contrast(tokens.bad, bg), `bad on ${surface}`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(tokens['on-ink'], tokens.ink), 'text on ink').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokens['on-accent'], tokens.accent), 'text on the accent').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokens.faint, tokens.base), 'faint on base').toBeGreaterThanOrEqual(3)
    expectReadableMoney(tokens)
  })
})

describe('custom themes', () => {
  it('refuses unreadable combinations and says why', () => {
    expect(checkCustomTheme({ base: '#000000', ink: '#ffffff', accent: '#a3e635' }).ok).toBe(true)
    const grey = checkCustomTheme({ base: '#777777', ink: '#888888', accent: '#7a7a7a' })
    expect(grey.ok).toBe(false)
    expect(grey.problems).toHaveLength(2)
    expect(grey.problems[0]).toMatch(/text is hard to read/)
  })

  it.each(BUILT_IN_THEMES.map((t) => [t.id, t] as const))("works out every token from %s's colors", (_, theme) => {
    const tokens = customTokens(customFrom(theme))
    expect(Object.keys(tokens)).toEqual([...THEME_TOKENS, ...MONEY_TOKENS])
    expect(contrast(tokens.dim, tokens.raised), 'dim').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokens.bad, tokens.raised), 'bad').toBeGreaterThanOrEqual(4.5)
    expect(contrast(tokens['on-accent'], tokens.accent), 'text on the accent').toBeGreaterThanOrEqual(4.5)
    expectReadableMoney(tokens)
  })

  // Pages too dark for the light colors and too light for the dark ones as they are.
  it.each([
    { base: '#9a9a9a', ink: '#000000', accent: '#1d4ed8' },
    { base: '#4a4a4a', ink: '#ffffff', accent: '#a3e635' },
  ])('moves money colors toward the text until they read on $base', (custom) => {
    const tokens = customTokens(custom)
    expectReadableMoney(tokens)
    expect(tokens.positive).not.toBe(SCHEMES[schemeOf(custom)].positive)
  })

  it('takes dark text to mean a light theme, whatever the page', () => {
    expect(schemeOf({ base: '#8a8a8a', ink: '#000000' })).toBe('light')
    expect(schemeOf({ base: '#707070', ink: '#ffffff' })).toBe('dark')
  })
})

describe('a saved choice', () => {
  const custom = { base: '#000000', ink: '#ffffff', accent: '#a3e635' }

  it.each([
    [null, { name: 'system' }],
    ['navy', { name: 'system' }],
    [{ name: 'navy' }, { name: 'navy' }],
    [{ name: 'retired-theme' }, { name: 'system' }],
    [{ name: 'custom', custom }, { name: 'custom', custom }],
    [{ name: 'navy', custom }, { name: 'navy', custom }],
    [{ name: 'custom' }, { name: 'system' }],
    [{ name: 'custom', custom: { ...custom, ink: 'red' } }, { name: 'system' }],
  ])('%j is read as %j', (saved, choice) => {
    expect(parseChoice(saved)).toEqual(choice)
  })
})
