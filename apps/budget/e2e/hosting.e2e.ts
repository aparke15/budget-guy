import { expect, TABS, test } from './fixtures.ts'

/* What the host has to do for the app, checked on the build Cloudflare would serve. */

for (const { name, path } of TABS) {
  test(`${path} opens the app on the ${name} tab`, async ({ page, request, app }) => {
    const response = await request.get(path)
    expect([response.status(), response.headers()['content-type']]).toEqual([200, 'text/html; charset=utf-8'])

    await app.open(path)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(app.tab(name)).toHaveAttribute('aria-current', 'page')
  })
}

test('an address the app has no screen for says so', async ({ page, app }) => {
  await app.open('/nowhere/at-all')
  await expect(page.getByRole('heading', { name: 'not found' })).toBeVisible()
  await page.getByRole('link', { name: 'go to the dashboard' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'dashboard' })).toBeVisible()
})

test("a missing file of the app's code is a 404, not the app's page", async ({ request }) => {
  for (const path of ['/assets/index-00000000.js', '/assets/gone.css', '/assets/deeper/gone.js']) {
    const response = await request.get(path)
    expect([path, response.status()]).toEqual([path, 404])
    expect(await response.text()).not.toContain('<div id="root">')
  }
})

test('every page comes with the security headers', async ({ request }) => {
  for (const path of ['/', '/accounts', '/privacy', '/assets/gone.js']) {
    const headers = (await request.get(path)).headers()
    expect(headers['content-security-policy'], path).toContain("default-src 'self'")
    expect(headers['content-security-policy'], path).toContain("frame-ancestors 'none'")
    expect(headers, path).toMatchObject({ 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' })
  }
})

test('the service worker is never served from a cache', async ({ request }) => {
  const response = await request.get('/sw.js')
  expect(response.headers()['cache-control']).toBe('no-cache')
  expect(response.headers()['content-type']).toMatch(/javascript/)
})

test.describe('signed out', () => {
  test.use({ signedIn: false })

  test('the privacy policy is a page of its own', async ({ page }) => {
    await page.goto('/privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
    await expect(page.locator('#root')).toHaveCount(0)
    await expect(page.getByRole('link', { name: /budget guy/ })).toHaveAttribute('href', '/')
  })
})
