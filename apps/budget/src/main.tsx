import { reloadOnChunkError, watchForUpdates } from '@kit/platform/client'
import { localThemeStore, startTheme } from '@kit/theme'
import { pinToast } from '@kit/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter } from 'react-router'
import { RouterProvider } from 'react-router/dom'
import './index.css'
import { createRoutes } from './routes.tsx'

// Before the first render, so the app itself never shows in the wrong colors. The empty page before
// this script runs follows the device.
const theme = startTheme(localThemeStore())

watchForUpdates((accept) => pinToast('a new version is ready.', { label: 'reload', run: accept }))
reloadOnChunkError({
  onHeld: (reload) => pinToast("part of the app didn't load.", { label: 'reload', run: reload }),
})

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(
  <StrictMode>
    <RouterProvider router={createBrowserRouter(createRoutes(theme))} />
  </StrictMode>,
)
