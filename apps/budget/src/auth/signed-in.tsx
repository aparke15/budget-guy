import type { ThemeController } from '@kit/theme'
import { useState } from 'react'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import { createRoutes } from '../routes.tsx'

/**
 * The app itself, for inside the gate. The router is made when someone signs in, so each person
 * gets one of their own, and the screens under it start fresh.
 */
export function SignedIn({ theme }: { theme: ThemeController }) {
  const [router] = useState(() => createBrowserRouter(createRoutes(theme)))
  return <RouterProvider router={router} />
}
