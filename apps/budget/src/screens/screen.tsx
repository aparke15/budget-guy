import type { ReactNode } from 'react'
import { Link } from 'react-router'

/**
 * A screen: its title, in the page and in the browser's tab, then its content. One that's opened
 * from another screen has a link `back` to it. `action` is the one thing done most from here.
 */
export function Screen({
  title,
  back,
  action,
  children,
}: {
  title: string
  back?: { to: string; label: string }
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-4">
      <title>{`${title} · budget guy`}</title>
      <div className="flex min-h-12 items-center gap-2">
        {back && (
          <Link to={back.to} aria-label={`back to ${back.label}`} className="-mr-2 -ml-3 flex size-11 shrink-0 items-center justify-center rounded-full text-3xl text-dim active:bg-raised">
            <span aria-hidden="true">‹</span>
          </Link>
        )}
        <h1 className="min-w-0 flex-1 text-2xl font-bold break-words">{title}</h1>
        {action}
      </div>
      {children}
    </div>
  )
}

/** A row that opens another screen. */
export function RowLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="flex min-h-14 items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 font-semibold active:bg-pressed">
      {children}
      <span aria-hidden="true" className="text-2xl text-dim">
        ›
      </span>
    </Link>
  )
}

/** Stands where a screen's content will be. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-line p-6 text-center text-dim">{children}</p>
}
