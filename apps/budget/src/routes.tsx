import type { ThemeController } from '@kit/theme'
import { Navigate, type RouteObject } from 'react-router'
import { Dashboard } from './screens/dashboard.tsx'
import { NotFound, ScreenError } from './screens/problems.tsx'
import { Shell } from './shell.tsx'

/**
 * Where the app that was here before had things. Its update reloads whatever page was open, so this
 * is where someone can land the first time they see this one.
 */
const MOVED = {
  transactions: '/accounts',
  budgets: '/plan',
  budget: '/plan',
  categories: '/more/categories',
  recurring: '/more/recurring',
  forecast: '/',
  settings: '/more',
}

/** The dashboard comes with the app; the other screens load when they're opened. */
export const createRoutes = (theme: ThemeController): RouteObject[] => [
  {
    Component: Shell,
    ErrorBoundary: ScreenError,
    HydrateFallback: () => null,
    children: [
      {
        // Inside the shell, so a screen that fails leaves the tabs working.
        ErrorBoundary: ScreenError,
        children: [
          { index: true, Component: Dashboard },
          { path: 'accounts', lazy: async () => ({ Component: (await import('./screens/accounts.tsx')).Accounts }) },
          { path: 'accounts/:accountId', lazy: async () => ({ Component: (await import('./screens/account.tsx')).Account }) },
          { path: 'accounts/:accountId/recurring', lazy: async () => ({ Component: (await import('./screens/account-recurring.tsx')).AccountRecurring }) },
          { path: 'plan/:month?', lazy: async () => ({ Component: (await import('./screens/plan.tsx')).Plan }) },
          {
            path: 'more',
            lazy: async () => {
              const { More } = await import('./screens/more.tsx')
              return { element: <More theme={theme} /> }
            },
          },
          { path: 'more/categories', lazy: async () => ({ Component: (await import('./screens/categories.tsx')).Categories }) },
          { path: 'more/recurring', lazy: async () => ({ Component: (await import('./screens/recurring.tsx')).Recurring }) },
          ...Object.entries(MOVED).map(([path, to]) => ({ path, element: <Navigate replace to={to} /> })),
          { path: '*', Component: NotFound },
        ],
      },
    ],
  },
]
