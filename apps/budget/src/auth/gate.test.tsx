// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { connect, type DeviceData } from '@kit/auth'
import { FAKE_ANON_KEY, FAKE_SESSION_KEY, FAKE_URL, fakeServer } from '@kit/auth/testing'
import { startTheme } from '@kit/theme'
import { cleanup, configure, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { deviceData } from '@kit/budget-core/web/platform'
import { emptyServer } from '@kit/budget-core/data/empty-server'
import { Gate } from './gate.tsx'
import { SignedIn } from './signed-in.tsx'

/* The whole app behind its gate, with the real client against a stand-in for the server. */

// Screens load when they're first opened, which takes over a second on a busy machine.
configure({ asyncUtilTimeout: 8000 })
vi.setConfig({ testTimeout: 30_000 })

const ANN = 'ann@example.test'
let stop: (() => Promise<void>) | undefined

beforeEach(() => {
  const held = new Map<string, string>()
  // Node's own localStorage shadows jsdom's and does nothing.
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => held.get(key) ?? null,
    setItem: (key: string, value: string) => void held.set(key, value),
    removeItem: (key: string) => void held.delete(key),
    keys: () => [...held.keys()],
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }))
  vi.stubGlobal('scrollTo', () => undefined)
  history.replaceState(null, '', '/')
})

afterEach(async () => {
  cleanup()
  await stop?.()
  stop = undefined
  vi.unstubAllGlobals()
})

const storedKeys = () => (localStorage as unknown as { keys(): string[] }).keys()

function open(device: DeviceData = deviceData) {
  const server = fakeServer()
  const connection = connect({ url: FAKE_URL, anonKey: FAKE_ANON_KEY, fetch: server.fetch })
  if (!connection) throw new Error('no connection')
  const stopAuth = connection.auth.start(device)
  stop = async () => {
    stopAuth()
    await connection.supabase.auth.stopAutoRefresh()
  }
  const theme = startTheme({ load: () => ({ name: 'forest' }), save: (choice) => localStorage.setItem('theme', JSON.stringify(choice)) })
  theme.set({ name: 'forest' })
  render(
    <Gate auth={connection.auth} theme={theme}>
      <SignedIn theme={theme} serverFor={emptyServer} />
    </Gate>,
  )
  return server
}

async function signIn(server: ReturnType<typeof fakeServer>) {
  fireEvent.change(await screen.findByLabelText('email'), { target: { value: ANN } })
  fireEvent.click(screen.getByRole('button', { name: 'email me a code' }))
  fireEvent.change(await screen.findByLabelText('code from the email'), { target: { value: server.code } })
  fireEvent.click(screen.getByRole('button', { name: 'sign in' }))
  await screen.findByRole('heading', { level: 1, name: 'dashboard' })
}

it('shows nothing of the app until someone signs in', async () => {
  const server = open()
  expect(await screen.findByRole('heading', { level: 1, name: 'budget guy' })).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'main' })).toBeNull()
  expect(screen.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe('/privacy')
  // Neither Google nor the check is there unless the build was given its key.
  expect(screen.queryByRole('button', { name: /google/i })).toBeNull()
  expect(document.head.querySelector('script')).toBeNull()

  await signIn(server)
  expect(screen.getByRole('navigation', { name: 'main' })).toBeTruthy()
})

it('says who is signed in under more, and signs out from there', async () => {
  const server = open()
  await signIn(server)
  fireEvent.click(within(screen.getByRole('navigation', { name: 'main' })).getByRole('link', { name: 'more' }))
  const account = await screen.findByRole('region', { name: 'account' })
  expect(account.textContent).toContain(`signed in as ${ANN}`)
  expect(within(account).getByRole('button', { name: 'delete account' })).toBeTruthy()
  expect(storedKeys()).toContain(FAKE_SESSION_KEY)
  expect(await indexedDB.databases()).toHaveLength(1)

  fireEvent.click(within(account).getByRole('button', { name: 'sign out' }))
  expect(await screen.findByRole('button', { name: 'email me a code' })).toBeTruthy()
  expect(screen.queryByRole('navigation', { name: 'main' })).toBeNull()
  // Nothing of theirs is left on the device. The theme they picked may stay.
  expect(storedKeys()).toEqual(['theme'])
  expect(await indexedDB.databases()).toEqual([])
})

it('asks before signing out over changes the data layer has not saved', async () => {
  const cleared = vi.fn(() => Promise.resolve())
  const server = open({ unsavedChanges: () => Promise.resolve(2), clear: cleared })
  await signIn(server)
  cleared.mockClear()
  fireEvent.click(within(screen.getByRole('navigation', { name: 'main' })).getByRole('link', { name: 'more' }))
  fireEvent.click(await screen.findByRole('button', { name: 'sign out' }))
  const dialog = await screen.findByRole('dialog', { name: 'sign out and lose changes?' })
  expect(dialog.textContent).toContain("2 changes haven't been saved yet.")
  expect(cleared).not.toHaveBeenCalled()
})
