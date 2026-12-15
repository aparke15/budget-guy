/*
 * What every browser test starts from. Import `test` and `expect` from here, not from Playwright.
 *
 *   test('adds an account', async ({ app, page, person }) => {
 *     await app.open('/accounts')
 *     await person.trouble({ kind: 'lose-reply', path: '/rpc/save_account', times: 1 })
 *     ...
 *   })
 *
 * Each test gets a person of its own, already signed in, and fails if the page logged an error.
 */
import { expect, test as base, type Page } from '@playwright/test'
import { remoteControl, storedSession, type FakeControl, type FakeSession, type SeenRequest, type Trouble } from '@kit/testing/control'

import { APP_URL, SUPABASE_URL } from './addresses.ts'
import { startSite, type Site } from './deploys.ts'

export { expect }

type PersonalTrouble = Trouble extends infer T ? (T extends unknown ? Omit<T, 'email'> : never) : never

/** The test's own person in the fake Supabase. Nobody else's test sees their data or their trouble. */
export type Person = {
  email: string
  session: FakeSession
  /** The code from the last sign-in email sent to them. */
  sentCode(): Promise<string | null>
  /** Makes trouble for this person's requests only. See `Trouble` in @kit/testing. */
  trouble(trouble: PersonalTrouble): Promise<string>
  clearTrouble(id?: string): Promise<void>
  /** What the fake has received from them, oldest first. */
  requests(path?: string): Promise<SeenRequest[]>
  expireTokens(): Promise<void>
  endSessions(): Promise<void>
}

/** What the page logged that it shouldn't have: errors, exceptions, and anything the content security policy blocked. */
export type Problems = {
  list: string[]
  /** For a test that breaks the app on purpose: errors are expected, so don't fail on them. */
  expectSome(): void
}

type Fixtures = {
  /** False opens the app as someone who hasn't signed in. */
  signedIn: boolean
  /** True gives the test a site of its own, to deploy to or take down. `baseURL` then points at it. */
  ownSite: boolean
  fake: FakeControl
  person: Person
  site: Site | null
  problems: Problems
  app: { open(path?: string): Promise<void>; tab(name: string): ReturnType<Page['getByRole']>; goTo(name: string): Promise<void> }
}

let people = 0

export const test = base.extend<Fixtures>({
  signedIn: [true, { option: true }],
  ownSite: [false, { option: true }],

  // eslint-disable-next-line no-empty-pattern -- Playwright reads a fixture's needs from this pattern
  fake: async ({}, provide) => provide(remoteControl(SUPABASE_URL)),

  person: async ({ fake }, provide, testInfo) => {
    const email = `e2e-${testInfo.workerIndex}-${++people}-${Date.now()}@example.test`
    const withEmail = { email }
    await provide({
      email,
      session: await fake.signIn(email),
      sentCode: () => fake.sentCode(email),
      trouble: (trouble) => fake.trouble({ ...trouble, ...withEmail } as Trouble),
      clearTrouble: (id) => fake.clearTrouble(id ?? withEmail),
      requests: (path) => fake.requests({ ...withEmail, path }),
      expireTokens: () => fake.expireTokens(email),
      endSessions: () => fake.endSessions(email),
    })
    await fake.clearTrouble(withEmail)
    // The fake refuses what it doesn't support. Don't let a test pass by accident around that.
    const unsupported = (await fake.requests(withEmail)).filter((request) => request.problem)
    expect(unsupported, 'requests the fake supabase could not answer').toEqual([])
  },

  site: async ({ ownSite }, provide) => {
    const site = ownSite ? await startSite(APP_URL) : null
    await provide(site)
    await site?.stop()
  },

  baseURL: async ({ site }, provide) => provide(site?.url ?? APP_URL),

  /*
   * How a test starts out signed in: the session is in the browser's storage before the app loads,
   * where supabase-js keeps it. This is the one place that knows, so if the app comes to keep its
   * session somewhere else, or signing in has to go through the screens, change it here.
   */
  storageState: async ({ signedIn, person, baseURL }, provide) => {
    const { key, value } = storedSession(SUPABASE_URL, person.session)
    await provide({ cookies: [], origins: signedIn ? [{ origin: baseURL!, localStorage: [{ name: key, value }] }] : [] })
  },

  problems: [
    async ({ page }, provide) => {
      const problems = { list: [] as string[], expected: false }
      page.on('console', (message) => {
        if (message.type() === 'error') problems.list.push(message.text())
      })
      page.on('pageerror', (error) => problems.list.push(`uncaught: ${error.message}`))
      // Browsers word a blocked request differently, so report it ourselves too.
      await page.addInitScript(() => {
        addEventListener('securitypolicyviolation', (event) => console.error(`content security policy: ${event.violatedDirective} blocked ${event.blockedURI}`))
      })
      await provide({ list: problems.list, expectSome: () => void (problems.expected = true) })
      if (!problems.expected) expect(problems.list, 'errors the page logged').toEqual([])
    },
    { auto: true },
  ],

  app: async ({ page }, provide) => {
    const tabs = page.getByRole('navigation', { name: 'main' })
    await provide({
      /** Opens the app at a path and waits until it's there to use. */
      async open(path = '/') {
        await page.goto(path)
        await expect(tabs).toBeVisible()
      },
      tab: (name) => tabs.getByRole('link', { name, exact: true }),
      /** Goes to a tab and waits for its screen. Until that has loaded, the one before it still takes taps. */
      async goTo(name) {
        await tabs.getByRole('link', { name, exact: true }).click()
        await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
      },
    })
  },
})

/** The app's tabs: the name on the tab and on the screen, and its address. */
export const TABS = [
  { name: 'dashboard', path: '/' },
  { name: 'accounts', path: '/accounts' },
  { name: 'plan', path: '/plan' },
  { name: 'more', path: '/more' },
]
