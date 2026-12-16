import { expect, test } from './fixtures.ts'

/*
 * When part of the app's code won't load. The service worker is off here, so the page asks the
 * network for every file and the test can take one away. With it on, the saved copy would answer.
 */
test.use({ serviceWorkers: 'block' })

const missing = { status: 404, contentType: 'text/html', body: 'not found\n' }

test('a missing chunk reloads the page once, then offers a repair', async ({ page, app, problems }) => {
  problems.expectSome()
  let pageLoads = 0
  page.on('request', (request) => {
    if (request.isNavigationRequest()) pageLoads += 1
  })
  await page.route(/\/assets\/accounts-[^/]+\.js$/, (route) => route.fulfill(missing))
  const repair = page.getByRole('alertdialog', { name: 'repair' })

  await app.open()
  expect(pageLoads).toBe(1)
  await app.tab('accounts').click()
  // A new version may have replaced the chunk, so the first thing to try is the new page.
  await expect.poll(() => pageLoads).toBe(2)
  await expect(page.getByRole('navigation', { name: 'main' })).toBeVisible()
  await expect(repair).toHaveCount(0)

  // It didn't help. Reloading again would loop, so now it's the person's call.
  await app.tab('accounts').click()
  await expect(repair).toContainText("part of budget guy won't load")
  expect(pageLoads).toBe(2)
  await repair.getByRole('button', { name: 'not now' }).click()
  await expect(repair).toHaveCount(0)
  // The tabs still work.
  await app.tab('plan').click()
  await expect(page.getByRole('heading', { level: 1, name: 'plan' })).toBeVisible()

  // Repairing fetches the app again, and this time the chunk is there.
  await app.tab('accounts').click()
  await page.unroute(/\/assets\/accounts-[^/]+\.js$/)
  await repair.getByRole('button', { name: 'repair' }).click()
  await expect.poll(() => pageLoads).toBe(3)
  await app.tab('accounts').click()
  await expect(page.getByRole('heading', { level: 1, name: 'accounts' })).toBeVisible()
})

test('the same goes for everything behind the sign-in screen', async ({ page, problems }) => {
  problems.expectSome()
  let pageLoads = 0
  page.on('request', (request) => {
    if (request.isNavigationRequest()) pageLoads += 1
  })
  await page.route(/\/assets\/app-[^/]+\.js$/, (route) => route.fulfill(missing))
  await page.goto('/')
  const repair = page.getByRole('alertdialog', { name: 'repair' })
  await expect(repair).toContainText("part of budget guy won't load")
  expect(pageLoads).toBe(2)
  // There's something to read and a way on, not an empty page.
  await repair.getByRole('button', { name: 'not now' }).click()
  await expect(page.getByRole('heading', { name: "the app didn't load" })).toBeVisible()

  await page.unroute(/\/assets\/app-[^/]+\.js$/)
  await page.getByRole('button', { name: 'reload' }).click()
  await expect(page.getByRole('navigation', { name: 'main' })).toBeVisible()
})

test('a missing entry script shows the repair page, and repairing brings the app back', async ({ page, problems }) => {
  problems.expectSome()
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) => route.fulfill(missing))
  await page.goto('/')

  const repair = page.getByRole('alertdialog', { name: 'repair' })
  await expect(repair).toContainText("budget guy didn't start")
  // There's nothing behind it to go back to.
  await expect(repair.getByRole('button', { name: 'not now' })).toHaveCount(0)
  await expect(repair.getByRole('button', { name: 'repair' })).toBeFocused()

  await page.unroute(/\/assets\/index-[^/]+\.js$/)
  await repair.getByRole('button', { name: 'repair' }).click()
  await expect(page.getByRole('navigation', { name: 'main' })).toBeVisible()
  await expect(repair).toHaveCount(0)
})

test("a repair that can't reach the site says so and keeps what's there", async ({ page, context, problems }) => {
  problems.expectSome()
  await page.route(/\/assets\/index-[^/]+\.js$/, (route) => route.fulfill(missing))
  await page.goto('/')
  const repair = page.getByRole('alertdialog', { name: 'repair' })
  await expect(repair).toBeVisible()

  await context.setOffline(true)
  await repair.getByRole('button', { name: 'repair' }).click()
  await expect(repair).toContainText("couldn't reach budget guy")
  await expect(repair.getByRole('button', { name: 'repair' })).toBeEnabled()
})
