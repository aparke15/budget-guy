import {
  builtInTheme,
  customTokens,
  MONEY_TOKENS,
  parseChoice,
  schemeOf,
  systemTheme,
  THEME_TOKENS,
  type BuiltInTheme,
  type CustomTheme,
  type ThemeChoice,
} from '@kit/palettes'

/*
 * Puts a theme on the page. `data-theme` picks a built-in set of tokens from tokens.css; a custom
 * theme sets each token on the root element instead.
 */

const PREFERS_LIGHT = '(prefers-color-scheme: light)'

/** What a choice means on this device right now: their own colors, or a built-in theme. */
export function resolveChoice({ name, custom }: ThemeChoice): { custom: CustomTheme } | { builtIn: BuiltInTheme } {
  if (name === 'custom' && custom) return { custom }
  return { builtIn: builtInTheme(name) ?? systemTheme(matchMedia(PREFERS_LIGHT).matches ? 'light' : 'dark') }
}

export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement
  for (const token of [...THEME_TOKENS, ...MONEY_TOKENS]) root.style.removeProperty(`--color-${token}`)
  const shown = resolveChoice(choice)
  let base: string
  if ('custom' in shown) {
    for (const [token, value] of Object.entries(customTokens(shown.custom)))
      root.style.setProperty(`--color-${token}`, value)
    root.dataset['theme'] = 'custom'
    root.dataset['scheme'] = schemeOf(shown.custom)
    base = shown.custom.base
  } else {
    root.dataset['theme'] = shown.builtIn.id
    root.dataset['scheme'] = shown.builtIn.scheme
    base = shown.builtIn.tokens.base
  }
  // The browser's own chrome (address bar, status bar) follows the page.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', base)
}

/** Where a person's choice is kept. */
export interface ThemeStore {
  /** Whatever was saved, unchecked, or nothing. */
  load(): unknown
  save(choice: ThemeChoice): void
}

/** Keeps the choice on this device only. */
export function localThemeStore(key = 'theme'): ThemeStore {
  return {
    load() {
      try {
        return JSON.parse(localStorage.getItem(key) ?? 'null')
      } catch {
        return null
      }
    },
    save(choice) {
      try {
        localStorage.setItem(key, JSON.stringify(choice))
      } catch {
        // Storage is off or full: the choice lasts until the app closes.
      }
    },
  }
}

export interface ThemeController {
  get(): ThemeChoice
  set(choice: ThemeChoice): void
  subscribe(listener: () => void): () => void
}

/**
 * Puts the saved theme on the page and keeps it there. Call it before the first render, so the
 * app never shows in the wrong colors. Until it's called, the page follows the device.
 */
export function startTheme(store: ThemeStore): ThemeController {
  let choice = parseChoice(store.load())
  const listeners = new Set<() => void>()
  applyTheme(choice)
  matchMedia(PREFERS_LIGHT).addEventListener('change', () => {
    if (choice.name === 'system') applyTheme(choice)
  })
  return {
    get: () => choice,
    set(next) {
      choice = next
      applyTheme(next)
      store.save(next)
      listeners.forEach((l) => l())
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
