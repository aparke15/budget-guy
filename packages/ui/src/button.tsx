import type { ButtonHTMLAttributes } from 'react'
import { cx } from './cx.ts'

const VARIANTS = {
  primary: 'bg-ink text-on-ink active:bg-ink-pressed',
  accent: 'bg-accent text-on-accent active:brightness-90',
  secondary: 'border border-line bg-raised text-ink active:bg-pressed',
  ghost: 'text-ink active:bg-raised',
  danger: 'border border-bad-line bg-raised text-bad active:bg-bad-pressed',
}

const SIZES = {
  sm: 'min-h-11 px-3 text-sm',
  // Not text-base: the theme has a color called base, so that would set the text color too.
  md: 'min-h-12 px-4 text-[1rem]/6',
  lg: 'min-h-16 px-5 text-xl',
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof VARIANTS
  size?: keyof typeof SIZES
}

/** A button. It doesn't submit the form it's in unless given `type="submit"`. */
export function Button({ variant = 'secondary', size = 'md', type = 'button', className, ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cx('rounded-xl font-semibold disabled:opacity-40', VARIANTS[variant], SIZES[size], className)}
      {...rest}
    />
  )
}
