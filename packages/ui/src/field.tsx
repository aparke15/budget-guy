import { useId, type ReactNode } from 'react'

// A field with an error keeps its red border while focused, so it gets a ring to show the focus.
export const inputClass =
  'min-h-12 w-full min-w-0 rounded-xl border border-line bg-base px-3 text-ink outline-none focus:border-ink aria-invalid:border-bad aria-invalid:focus:ring-2 aria-invalid:focus:ring-bad'

/** What the control inside a field needs, so its label, hint and error are read out with it. */
export interface ControlProps {
  id: string
  className: string
  'aria-describedby': string | undefined
  'aria-invalid': true | undefined
}

/**
 * A labelled control: `<Field label="name">{(control) => <input {...control} />}</Field>`.
 * An error takes the place of the hint.
 */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: string
  error?: string
  children: (control: ControlProps) => ReactNode
}) {
  const id = useId()
  const note = error ?? hint
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-semibold text-dim">
        {label}
      </label>
      {children({
        id,
        className: inputClass,
        'aria-describedby': note ? `${id}-note` : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {note && (
        <p id={`${id}-note`} role={error ? 'alert' : undefined} className={error ? 'text-sm text-bad' : 'text-sm text-dim'}>
          {note}
        </p>
      )}
    </div>
  )
}
