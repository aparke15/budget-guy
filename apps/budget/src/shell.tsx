import { BottomNav, Toaster } from '@kit/ui'
import { useState } from 'react'
import { Link, Outlet, ScrollRestoration, useLocation } from 'react-router'
import { ChangesStatus } from './changes.tsx'
import { useOfflineCopies } from '@kit/budget-core/data/hooks'
import { Icon, type IconName } from './icon.tsx'
import { QuickAdd } from './quick-add.tsx'

const TABS: { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'dashboard', icon: 'dashboard' },
  { to: '/accounts', label: 'accounts', icon: 'accounts' },
  { to: '/plan', label: 'plan', icon: 'plan' },
  { to: '/more', label: 'more', icon: 'more' },
]

const isUnder = (pathname: string, to: string) => pathname === to || (to !== '/' && pathname.startsWith(`${to}/`))

/** What stays put around every screen: the tabs, quick add and toasts. */
export function Shell() {
  const { pathname } = useLocation()
  const [adding, setAdding] = useState(false)
  useOfflineCopies()
  return (
    <>
      <main className="mx-auto min-h-dvh max-w-md px-4 pt-[max(env(safe-area-inset-top),0.75rem)] pb-[calc(var(--bottom-nav-height)+env(safe-area-inset-bottom)+2rem)]">
        <ChangesStatus />
        <Outlet />
      </main>
      {adding && <QuickAdd onClose={() => setAdding(false)} />}
      <Toaster />
      <BottomNav
        link={Link}
        tabs={TABS.map(({ icon, ...tab }) => ({
          ...tab,
          icon: <Icon name={icon} />,
          current: isUnder(pathname, tab.to),
        }))}
        action={{ label: 'add transaction', icon: <Icon name="add" />, onSelect: () => setAdding(true) }}
      />
      <ScrollRestoration />
    </>
  )
}
