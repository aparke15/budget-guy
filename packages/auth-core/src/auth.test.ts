import { afterEach, expect, it, vi } from 'vitest'
import { createAuth, type AuthOptions, type DeviceData } from './auth.ts'
import { memoryStore, sessionKey, type KeyValueStore } from './session-store.ts'
import { createSupabase } from './supabase.ts'
import { FAKE_ANON_KEY, FAKE_SESSION_KEY, FAKE_URL, fakeServer } from './testing/fake-server.ts'

/*
 * The sign-in with nothing of a browser around it, the way a phone runs it: Node has no page, no
 * address and no tabs. The web's screens test the rest, in @kit/auth.
 */

const ANN = 'ann@example.test'
const stops: (() => void)[] = []
afterEach(() => stops.splice(0).forEach((stop) => stop()))

function open(options: Partial<AuthOptions> & { store?: KeyValueStore; unsaved?: number | Error } = {}) {
  const server = fakeServer()
  const store = options.store ?? memoryStore()
  const key = sessionKey(FAKE_URL)
  const client = createSupabase(FAKE_URL, FAKE_ANON_KEY, {
    storage: store,
    storageKey: key,
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    fetch: server.fetch,
  })
  const device: DeviceData & { cleared: number } = {
    cleared: 0,
    unsavedChanges: async () => {
      if (options.unsaved instanceof Error) throw options.unsaved
      return options.unsaved ?? 0
    },
    clear: async () => void device.cleared++,
  }
  const reload = vi.fn()
  const auth = createAuth({ client, store, sessionKey: key, reload, ...options })
  stops.push(auth.start(device))
  const status = () => auth.getState().status
  return { server, store, auth, device, reload, status }
}

it('names the key the way the client does', () => {
  expect(sessionKey(FAKE_URL)).toBe(FAKE_SESSION_KEY)
})

it('signs in with an emailed code, and out again, clearing the device each way', async () => {
  const { auth, device, server, store, status } = open()
  await vi.waitFor(() => expect(status()).toBe('signedOut'))

  expect(await auth.sendCode(` ${ANN} `)).toEqual({ ok: true })
  // Nowhere for a sign-in link to come back to, so the project's own setting says.
  expect(server.requests.at(-1)).toBe('POST /auth/v1/otp')
  expect(await auth.verifyCode(ANN, 'wrong')).toMatchObject({ ok: false })
  expect(await auth.verifyCode(ANN, server.code)).toEqual({ ok: true })
  await vi.waitFor(() => expect(auth.getState()).toMatchObject({ status: 'signedIn', session: { email: ANN } }))
  // Cleared before anyone new goes in.
  expect(device.cleared).toBe(1)

  expect(await auth.signOut()).toEqual({ ok: true })
  expect(status()).toBe('signedOut')
  expect(device.cleared).toBe(2)
  expect(store.getItem(FAKE_SESSION_KEY)).toBeNull()
})

it('opens straight into the app on a device that is signed in, with no request', async () => {
  const first = open()
  await first.auth.sendCode(ANN)
  await first.auth.verifyCode(ANN, first.server.code)
  await vi.waitFor(() => expect(first.status()).toBe('signedIn'))

  // The app, opened again on the same store, with no connection.
  const again = open({ store: first.store })
  again.server.offline = true
  expect(again.auth.getState()).toMatchObject({ status: 'signedIn', session: { email: ANN } })
  expect(again.device.cleared).toBe(0)
})

it('looks again when it is told the store may have changed, one step at a time', async () => {
  let look = () => undefined as void
  const turns: string[] = []
  const { auth, store, status } = open({
    watch: (heard) => {
      look = heard
      return () => undefined
    },
    alone: async (name, step) => {
      turns.push(name)
      return step()
    },
  })
  await auth.sendCode(ANN)
  await auth.verifyCode(ANN, '123456')
  await vi.waitFor(() => expect(status()).toBe('signedIn'))
  expect(new Set(turns)).toEqual(new Set([`${FAKE_SESSION_KEY}-device`]))

  // Something else took the session away.
  store.removeItem(FAKE_SESSION_KEY)
  look()
  await vi.waitFor(() => expect(auth.getState()).toMatchObject({ status: 'signedOut', notice: expect.stringContaining('signed out') }))
})

it("keeps a signed-out person's unsaved changes for them", async () => {
  let look = () => undefined as void
  const { auth, store, device, status } = open({
    unsaved: 2,
    watch: (heard) => {
      look = heard
      return () => undefined
    },
  })
  await auth.sendCode(ANN)
  await auth.verifyCode(ANN, '123456')
  await vi.waitFor(() => expect(status()).toBe('signedIn'))
  const cleared = device.cleared

  store.removeItem(FAKE_SESSION_KEY)
  look()
  await vi.waitFor(() => expect(auth.getState()).toMatchObject({ status: 'signedOut', held: { email: ANN, count: 2 } }))
  expect(device.cleared).toBe(cleared)

  expect(await auth.discardHeld()).toEqual({ ok: true })
  expect(device.cleared).toBe(cleared + 1)
})

it("keeps the changes when it can't count them, and says it can't tell before someone else signs in", async () => {
  let look = () => undefined as void
  const { auth, store, device, server, status } = open({
    unsaved: new Error('the database is blocked'),
    watch: (heard) => {
      look = heard
      return () => undefined
    },
  })
  await auth.sendCode(ANN)
  await auth.verifyCode(ANN, server.code)
  await vi.waitFor(() => expect(status()).toBe('signedIn'))
  const cleared = device.cleared

  // The session runs out while the device's storage can't be read.
  store.removeItem(FAKE_SESSION_KEY)
  look()
  await vi.waitFor(() => expect(auth.getState()).toMatchObject({ status: 'signedOut', held: { email: ANN, count: null } }))
  expect(device.cleared).toBe(cleared)

  expect(await auth.discardHeld()).toEqual({ ok: true })
  expect(device.cleared).toBe(cleared + 1)
  expect(auth.getState()).toEqual({ status: 'signedOut' })
})

it("can't leave for google's page where there is nowhere to leave from", async () => {
  const { auth } = open()
  expect(await auth.signInWithGoogleRedirect()).toMatchObject({ ok: false })
})
