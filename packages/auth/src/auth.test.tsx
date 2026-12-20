// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Account } from './account.tsx'
import type { DeviceData } from '@kit/auth-core'
import { connect, type Connection } from './client.ts'
import { AuthGate } from './gate.tsx'
import type { SignInOptions } from './sign-in.tsx'
import { useSession } from './signed-in.ts'
import { FAKE_ANON_KEY, FAKE_SESSION_KEY, FAKE_URL, fakeServer, type FakeServer } from './testing/fake-server.ts'

/*
 * The real supabase-js client and the real screens, against a stand-in for the server. A "tab" is
 * one connection: tabs share localStorage, as they do in a browser.
 */

const ANN = 'ann@example.test'
const BEN = 'ben@example.test'
const OWNER_KEY = `${FAKE_SESSION_KEY}-device-owner`

let server: FakeServer
let tabs: { connection: Connection; stop: () => void }[]

interface FakeDevice extends DeviceData {
  unsaved: number
  cleared: number
}

/** What an app keeps on the device: a cache it writes when it opens, and changes waiting to save. */
function fakeDevice(unsaved = 0): FakeDevice {
  const device: FakeDevice = {
    unsaved,
    cleared: 0,
    unsavedChanges: async () => device.unsaved,
    async clear() {
      localStorage.removeItem('app-cache')
      localStorage.removeItem('app-outbox')
      device.unsaved = 0
      device.cleared++
    },
  }
  return device
}

/** Node has a localStorage of its own that shadows jsdom's and does nothing. This one is the tabs'. */
function memoryStorage(): Storage {
  const held = new Map<string, string>()
  return {
    get length() {
      return held.size
    },
    key: (index) => [...held.keys()][index] ?? null,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, String(value)),
    removeItem: (key) => void held.delete(key),
    clear: () => held.clear(),
  }
}

function App() {
  const session = useSession()
  // As the data layer will: keep what it fetched for this person on the device.
  localStorage.setItem('app-cache', `the budget of ${session.userId}`)
  return (
    <>
      <p>the app, for {session.email}</p>
      <Account />
    </>
  )
}

function openTab(device: FakeDevice = fakeDevice()) {
  const navigate = vi.fn<(url: string) => void>()
  const reload = vi.fn<() => void>()
  const connection = connect({ url: FAKE_URL, anonKey: FAKE_ANON_KEY, fetch: server.fetch, navigate, reload })
  if (!connection) throw new Error('no connection')
  const stop = connection.auth.start(device)
  tabs.push({ connection, stop })
  return { ...connection, navigate, reload, device }
}

function openApp(device: FakeDevice = fakeDevice(), options: Partial<SignInOptions> = {}) {
  const tab = openTab(device)
  const view = render(
    <AuthGate auth={tab.auth} appName="budget guy" scheme="dark" privacyHref="/privacy" {...options}>
      <App />
    </AuthGate>,
  )
  return { ...tab, view }
}

/** Closes every tab, as when the app is shut. What's in storage stays. */
async function closeTabs() {
  cleanup()
  for (const { connection, stop } of tabs) {
    stop()
    await connection.supabase.auth.stopAutoRefresh()
  }
  tabs = []
}

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } })
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
const inApp = (email = ANN) => screen.findByText(`the app, for ${email}`)
const onSignIn = () => screen.findByRole('button', { name: 'email me a code' })

async function signInWithCode(email = ANN) {
  await onSignIn()
  type('email', email)
  press('email me a code')
  type(await screen.findByLabelText('code from the email').then(() => 'code from the email'), server.code)
  press('sign in')
  await inApp(email)
}

/** Everything left in the browser's storage, less the theme, which may stay. */
const leftInStorage = () =>
  Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter((key) => key !== 'theme')

beforeEach(() => {
  server = fakeServer()
  tabs = []
  vi.stubGlobal('localStorage', memoryStorage())
  localStorage.setItem('theme', '{"name":"forest"}')
  history.replaceState(null, '', '/')
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

afterEach(async () => {
  await closeTabs()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete window.google
  delete window.turnstile
  document.head.querySelectorAll('script').forEach((script) => script.remove())
})

describe('signing in with a code from an email', () => {
  it('opens the app with who signed in', async () => {
    openApp()
    await onSignIn()
    type('email', `  ${ANN} `)
    press('email me a code')

    const code = await screen.findByLabelText('code from the email')
    // The cursor moves there a moment after the field appears, not in the same instant.
    await waitFor(() => expect(document.activeElement).toBe(code))
    // What lets an iPhone offer the code straight from the email.
    expect(code.getAttribute('autocomplete')).toBe('one-time-code')
    expect(code.getAttribute('inputmode')).toBe('numeric')
    expect(screen.getByRole('status').textContent).toBe(`a code is on its way to ${ANN}.`)
    // A link in the same email comes back to this app, and can only be used by this browser.
    expect(server.lastBody('/auth/v1/otp')).toMatchObject({ email: ANN, code_challenge_method: 's256' })
    expect(server.requests).toContain(`POST /auth/v1/otp?redirect_to=${encodeURIComponent(`${location.origin}/`)}`)

    type('code from the email', '12 34-56')
    press('sign in')
    await inApp()
    expect(screen.getByRole('region', { name: 'account' }).textContent).toContain(`signed in as ${ANN}`)
  })

  it('says so when the code is wrong or has expired, and lets them try again', async () => {
    openApp()
    await onSignIn()
    type('email', ANN)
    press('email me a code')
    type(await screen.findByLabelText('code from the email').then(() => 'code from the email'), '000000')
    press('sign in')

    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('that code is wrong or has expired. check it, or ask for a new one.')
    const code = screen.getByLabelText('code from the email')
    expect(code.getAttribute('aria-invalid')).toBe('true')
    expect(code.getAttribute('aria-describedby')).toBe(alert.id)

    server.code = '654321'
    press('send a new code')
    await waitFor(() => {
      expect(server.requests.filter((r) => r.includes('/otp'))).toHaveLength(2)
      expect((screen.getByRole('button', { name: 'sign in' }) as HTMLButtonElement).disabled).toBe(false)
    })
    expect(screen.queryByRole('alert')).toBeNull()
    type('code from the email', '654321')
    press('sign in')
    await inApp()
  })

  it("doesn't send anything for an address that can't be one", async () => {
    openApp()
    await onSignIn()
    type('email', 'ann')
    press('email me a code')
    expect((await screen.findByRole('alert')).textContent).toBe("that email address doesn't look right.")
    expect(server.requests.filter((r) => r.includes('/otp'))).toEqual([])
  })

  it('says when the server could not be reached', async () => {
    openApp()
    await onSignIn()
    server.offline = true
    type('email', ANN)
    press('email me a code')
    expect((await screen.findByRole('alert')).textContent).toBe(
      "couldn't reach the server. check your connection and try again.",
    )
  })

  it('works from the keyboard: enter sends the code and signs in', async () => {
    openApp()
    await onSignIn()
    type('email', ANN)
    fireEvent.submit(screen.getByLabelText('email').closest('form')!)
    const code = await screen.findByLabelText('code from the email')
    fireEvent.change(code, { target: { value: server.code } })
    fireEvent.submit(code.closest('form')!)
    await inApp()
  })
})

describe('a sign-in that comes back in the address', () => {
  it('says what went wrong in plain words and tidies the address', async () => {
    history.replaceState(
      null,
      '',
      '/plan?month=2026-12&error=access_denied&error_code=otp_expired&error_description=%3Cb%3Ecall+this+number%3C%2Fb%3E#top',
    )
    openApp()
    await onSignIn()
    expect(screen.getByRole('alert').textContent).toBe(
      'that sign-in link has expired or was already used. ask for a new code.',
    )
    // Nothing a link's sender wrote is shown.
    expect(document.body.textContent).not.toContain('call this number')
    expect(location.pathname + location.search + location.hash).toBe('/plan?month=2026-12#top')
  })

  it('reads an error from the hash too', async () => {
    history.replaceState(null, '', '/#error=access_denied&error_description=The+user+denied+access')
    openApp()
    await onSignIn()
    expect(screen.getByRole('alert').textContent).toBe('google sign-in was cancelled.')
    expect(location.href).toBe(`${location.origin}/`)
  })

  it("explains a link opened in a browser that didn't ask for it", async () => {
    history.replaceState(null, '', '/?code=from-another-browser')
    openApp()
    expect((await screen.findByRole('alert')).textContent).toMatch(/only works in the browser that asked for it/)
    expect(location.search).toBe('')
  })

  it('leaves someone who is signed in alone', async () => {
    openApp()
    await signInWithCode()
    await closeTabs()

    history.replaceState(null, '', '/?error=access_denied&error_code=otp_expired')
    openApp()
    await inApp()
    expect(location.search).toBe('')
  })
})

describe('signing in with google', () => {
  /** Stands in for Google's script: its button "signs in" at once, carrying the nonce it was given. */
  function fakeGoogle(email: string, { badNonce = false } = {}) {
    const initialize = vi.fn()
    window.google = {
      accounts: {
        id: {
          initialize,
          renderButton(el, options) {
            const button = document.createElement('button')
            button.textContent = `Google's button (${options.theme}, ${options.text})`
            button.onclick = () => {
              const config = initialize.mock.lastCall?.[0] as { nonce: string; callback: (r: { credential: string }) => void }
              config.callback({ credential: server.googleToken(email, badNonce ? 'someone-elses' : config.nonce) })
            }
            el.appendChild(button)
          },
        },
      },
    }
    return initialize
  }

  it("signs in with Google's own button, checked with a one-time nonce", async () => {
    const initialize = fakeGoogle(ANN)
    openApp(fakeDevice(), { googleClientId: 'client-id.apps.example', scheme: 'light' })
    press(await screen.findByRole('button', { name: /Google's button/ }).then(() => "Google's button (outline, continue_with)"))
    await inApp()

    expect(initialize.mock.lastCall?.[0]).toMatchObject({ client_id: 'client-id.apps.example', ux_mode: 'popup' })
    // Google got the hash, and Supabase the value it was made from.
    const sent = server.lastBody('/auth/v1/token?grant_type=id_token')
    expect(sent?.['nonce']).toMatch(/^[0-9a-f]{64}$/)
    expect(sent?.['nonce']).not.toBe(initialize.mock.lastCall?.[0].nonce)
  })

  it('sets Google up once a page, however often its button is drawn', async () => {
    const initialize = fakeGoogle(ANN)
    openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    press(await screen.findByRole('button', { name: /Google's button/ }).then(() => /Google's button/))
    await inApp()
    press('sign out')
    press(await screen.findByRole('button', { name: /Google's button/ }).then(() => /Google's button/))
    await inApp()
    expect(initialize).toHaveBeenCalledOnce()
  })

  it("refuses a token that doesn't carry this page's nonce", async () => {
    fakeGoogle(ANN, { badNonce: true })
    openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    press(await screen.findByRole('button', { name: /Google's button/ }).then(() => /Google's button/))
    expect((await screen.findByRole('alert')).textContent).toBe("google sign-in didn't work. try again.")
  })

  it("goes to Google's sign-in page when its button can't load, and signs in on the way back", async () => {
    const first = openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    await onSignIn()
    // The script is blocked, or there is no connection to Google.
    await waitFor(() => expect(document.head.querySelector('script[src*="accounts.google.com"]')).not.toBeNull())
    act(() => void document.head.querySelector('script[src*="accounts.google.com"]')!.dispatchEvent(new Event('error')))

    press(await screen.findByRole('button', { name: 'continue with Google' }).then(() => 'continue with Google'))
    await waitFor(() => expect(first.navigate).toHaveBeenCalledOnce())
    const authorize = new URL(first.navigate.mock.lastCall![0])
    expect(authorize.origin + authorize.pathname).toBe(`${FAKE_URL}/auth/v1/authorize`)
    expect(authorize.searchParams.get('provider')).toBe('google')
    expect(authorize.searchParams.get('code_challenge_method')).toBe('s256')
    expect(authorize.searchParams.get('code_challenge')).toBeTruthy()
    const comeBackTo = new URL(authorize.searchParams.get('redirect_to')!)
    expect(comeBackTo.origin + comeBackTo.pathname).toBe(`${location.origin}/`)

    // Google and then Supabase send the browser back with a one-time code. The page loads afresh.
    await closeTabs()
    comeBackTo.searchParams.set('code', server.oauthCode(ANN))
    history.replaceState(null, '', comeBackTo.pathname + comeBackTo.search)
    openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    await inApp()
    expect(location.search).toBe('')
    expect(server.lastBody('/auth/v1/token?grant_type=pkce')?.['code_verifier']).toBeTruthy()
  })

  it("goes straight to Google's sign-in page in an app installed on a home screen", async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(display-mode: standalone)' }))
    fakeGoogle(ANN)
    const { navigate } = openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    press(await screen.findByRole('button', { name: 'continue with Google' }).then(() => 'continue with Google'))
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce())
    expect(screen.queryByRole('button', { name: /Google's button/ })).toBeNull()
  })

  it("keeps the way to Google's sign-in page under its button", async () => {
    fakeGoogle(ANN)
    const { navigate } = openApp(fakeDevice(), { googleClientId: 'client-id.apps.example' })
    press(await screen.findByRole('button', { name: /use google's sign-in page/ }).then(() => /use google's sign-in page/))
    await waitFor(() => expect(navigate).toHaveBeenCalledOnce())
  })

  it('is not offered when the build has no client id', async () => {
    fakeGoogle(ANN)
    openApp()
    await onSignIn()
    expect(screen.queryByRole('button', { name: /google/i })).toBeNull()
    expect(document.head.querySelector('script')).toBeNull()
  })
})

describe('the check before a code is emailed', () => {
  function fakeTurnstile() {
    const widget = { render: vi.fn(() => 'widget-1'), reset: vi.fn(), remove: vi.fn() }
    window.turnstile = widget as unknown as NonNullable<Window['turnstile']>
    const solve = (token: string) =>
      act(() => (widget.render.mock.lastCall as unknown as [HTMLElement, { callback: (t: string) => void }])[1].callback(token))
    return { widget, solve }
  }

  it('sends its token with the request, and asks for a new one each time', async () => {
    server.captcha = 'token-1'
    const { widget, solve } = fakeTurnstile()
    openApp(fakeDevice(), { turnstileSiteKey: 'site-key' })
    const send = (await onSignIn()) as HTMLButtonElement
    await waitFor(() => expect(widget.render).toHaveBeenCalledOnce())
    expect(widget.render.mock.lastCall).toMatchObject([expect.anything(), { sitekey: 'site-key', theme: 'dark' }])
    // Nothing can be sent until the check has passed.
    expect(send.disabled).toBe(true)

    solve('token-1')
    expect(send.disabled).toBe(false)
    type('email', ANN)
    press('email me a code')
    await screen.findByLabelText('code from the email')
    // A token works once.
    expect(widget.reset).toHaveBeenCalledWith('widget-1')
    expect((screen.getByRole('button', { name: 'send a new code' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('is not there at all without a site key', async () => {
    const { widget } = fakeTurnstile()
    openApp()
    expect(((await onSignIn()) as HTMLButtonElement).disabled).toBe(false)
    expect(widget.render).not.toHaveBeenCalled()
    expect(document.head.querySelector('script')).toBeNull()
  })

  it("says so when it can't run", async () => {
    openApp(fakeDevice(), { turnstileSiteKey: 'site-key' })
    await onSignIn()
    await waitFor(() => expect(document.head.querySelector('script[src*="challenges.cloudflare.com"]')).not.toBeNull())
    act(() => void document.head.querySelector('script[src*="challenges.cloudflare.com"]')!.dispatchEvent(new Event('error')))
    expect((await screen.findByRole('alert')).textContent).toMatch(/the check that you're a person couldn't run/)
  })
})

describe('opening the app on a device that is already signed in', () => {
  it('opens at once, with no request', async () => {
    openApp()
    await signInWithCode()
    await closeTabs()
    server.requests.length = 0

    openApp()
    // No waiting on the client, let alone the network: it is there on the first render.
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()
    expect(server.requests).toEqual([])
  })

  it('stays signed in offline with an expired token, however long the refresh keeps failing', async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    device.unsaved = 2
    await closeTabs()

    // Days later, with no connection: the access token ran out long ago.
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(ANN, { expired: true }))
    server.offline = true
    server.requests.length = 0
    vi.useFakeTimers()

    openApp(device)
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()

    // supabase-js retries for half a minute, gives up, and tries again on its timer.
    await act(() => vi.advanceTimersByTimeAsync(5 * 60_000))
    expect(server.requests.filter((r) => r.includes('grant_type=refresh_token')).length).toBeGreaterThan(1)
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()
    expect(localStorage.getItem(FAKE_SESSION_KEY)).not.toBeNull()
    expect(device.cleared).toBe(1) // Only the once, when Ann first signed in on this device.
    expect(device.unsaved).toBe(2)

    // Back online, the same session carries on.
    server.offline = false
    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(FAKE_SESSION_KEY)!).expires_at).toBeGreaterThan(Date.now() / 1000)
  })
})

describe('signing out', () => {
  it('clears the device and leaves nothing of theirs in storage', async () => {
    const { device } = openApp()
    await signInWithCode()
    expect(leftInStorage()).toEqual(expect.arrayContaining(['app-cache', FAKE_SESSION_KEY, OWNER_KEY]))

    press('sign out')
    await onSignIn()
    expect(device.cleared).toBe(2) // Once on the way in, once on the way out.
    expect(leftInStorage()).toEqual([])
    expect(localStorage.getItem('theme')).toBe('{"name":"forest"}')
    // Only this device: signing out here doesn't end the session on a phone.
    expect(server.requests).toContain('POST /auth/v1/logout?scope=local')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('warns first when changes are unsaved, and says how many', async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    device.unsaved = 3
    localStorage.setItem('app-outbox', 'three commands')

    press('sign out')
    const dialog = await screen.findByRole('dialog', { name: 'sign out and lose changes?' })
    expect(dialog.textContent).toContain("3 changes haven't been saved yet.")
    // Nothing has happened yet.
    expect(device.cleared).toBe(1)
    expect(localStorage.getItem('app-outbox')).toBe('three commands')

    press('stay signed in')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()
    expect(localStorage.getItem('app-outbox')).toBe('three commands')

    press('sign out')
    press(await screen.findByRole('button', { name: 'sign out and lose 3 changes' }).then(() => 'sign out and lose 3 changes'))
    await onSignIn()
    expect(leftInStorage()).toEqual([])
  })

  it('says "1 change" for one', async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    device.unsaved = 1
    press('sign out')
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain("1 change hasn't been saved yet.")
    expect(screen.getByRole('button', { name: 'sign out and lose 1 change' })).toBeTruthy()
  })

  it('works offline', async () => {
    openApp()
    await signInWithCode()
    server.offline = true
    press('sign out')
    await onSignIn()
    expect(leftInStorage()).toEqual([])
  })

  it('stays signed in when the device could not be cleared', async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    device.clear = () => Promise.reject(new Error('the database is blocked'))
    press('sign out')
    expect((await screen.findByRole('alert')).textContent).toBe(
      "couldn't clear this device, so you're still signed in. try again.",
    )
    expect(screen.getByText(`the app, for ${ANN}`)).toBeTruthy()
    expect(localStorage.getItem(FAKE_SESSION_KEY)).not.toBeNull()
  })

  it('in another tab closes this one too', async () => {
    const here = openApp()
    await signInWithCode()
    const other = openTab()
    await waitFor(() => expect(other.auth.getState().status).toBe('signedIn'))

    await other.auth.signOut()
    // What a browser tells every other tab when storage changes.
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: FAKE_SESSION_KEY })))
    // Starting the page again drops whatever the app still held in memory.
    await waitFor(() => expect(here.reload).toHaveBeenCalledOnce())
    expect(leftInStorage()).toEqual([])

    // And the page that comes back is the sign-in screen.
    await closeTabs()
    openApp()
    await onSignIn()
  })
})

describe('the next person on the same device', () => {
  it("never opens onto the last one's data, even if their sign-out was cut short", async () => {
    openApp()
    await signInWithCode(ANN)
    await closeTabs()
    // The tab died between the session going and the device being cleared.
    localStorage.removeItem(FAKE_SESSION_KEY)
    expect(localStorage.getItem('app-cache')).toBe('the budget of user-1')

    const seen: (string | null)[] = []
    const device = fakeDevice()
    const clear = device.clear.bind(device)
    device.clear = async () => {
      seen.push(localStorage.getItem('app-cache'))
      await clear()
    }
    openApp(device)
    await signInWithCode(BEN)
    // Cleared as soon as the app opened with nobody signed in, and found empty before Ben came in.
    expect(seen).toEqual(['the budget of user-1', null])
    expect(localStorage.getItem('app-cache')).toBe('the budget of user-2')
  })

  it('starts this tab again when another tab signs someone else in', async () => {
    const here = openApp()
    await signInWithCode(ANN)
    const stolen = JSON.parse(server.storedSession(BEN))
    localStorage.setItem(FAKE_SESSION_KEY, JSON.stringify(stolen))
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: FAKE_SESSION_KEY })))
    await waitFor(() => expect(here.reload).toHaveBeenCalledOnce())
  })
})

describe('being signed out by the server', () => {
  async function comeBackAfterRevocation(device: FakeDevice) {
    openApp(device)
    await signInWithCode()
    await closeTabs()
    // Signed out everywhere from another device, then this one is opened after its token ran out.
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(ANN, { expired: true }))
    server.revokeSessions()
    openApp(device)
  }

  it('clears the device and says what happened', async () => {
    const device = fakeDevice()
    await comeBackAfterRevocation(device)
    await onSignIn()
    expect(screen.getByRole('alert').textContent).toBe('you were signed out. sign in again to carry on.')
    expect(leftInStorage()).toEqual([])
  })

  it('keeps unsaved changes for the same person to sign back in to', async () => {
    const device = fakeDevice()
    await comeBackAfterRevocation(device)
    device.unsaved = 2
    localStorage.setItem('app-outbox', 'two commands')
    await closeTabs()
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(ANN, { expired: true }))
    localStorage.setItem(OWNER_KEY, JSON.stringify({ userId: 'user-1', email: ANN }))
    server.revokeSessions()
    openApp(device)

    await onSignIn()
    expect(document.body.textContent).toContain(
      `you were signed out with 2 changes on this device that haven't been saved yet. sign in as ${ANN} to keep them.`,
    )
    expect((screen.getByLabelText('email') as HTMLInputElement).value).toBe(ANN)
    expect(localStorage.getItem('app-outbox')).toBe('two commands')

    const cleared = device.cleared
    await signInWithCode(ANN)
    expect(device.cleared).toBe(cleared)
    expect(localStorage.getItem('app-outbox')).toBe('two commands')
  })

  it("keeps everything when it can't tell whether changes are unsaved", async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    await closeTabs()
    const { cleared } = device
    localStorage.setItem('app-outbox', 'some commands')
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(ANN, { expired: true }))
    server.revokeSessions()
    device.unsavedChanges = () => Promise.reject(new Error('the database is blocked'))
    openApp(device)
    await onSignIn()
    expect(device.cleared).toBe(cleared)
    expect(localStorage.getItem('app-outbox')).toBe('some commands')
    // Not knowing isn't the same as none, so whoever signs in next is told first.
    expect(document.body.textContent).toContain(
      `you were signed out, and this device couldn't check whether everything you entered has been saved. sign in as ${ANN} to keep anything that hasn't. signing in as anyone else discards it.`,
    )
    expect((screen.getByLabelText('email') as HTMLInputElement).value).toBe(ANN)
    expect(screen.getByRole('button', { name: 'discard anything unsaved' })).toBeTruthy()

    // Still there for the same person.
    await signInWithCode(ANN)
    expect(localStorage.getItem('app-outbox')).toBe('some commands')
  })

  it('discards them when someone else signs in, or when asked to', async () => {
    const device = fakeDevice()
    openApp(device)
    await signInWithCode()
    await closeTabs()
    device.unsaved = 1
    localStorage.setItem('app-outbox', 'one command')
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(ANN, { expired: true }))
    server.revokeSessions()
    openApp(device)
    await screen.findByText(/you were signed out with 1 change on this device that hasn't been saved yet/)

    press('discard it')
    const dialog = await screen.findByRole('dialog', { name: 'discard 1 change?' })
    expect(dialog).toBeTruthy()
    press('discard 1 change')
    await waitFor(() => expect(screen.queryByText(/you were signed out with/)).toBeNull())
    expect(leftInStorage()).toEqual([])
  })
})

describe('deleting the account', () => {
  it('asks for the word, deletes the login and clears the device', async () => {
    openApp()
    await signInWithCode()
    press('delete account')
    const dialog = await screen.findByRole('dialog', { name: 'delete your account?' })
    expect(dialog.textContent).toContain('everything in any other app you sign in to the same way')
    expect(dialog.textContent).toContain("it can't be undone")

    const confirm = screen.getByRole('button', { name: 'delete everything' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    type('type delete to go ahead', 'delet')
    expect(confirm.disabled).toBe(true)
    expect(server.deletedUsers).toEqual([])

    type('type delete to go ahead', 'Delete')
    fireEvent.click(confirm)
    await onSignIn()
    expect(server.deletedUsers).toEqual(['user-1'])
    expect(screen.getByRole('alert').textContent).toBe('your account and everything in it has been deleted.')
    expect(leftInStorage()).toEqual([])
  })

  it('never deletes the account of someone who signed in in another tab', async () => {
    openApp()
    await signInWithCode()
    press('delete account')
    await screen.findByRole('dialog', { name: 'delete your account?' })
    type('type delete to go ahead', 'delete')
    // The other tab did this a moment ago, and the news hasn't arrived here yet.
    localStorage.setItem(FAKE_SESSION_KEY, server.storedSession(BEN))
    press('delete everything')
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't delete your account")
    expect(server.deletedUsers).toEqual([])
  })

  it('changes nothing when it is called off, or when the server cannot be reached', async () => {
    openApp()
    await signInWithCode()
    press('delete account')
    press(await screen.findByRole('button', { name: 'keep my account' }).then(() => 'keep my account'))
    expect(screen.queryByRole('dialog')).toBeNull()

    press('delete account')
    server.offline = true
    type('type delete to go ahead', 'delete')
    press('delete everything')
    expect((await screen.findByRole('alert')).textContent).toBe(
      "couldn't delete your account. check your connection and try again.",
    )
    expect(server.deletedUsers).toEqual([])
    expect(localStorage.getItem('app-cache')).toBe('the budget of user-1')
  })
})

describe('a build with no settings', () => {
  it('has no connection, and the gate says sign-in is not set up', () => {
    expect(connect({ url: undefined, anonKey: undefined })).toBeNull()
    expect(connect({ url: FAKE_URL, anonKey: '  ' })).toBeNull()
    render(
      <AuthGate auth={null} appName="budget guy" scheme="dark" privacyHref="/privacy">
        <p>the app</p>
      </AuthGate>,
    )
    expect(screen.getByRole('heading', { level: 1, name: 'budget guy' })).toBeTruthy()
    expect(document.body.textContent).toContain("sign-in isn't set up in this build")
    expect(screen.queryByText('the app')).toBeNull()
    expect(screen.getByRole('link', { name: 'privacy policy' }).getAttribute('href')).toBe('/privacy')
  })
})
