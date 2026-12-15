import type { ComponentType, ReactNode } from 'react'
import { cx } from './cx.ts'

export interface NavTab {
  to: string
  label: string
  icon: ReactNode
  current: boolean
}

/** The props the app's router link needs to accept. React Router's `Link` does. */
export interface NavLinkProps {
  to: string
  className?: string
  'aria-current'?: 'page'
  children: ReactNode
}

/** Tab bar along the bottom, with one action in the middle of the tabs. */
export function BottomNav({
  tabs,
  action,
  link: Link,
}: {
  tabs: readonly NavTab[]
  action: { label: string; icon: ReactNode; onSelect: () => void }
  link: ComponentType<NavLinkProps>
}) {
  const middle = Math.ceil(tabs.length / 2)
  const tab = (t: NavTab) => (
    <Link
      key={t.to}
      to={t.to}
      aria-current={t.current ? 'page' : undefined}
      className={cx(
        'flex h-(--bottom-nav-height) flex-1 flex-col items-center justify-center gap-1 text-xs',
        t.current ? 'font-bold text-ink' : 'font-medium text-dim',
      )}
    >
      {t.icon}
      {t.label}
    </Link>
  )
  return (
    <nav
      aria-label="main"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-base pb-[env(safe-area-inset-bottom)]"
    >
      <div className="mx-auto flex max-w-md items-center px-1">
        {tabs.slice(0, middle).map(tab)}
        <div className="flex flex-1 justify-center">
          <button
            type="button"
            aria-label={action.label}
            aria-haspopup="dialog"
            onClick={action.onSelect}
            className="flex size-13 items-center justify-center rounded-full bg-accent text-on-accent active:brightness-90"
          >
            {action.icon}
          </button>
        </div>
        {tabs.slice(middle).map(tab)}
      </div>
    </nav>
  )
}
