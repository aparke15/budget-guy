import { Button, cx, Field, Segmented, Sheet } from '@kit/ui'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { resolveChoice, type ThemeController } from './apply.ts'
import {
  BUILT_IN_THEMES,
  builtInTheme,
  checkCustomTheme,
  customFrom,
  customTokens,
  ratio,
  schemeOf,
  systemTheme,
  type BuiltInTheme,
  type CustomTheme,
  type Scheme,
  type ThemeChoice,
  type Tokens,
} from '@kit/palettes'

type SwatchColors = Pick<Tokens, 'base' | 'panel' | 'ink' | 'accent'>

/** A theme in miniature: the page, a card on it with text, and a bar of the accent. */
function Swatch({ base, panel, ink, accent }: SwatchColors) {
  return (
    <span
      aria-hidden
      className="flex h-7 w-12 shrink-0 items-stretch gap-[3px] rounded-md border border-line p-[3px]"
      style={{ background: base }}
    >
      <span
        className="flex flex-1 items-center justify-center rounded-[3px] text-[11px] leading-none font-bold"
        style={{ background: panel, color: ink }}
      >
        Aa
      </span>
      <span className="w-1.5 rounded-full" style={{ background: accent }} />
    </span>
  )
}

/** "system": half the dark default, half the light one. */
function SystemSwatch() {
  return (
    <span aria-hidden className="flex h-7 w-12 shrink-0 overflow-hidden rounded-md border border-line">
      {[systemTheme('dark'), systemTheme('light')].map(({ id, tokens }) => (
        <span
          key={id}
          className="flex flex-1 items-center justify-center gap-0.5 text-[11px] leading-none font-bold"
          style={{ background: tokens.base, color: tokens.ink }}
        >
          A<span className="h-2.5 w-1 rounded-full" style={{ background: tokens.accent }} />
        </span>
      ))}
    </span>
  )
}

const customSwatch = (custom: CustomTheme) => <Swatch {...customTokens(custom)} />

function describe(choice: ThemeChoice): { label: string; note: string; swatch: ReactNode } {
  if (choice.name === 'custom' && choice.custom)
    return { label: 'custom', note: 'your own colors', swatch: customSwatch(choice.custom) }
  const theme = builtInTheme(choice.name)
  if (theme) return { label: theme.label, note: theme.scheme, swatch: <Swatch {...theme.tokens} /> }
  return {
    label: 'system',
    note: 'follows this device',
    swatch: <SystemSwatch />,
  }
}

const schemeOfChoice = (choice: ThemeChoice): Scheme => {
  const shown = resolveChoice(choice)
  return 'custom' in shown ? schemeOf(shown.custom) : shown.builtIn.scheme
}

/** Where the editor starts: their own colors if they have some, or the theme on the page. */
function editorStart(choice: ThemeChoice): CustomTheme {
  const shown = resolveChoice(choice)
  return choice.custom ?? ('custom' in shown ? shown.custom : customFrom(shown.builtIn))
}

/** The app's colors: follow the device, a built-in theme, or three colors of your own. */
export function ThemePicker({ controller }: { controller: ThemeController }) {
  const choice = useSyncExternalStore(controller.subscribe, controller.get)
  const [open, setOpen] = useState<'list' | 'editor' | null>(null)
  const current = describe(choice)
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-label={`theme: ${current.label}. change it`}
        aria-haspopup="dialog"
        onClick={() => setOpen('list')}
        className="flex min-h-14 items-center gap-3 rounded-xl border border-line bg-panel px-3 text-left active:bg-pressed"
      >
        {current.swatch}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{current.label}</span>
          <span className="block truncate text-sm text-dim">{current.note}</span>
        </span>
        <span className="text-sm font-semibold text-dim">change</span>
      </button>
      {open === 'list' && (
        <ThemeSheet choice={choice} onPick={(name) => controller.set({ ...choice, name })} onClose={() => setOpen(null)} />
      )}
      {open === 'editor' ? (
        <CustomThemeEditor
          initial={editorStart(choice)}
          onCancel={() => setOpen(null)}
          onSave={(custom) => {
            controller.set({ name: 'custom', custom })
            setOpen(null)
          }}
        />
      ) : (
        <Button variant="ghost" size="sm" onClick={() => setOpen('editor')}>
          {choice.custom ? 'edit your own theme' : 'make your own theme'}
        </Button>
      )}
    </div>
  )
}

/**
 * Every theme, dark or light at a time (it opens on the kind in use). A pick applies at once, so
 * the page behind shows it; the sheet stays open to try another.
 */
function ThemeSheet({
  choice,
  onPick,
  onClose,
}: {
  choice: ThemeChoice
  onPick: (name: string) => void
  onClose: () => void
}) {
  const [scheme, setScheme] = useState<Scheme>(() => schemeOfChoice(choice))
  const count = (s: Scheme) => BUILT_IN_THEMES.filter((t) => t.scheme === s).length
  const row = (name: string, label: string, swatch: ReactNode) => (
    <button
      key={name}
      type="button"
      aria-label={`${label} theme`}
      aria-pressed={choice.name === name}
      onClick={() => onPick(name)}
      className={cx(
        'flex min-h-11 min-w-0 items-center gap-2 rounded-xl border pr-2 pl-1.5 text-left text-sm font-semibold active:bg-pressed',
        choice.name === name ? 'border-ink bg-raised' : 'border-line bg-base',
      )}
    >
      {swatch}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {choice.name === name && <span aria-hidden>✓</span>}
    </button>
  )
  return (
    <Sheet title="theme" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-1.5">
          {row('system', 'system', <SystemSwatch />)}
          {choice.custom && row('custom', 'custom', customSwatch(choice.custom))}
        </div>
        <Segmented<Scheme>
          label="show"
          value={scheme}
          onChange={setScheme}
          options={[
            { value: 'dark', label: `dark (${count('dark')})` },
            { value: 'light', label: `light (${count('light')})` },
          ]}
        />
        <div className="grid grid-cols-2 gap-1.5">
          {BUILT_IN_THEMES.filter((t) => t.scheme === scheme).map((t) =>
            row(t.id, t.label, <Swatch {...t.tokens} />),
          )}
        </div>
        <Button variant="primary" onClick={onClose}>
          done
        </Button>
      </div>
    </Sheet>
  )
}

const CUSTOM_COLORS = [
  ['base', 'background'],
  ['ink', 'text'],
  ['accent', 'accent'],
] as const

/** Three colors; every other token is worked out from them. Text and the accent must stay readable. */
function CustomThemeEditor({
  initial,
  onSave,
  onCancel,
}: {
  initial: CustomTheme
  onSave: (custom: CustomTheme) => void
  onCancel: () => void
}) {
  const [custom, setCustom] = useState(initial)
  const check = checkCustomTheme(custom)
  const startFrom = (theme: BuiltInTheme | undefined) => theme && setCustom(customFrom(theme))
  return (
    <section aria-label="your own theme" className="flex flex-col gap-3 rounded-2xl border border-line bg-panel p-3">
      <Field label="start from a theme">
        {(control) => (
          <select {...control} value="" onChange={(e) => startFrom(builtInTheme(e.target.value))}>
            <option value="" disabled>
              pick one…
            </option>
            {BUILT_IN_THEMES.map((t) => (
              <option key={t.id} value={t.id}>
                {t.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      {CUSTOM_COLORS.map(([key, label]) => (
        <label key={key} className="flex items-center gap-3">
          <input
            type="color"
            aria-label={label}
            value={custom[key]}
            onChange={(e) => setCustom({ ...custom, [key]: e.target.value })}
            className="h-11 w-14 shrink-0 rounded-lg border border-line bg-base"
          />
          <span className="flex-1 font-semibold">{label}</span>
          <span className="font-mono text-sm text-dim">{custom[key]}</span>
        </label>
      ))}
      <Preview tokens={customTokens(custom)} />
      <p className={cx('text-sm', check.ok ? 'text-dim' : 'font-semibold text-bad')} aria-live="polite">
        {check.ok
          ? `readable: text ${ratio(check.text)}:1 or better, accent ${ratio(check.accent)}:1 or better.`
          : check.problems.join(' ')}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="ghost" onClick={onCancel}>
          cancel
        </Button>
        <Button variant="primary" disabled={!check.ok} onClick={() => onSave(custom)}>
          use this theme
        </Button>
      </div>
    </section>
  )
}

/** What a theme that isn't on the page yet looks like: a card, secondary text, amounts, buttons. */
function Preview({ tokens }: { tokens: Tokens }) {
  const row = (label: string, amount: string, color: string) => (
    <div className="flex justify-between gap-2 text-sm">
      <span style={{ color: tokens.dim }}>{label}</span>
      <span className="font-semibold tabular-nums" style={{ color }}>
        {amount}
      </span>
    </div>
  )
  return (
    <div aria-hidden className="rounded-xl p-3" style={{ background: tokens.base }}>
      <div
        className="flex flex-col gap-1 rounded-lg p-3"
        style={{ background: tokens.panel, color: tokens.ink, border: `1px solid ${tokens.line}` }}
      >
        <div className="font-bold">preview</div>
        {row('money in', '+$120.00', tokens.positive)}
        {row('money out', '−$45.00', tokens.negative)}
        <div className="mt-1 flex gap-2 text-sm font-semibold">
          <span className="rounded-md px-2 py-1" style={{ background: tokens.ink, color: tokens['on-ink'] }}>
            button
          </span>
          <span className="rounded-md px-2 py-1" style={{ background: tokens.accent, color: tokens['on-accent'] }}>
            accent
          </span>
        </div>
      </div>
    </div>
  )
}
