import { startTheme } from '@kit/theme'
import { configure, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { vi } from 'vitest'
import { BudgetProvider } from '../data/provider.tsx'
import type { Server } from '@kit/budget-core/data/server'
import { createRoutes } from '../routes.tsx'

configure({ asyncUtilTimeout: 8000 })
// A test that opens several screens needs more than Vitest's five seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 })

/** Opens the app at an address as someone who is signed in. Needs jsdom and fake-indexeddb. */
export async function openApp(person: { userId: string; server: Server }, path = '/') {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }))
  vi.stubGlobal('scrollTo', () => undefined)
  const save = vi.fn()
  const router = createMemoryRouter(createRoutes(startTheme({ load: () => null, save })), { initialEntries: [path] })
  render(
    <BudgetProvider userId={person.userId} server={person.server}>
      <RouterProvider router={router} />
    </BudgetProvider>,
  )
  await screen.findByRole('navigation', { name: 'main' })
  return { router, save }
}
