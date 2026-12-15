import type { ReactNode } from 'react'

/** A screen: its title, in the page and in the browser's tab, then its content. */
export function Screen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-4">
      <title>{`${title} · budget guy`}</title>
      <h1 className="flex min-h-12 items-center text-2xl font-bold">{title}</h1>
      {children}
    </div>
  )
}

/** Stands where a screen's content will be. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-2xl border border-dashed border-line p-6 text-center text-dim">{children}</p>
}
