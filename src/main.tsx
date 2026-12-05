import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { RouterProvider } from 'react-router-dom'
import { router } from './app/router'
import { captureAuthRedirectError } from './app/auth-redirect'
import { loadOrCreatePersistedState } from './app/storage'
import { initializeAppStore } from './app/store'
import { initializeSupabaseAuth } from './app/supabase'
import { ensureLocalSnapshotInfo } from './app/sync'
import { startAutoSync } from './app/sync-engine'
import { applyTheme, getPreferredTheme } from './app/theme'
import { requestPersistentStorage } from './app/pwa/persistent-storage'

applyTheme(getPreferredTheme())
captureAuthRedirectError()
initializeSupabaseAuth()
const initialPersistedState = loadOrCreatePersistedState()
ensureLocalSnapshotInfo(initialPersistedState)
initializeAppStore(initialPersistedState)
void requestPersistentStorage()
startAutoSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
