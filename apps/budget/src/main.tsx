import { reloadOnChunkError, watchForUpdates } from '@kit/platform/client'
import { localThemeStore, startTheme } from '@kit/theme'
import { pinToast } from '@kit/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Gate } from './auth/gate.tsx'
import { NotLoaded } from './auth/not-loaded.tsx'
import { deviceData } from '@kit/budget-core/web/platform'
import './index.css'
import { Later } from './later.tsx'
import { auth, googleClientId, turnstileSiteKey } from './supabase.ts'

// Before the first render, so the app itself never shows in the wrong colors. The empty page before
// this script runs follows the device.
const theme = startTheme(localThemeStore())

// Also before the first render: someone already signed in on this device goes straight in.
auth?.start(deviceData)

watchForUpdates((accept) => pinToast('a new version is ready.', { label: 'reload', run: accept }))
reloadOnChunkError({
  onHeld: (reload) => pinToast("part of the app didn't load.", { label: 'reload', run: reload }),
})

/**
 * Everything behind the sign-in screen, which is most of the code. The `catch` is apart from the
 * import, or Vite would take it for part of it and never report that the import failed.
 */
async function loadApp() {
  const { App } = await import('./app.tsx')
  return App
}
// It's asked for right away, but the sign-in screen doesn't wait for it: on a new device, that's the
// first thing anyone sees.
const app = loadApp().catch(() => NotLoaded)

const root = document.getElementById('root')
if (!root) throw new Error('index.html has no #root')
createRoot(root).render(
  <StrictMode>
    <Gate auth={auth} theme={theme} googleClientId={googleClientId} turnstileSiteKey={turnstileSiteKey}>
      <Later component={app} props={{ theme }} />
    </Gate>
  </StrictMode>,
)
