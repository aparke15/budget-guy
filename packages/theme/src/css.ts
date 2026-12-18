import {
  BUILT_IN_THEMES,
  MONEY_TOKENS,
  SCHEMES,
  systemTheme,
  THEME_TOKENS,
  TINT_PERCENT,
  type BuiltInTheme,
  type Scheme,
} from '@kit/palettes'

const block = (selector: string, lines: string[], indent = '') =>
  [`${indent}${selector} {`, ...lines.map((l) => `${indent}  ${l}`), `${indent}}`].join('\n')

const themeLines = (t: BuiltInTheme) => THEME_TOKENS.map((k) => `--color-${k}: ${t.tokens[k]};`)
const moneyLines = (s: Scheme) => MONEY_TOKENS.map((k) => `--color-${k}: ${SCHEMES[s][k]};`)

/**
 * The text of tokens.css. Run `pnpm --filter @kit/theme tokens` after changing the JSON; a test
 * fails while the file and the JSON disagree.
 */
export function tokensCss(): string {
  const dark = systemTheme('dark')
  const light = systemTheme('light')
  return `${[
    `/*
 * Written by \`pnpm --filter @kit/theme tokens\` from themes.json and schemes.json. Change those, not this.
 *
 * A theme is a set of values for these tokens. Tailwind's own colors are switched off, so anything
 * that isn't a token (bg-black, text-red-500) does nothing, and every theme works everywhere.
 */`,
    `/* Tailwind skips node_modules, which is where an app finds this package and its picker. */
@source './';`,
    block('@theme static', [
      '--color-*: initial;',
      ...themeLines(dark),
      ...moneyLines('dark'),
      ...MONEY_TOKENS.map(
        (k) => `--color-${k}-tint: color-mix(in srgb, var(--color-${k}) ${TINT_PERCENT}%, transparent);`,
      ),
    ]),
    block(':root', ['color-scheme: dark;']),
    block(":root[data-scheme='light']", ['color-scheme: light;', ...moneyLines('light')]),
    `/* Before the app's script has run, follow the device. */
@media (prefers-color-scheme: light) {
${block(':root:not([data-theme])', ['color-scheme: light;', ...themeLines(light), ...moneyLines('light')], '  ')}
}`,
    ...BUILT_IN_THEMES.filter((t) => t !== dark).map((t) => block(`:root[data-theme='${t.id}']`, themeLines(t))),
  ].join('\n\n')}\n`
}
