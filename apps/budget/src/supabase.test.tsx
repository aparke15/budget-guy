// @vitest-environment jsdom
import { FAKE_ANON_KEY, FAKE_URL } from '@kit/auth/testing'
import { startTheme } from '@kit/theme'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { emptyServer } from '@kit/budget-core/data/empty-server'

/* What a build's settings turn into. Each test loads the module afresh, as a new build would. */

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('opens without any settings and says sign-in is not set up', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
  const settings = await import('./supabase.ts')
  expect(settings.auth).toBeNull()
  expect(settings.supabase).toBeNull()

  const { Gate } = await import('./auth/gate.tsx')
  const { SignedIn } = await import('./auth/signed-in.tsx')
  const theme = startTheme({ load: () => null, save: () => undefined })
  render(
    <Gate auth={settings.auth} theme={theme} googleClientId={settings.googleClientId}>
      <SignedIn theme={theme} serverFor={emptyServer} />
    </Gate>,
  )
  expect(screen.getByRole('heading', { level: 1, name: 'budget guy' })).toBeTruthy()
  expect(document.body.textContent).toContain("sign-in isn't set up in this build")
  expect(screen.queryByRole('navigation', { name: 'main' })).toBeNull()
  expect(screen.queryByLabelText('email')).toBeNull()
})

it('has no sign-in with only one of the two', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', FAKE_URL)
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', '')
  expect((await import('./supabase.ts')).auth).toBeNull()
})

it('makes a connection when the build has both, and reads the optional keys', async () => {
  vi.stubEnv('VITE_SUPABASE_URL', ` ${FAKE_URL} `)
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', FAKE_ANON_KEY)
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '  ')
  vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-key')
  const settings = await import('./supabase.ts')
  expect(settings.auth?.getState().status).toBe('loading')
  expect(settings.googleClientId).toBeUndefined()
  expect(settings.turnstileSiteKey).toBe('site-key')
  await settings.supabase?.auth.stopAutoRefresh()
})
