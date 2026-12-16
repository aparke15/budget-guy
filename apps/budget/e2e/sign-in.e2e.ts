import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

/* Getting in and out, and what's on the device before and after. */

const budgets = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name).filter((name) => name?.startsWith('budget:')))

test.describe('signed out', () => {
  test.use({ signedIn: false })

  test('signs in with the code from the email, and out again', async ({ page, app, person }) => {
    await page.goto('/accounts')
    await page.getByLabel('email', { exact: true }).fill(person.email)
    await page.getByRole('button', { name: 'email me a code' }).click()
    const field = page.getByLabel('code from the email')
    await expect(field).toBeVisible()
    await field.fill((await person.sentCode())!)
    await page.getByRole('button', { name: 'sign in', exact: true }).click()

    // Where they were going.
    await expect(page.getByRole('heading', { level: 1, name: 'accounts' })).toBeVisible()
    expect(await budgets(page)).toHaveLength(1)

    await app.tab('more').click()
    await expect(page.getByText(person.email)).toBeVisible()
    await page.getByRole('button', { name: 'sign out' }).click()
    await expect(page.getByRole('button', { name: 'email me a code' })).toBeVisible()
    expect(await budgets(page)).toEqual([])
  })

  test.describe('on a slow connection', () => {
    // The saved copy would answer for the network.
    test.use({ serviceWorkers: 'block' })

    test('shows the sign-in screen before the rest of the app is here', async ({ page, person }) => {
      let arrive = () => {}
      const arrived = new Promise<void>((resolve) => (arrive = resolve))
      await page.route(/\/assets\/app-[^/]+\.js$/, async (route) => {
        await arrived
        await route.continue()
      })
      // Safari doesn't count the page as loaded until the rest is here, but it's there to use.
      await page.goto('/', { waitUntil: 'commit' })
      await page.getByLabel('email', { exact: true }).fill(person.email)
      await page.getByRole('button', { name: 'email me a code' }).click()
      const field = page.getByLabel('code from the email')
      await expect(field).toBeVisible()
      await field.fill((await person.sentCode())!)
      await page.getByRole('button', { name: 'sign in', exact: true }).click()
      await expect(field).toBeHidden()

      const tabs = page.getByRole('navigation', { name: 'main' })
      await expect(tabs).toBeHidden()
      arrive()
      await expect(tabs).toBeVisible()
    })
  })
})

test('stays signed in when the app is opened again after its token ran out', async ({ page, app, person, problems }) => {
  await app.open()
  // The browser logs the request that was refused.
  problems.expectSome()
  await person.expireTokens()
  await app.open('/more')
  await expect(page.getByText(person.email)).toBeVisible()
})

test('says so when the server has trouble on the first visit, and opens once it is over', async ({ page, app, person, problems }) => {
  problems.expectSome()
  await person.trouble({ kind: 'error', status: 500, path: '/rpc/ensure_ledger' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: "your budget can't be reached" })).toBeVisible({ timeout: 20_000 })
  await person.clearTrouble()
  await page.getByRole('button', { name: 'try again' }).click()
  await expect(app.tab('dashboard')).toBeVisible()
})
