import { cx } from './cx.ts'

/** A short row of choices, one at a time. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl border border-line bg-base p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cx(
            'min-h-11 flex-1 rounded-lg text-sm font-semibold',
            o.value === value ? 'bg-ink text-on-ink' : 'text-dim',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
