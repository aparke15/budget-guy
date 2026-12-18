import { useSession } from '@kit/auth'
import type { ThemeController } from '@kit/theme'
import { useMemo, useState } from 'react'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { BudgetProvider } from '../data/provider.tsx'
import type { Server } from '@kit/budget-core/data/server'
import { createRoutes } from '../routes.tsx'

/**
 * The app itself, for inside the gate, with the budget of whoever is signed in. The router is made
 * when someone signs in, so each person gets one of their own, and the screens under it start fresh.
 */
export function SignedIn({ theme, serverFor }: { theme: ThemeController; serverFor: (userId: string) => Server }) {
  const { userId } = useSession()
  const server = useMemo(() => serverFor(userId), [serverFor, userId])
  const [router] = useState(() => createBrowserRouter(createRoutes(theme)))
  return (
    <BudgetProvider userId={userId} server={server}>
      <RouterProvider router={router} />
    </BudgetProvider>
  )
}
