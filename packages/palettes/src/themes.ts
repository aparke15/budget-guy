import { contrast, isHex, luminance, mix, textOn } from './color.ts'
import schemeData from './schemes.json' with { type: 'json' }
import themeData from './themes.json' with { type: 'json' }

/*
 * Themes are data: themes.json holds each built-in palette, and schemes.json the colors that mean
 * something about money, one set for dark themes and one for light. The JSON is the only copy, so
 * something that isn't a web page can read it too; the web's tokens.css is written from it (see css.ts in @kit/theme).
 *
 * A theme can also be "system", which follows the device's light or dark mode, or "custom": three
 * colors a person picks, from which every other token is worked out here.
 */

export type Scheme = 'dark' | 'light'

/** Surfaces, text, accent and danger. Each theme has its own. */
export const THEME_TOKENS = [
  'base',
  'panel',
  'raised',
  'pressed',
  'line',
  'ink',
  'dim',
  'faint',
  'on-ink',
  'ink-pressed',
  'accent',
  'on-accent',
  'bad',
  'bad-line',
  'bad-pressed',
  'scrim',
] as const

/** What a figure is. Set per scheme. Color is never the only sign of it: the text says so too. */
export const MONEY_TOKENS = ['positive', 'negative', 'scheduled', 'transfer', 'warn'] as const

export type ThemeToken = (typeof THEME_TOKENS)[number]
export type MoneyToken = (typeof MONEY_TOKENS)[number]
export type Tokens = Record<ThemeToken | MoneyToken, string>

export interface BuiltInTheme {
  id: string
  label: string
  scheme: Scheme
  tokens: Record<ThemeToken, string>
}

export const BUILT_IN_THEMES = themeData as readonly BuiltInTheme[]
export const SCHEMES: Record<Scheme, Record<MoneyToken, string>> = schemeData

/** What "system" means in each mode. */
export const SYSTEM_THEMES: Record<Scheme, string> = { dark: 'midnight', light: 'paper' }

export function builtInTheme(id: string): BuiltInTheme | undefined {
  return BUILT_IN_THEMES.find((t) => t.id === id)
}

export function systemTheme(scheme: Scheme): BuiltInTheme {
  const theme = builtInTheme(SYSTEM_THEMES[scheme])
  if (!theme) throw new Error(`themes.json has no "${SYSTEM_THEMES[scheme]}"`)
  return theme
}

/** Every token of a built-in theme, with its scheme's money colors. */
export const builtInTokens = (t: BuiltInTheme): Tokens => ({ ...t.tokens, ...SCHEMES[t.scheme] })

// ---------- custom themes ----------

/** Page background, text and accent, each #rrggbb. */
export interface CustomTheme {
  base: string
  ink: string
  accent: string
}

/** Body text needs 4.5:1 against the page (WCAG AA); the accent, used for marks and charts, 3:1. */
export const MIN_TEXT_CONTRAST = 4.5
export const MIN_ACCENT_CONTRAST = 3

/** How much of a money color is in its tint (the background of a chip or a row). */
export const TINT_PERCENT = 14

export interface ThemeCheck {
  ok: boolean
  /** The lowest contrast any text has, on any surface it appears on. */
  text: number
  /** The same for the accent. */
  accent: number
  problems: string[]
}

/**
 * Whether a custom theme can be read. It checks the colors the theme ends up with, not just the
 * three that were picked: cards are closer to the text color than the page is, and an amount can
 * sit on its own tint.
 */
export function checkCustomTheme(t: CustomTheme): ThemeCheck {
  const tokens = customTokens(t)
  const surfaces = [tokens.base, tokens.panel, tokens.raised]
  const lowest = (color: string, backgrounds: string[]) => Math.min(...backgrounds.map((bg) => contrast(color, bg)))
  const text = Math.min(
    ...[tokens.ink, tokens.dim].map((color) => lowest(color, surfaces)),
    ...[tokens.bad, ...MONEY_TOKENS.map((kind) => tokens[kind])].map((color) =>
      lowest(color, [...surfaces, ...surfaces.map((bg) => tintOf(color, bg))]),
    ),
  )
  const accent = lowest(tokens.accent, surfaces)
  const problems: string[] = []
  if (text < MIN_TEXT_CONTRAST)
    problems.push(
      `text is hard to read on that background (${ratio(text)}:1, needs ${MIN_TEXT_CONTRAST}:1).`,
    )
  if (accent < MIN_ACCENT_CONTRAST)
    problems.push(
      `the accent doesn't stand out from the background (${ratio(accent)}:1, needs ${MIN_ACCENT_CONTRAST}:1).`,
    )
  return { ok: problems.length === 0, text, accent, problems }
}

/** A contrast to show someone. Rounded down, so one that falls short never looks like enough. */
export const ratio = (contrast: number): string => (Math.floor(contrast * 10) / 10).toFixed(1)

/** A money color's tint, over a surface. */
const tintOf = (color: string, surface: string): string => mix(surface, color, TINT_PERCENT / 100)

/** Dark text on a lighter page is a light theme, whatever the page's own brightness. */
export const schemeOf = ({ base, ink }: Pick<CustomTheme, 'base' | 'ink'>): Scheme =>
  luminance(ink) < luminance(base) ? 'light' : 'dark'

/**
 * Every token for a custom theme, worked out from its three colors. The scheme's red and money
 * colors are picked for the built-in themes, so on a page they don't suit they move toward the
 * text color until they can be read. If even the text color can't be, checkCustomTheme says so.
 */
export function customTokens(t: CustomTheme): Tokens {
  const scheme = schemeOf(t)
  const toward = (n: number) => mix(t.base, t.ink, n)
  const raised = toward(0.11)
  const surfaces = [t.base, toward(0.06), raised]

  // Secondary text: 70% of the way to the text color, or further if that's not readable on cards.
  let dim = toward(0.7)
  for (let n = 0.75; n < 1 && contrast(dim, raised) < MIN_TEXT_CONTRAST; n += 0.05) dim = toward(n)
  if (contrast(dim, raised) < MIN_TEXT_CONTRAST) dim = t.ink

  const readable = (color: string): string => {
    for (let n = 0; n < 1; n += 0.1) {
      const c = mix(color, t.ink, n)
      const reads = (bg: string) => contrast(c, bg) >= MIN_TEXT_CONTRAST
      if (surfaces.every((s) => reads(s) && reads(tintOf(c, s)))) return c
    }
    return t.ink
  }

  const { tokens } = systemTheme(scheme)
  const money = SCHEMES[scheme]
  return {
    base: t.base,
    panel: toward(0.06),
    raised,
    pressed: toward(0.22),
    line: toward(0.2),
    ink: t.ink,
    dim,
    faint: toward(0.5),
    'on-ink': t.base,
    'ink-pressed': mix(t.ink, t.base, 0.2),
    accent: t.accent,
    'on-accent': textOn(t.accent),
    bad: readable(tokens.bad),
    'bad-line': tokens['bad-line'],
    'bad-pressed': tokens['bad-pressed'],
    scrim: tokens.scrim,
    positive: readable(money.positive),
    negative: readable(money.negative),
    scheduled: readable(money.scheduled),
    transfer: readable(money.transfer),
    warn: readable(money.warn),
  }
}

/** A starting point for the custom theme editor: a built-in theme's colors. */
export const customFrom = ({ tokens }: BuiltInTheme): CustomTheme => ({
  base: tokens.base,
  ink: tokens.ink,
  accent: tokens.accent,
})

// ---------- what a person has chosen ----------

export interface ThemeChoice {
  /** A built-in theme's id, "system" or "custom". */
  name: string
  /** Their own colors. Kept while another theme is in use, so they can come back to it. */
  custom?: CustomTheme
}

export const DEFAULT_CHOICE: ThemeChoice = { name: 'system' }

/** A saved choice, checked: anything unknown or unreadable becomes the default. */
export function parseChoice(value: unknown): ThemeChoice {
  if (typeof value !== 'object' || value === null) return DEFAULT_CHOICE
  const { name, custom } = value as { name?: unknown; custom?: Partial<CustomTheme> | null }
  const colors =
    custom && isHex(custom.base) && isHex(custom.ink) && isHex(custom.accent)
      ? { custom: { base: custom.base, ink: custom.ink, accent: custom.accent } }
      : {}
  const known =
    typeof name === 'string' &&
    (name === 'system' || builtInTheme(name) !== undefined || (name === 'custom' && 'custom' in colors))
  return { name: known ? name : DEFAULT_CHOICE.name, ...colors }
}
