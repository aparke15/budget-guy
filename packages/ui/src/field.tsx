import { useId, type ReactNode } from 'react'
import { cx } from './cx.ts'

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
 * An error takes the place of the hint. `inline` puts a short control beside its label, for a list
 * of the same thing over and over.
 */
export function Field({
  label,
  hint,
  error,
  inline = false,
  children,
}: {
  label: string
  hint?: string
  error?: string
  inline?: boolean
  children: (control: ControlProps) => ReactNode
}) {
  const id = useId()
  const note = error ?? hint
  const control = children({
    id,
    className: inputClass,
    'aria-describedby': note ? `${id}-note` : undefined,
    'aria-invalid': error ? true : undefined,
  })
  return (
    <div className={inline ? 'grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-x-3' : 'flex flex-col gap-1'}>
      <label htmlFor={id} className={inline ? cx('font-semibold break-words', note && 'self-end') : 'text-sm font-semibold text-dim'}>
        {label}
      </label>
      {inline ? <div className={cx(note && 'row-span-2')}>{control}</div> : control}
      {note && (
        <p id={`${id}-note`} role={error ? 'alert' : undefined} className={cx('text-sm', error ? 'text-bad' : 'text-dim', inline && 'self-start')}>
          {note}
        </p>
      )}
    </div>
  )
}
