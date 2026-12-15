import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'

/* A site of the test's own, to deploy a new version to. */
test.use({ ownSite: true })

const deployed = (page: Page) => page.locator('meta[name="deployed"]')

/** Brings the app to the front, which is when it looks for a new version. Until `shows` appears. */
async function comeBackUntil(page: Page, shows: ReturnType<Page['getByText']>) {
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await expect(shows).toBeVisible({ timeout: 1000 })
  }).toPass()
}

test('an update waits while a sheet is open, and loads when the person accepts it', async ({ page, app, site }) => {
  await app.open()
  // A second visit: the page is now run by the saved copy, as on any day after the first.
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)

  await page.getByRole('button', { name: 'add transaction' }).click()
  const sheet = page.getByRole('dialog', { name: 'add transaction' })
  await expect(sheet).toBeVisible()
  await page.evaluate(() => Object.assign(window, { sameVisit: true }))

  site!.deploy()
  const offer = page.getByRole('status').filter({ hasText: 'a new version is ready.' })
  await comeBackUntil(page, offer)

  // It's offered, and nothing else happens: the sheet and whatever is in it are untouched.
  await expect(sheet).toBeVisible()
  expect(await page.evaluate(() => 'sameVisit' in window)).toBe(true)
  await expect(deployed(page)).toHaveCount(0)

  await sheet.getByRole('button', { name: 'close', exact: true }).first().click()
  await offer.getByRole('button', { name: 'reload' }).click()
  await expect(deployed(page)).toHaveAttribute('content', '1')
  await expect(page.getByRole('heading', { level: 1, name: 'dashboard' })).toBeVisible()
  expect(await page.evaluate(() => 'sameVisit' in window)).toBe(false)
  await expect(offer).toHaveCount(0)
})

test('an update accepted in another tab is only offered in a tab with a sheet open', async ({ page, context, app, site }) => {
  await app.open()
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.reload()
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
  const other = await context.newPage()
  await other.goto('/')
  await expect(other.getByRole('navigation', { name: 'main' })).toBeVisible()

  await page.getByRole('button', { name: 'add transaction' }).click()
  const sheet = page.getByRole('dialog', { name: 'add transaction' })
  await expect(sheet).toBeVisible()

  site!.deploy()
  const offerElsewhere = other.getByRole('status').filter({ hasText: 'a new version is ready.' })
  await comeBackUntil(other, offerElsewhere)
  await offerElsewhere.getByRole('button', { name: 'reload' }).click()
  await expect(deployed(other)).toHaveAttribute('content', '1')

  // The new version has taken over here too, but this tab is mid-entry, so it asks first.
  const offer = page.getByRole('status').filter({ hasText: 'a new version is ready.' })
  await expect(offer).toBeVisible()
  await expect(sheet).toBeVisible()
  await expect(deployed(page)).toHaveCount(0)
})
