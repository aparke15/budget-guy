import { expect, TABS, test } from './fixtures.ts'

/* A site of the test's own, so it can be taken down for real and not only in the browser's eyes. */
test.use({ ownSite: true })

test('every tab opens offline after a first visit', async ({ page, context, app, site }) => {
  await app.open()
  // The first visit saves the whole app, not only the screens that were opened.
  await page.evaluate(() => navigator.serviceWorker.ready)
  await site!.stop()
  await context.setOffline(true)

  for (const { name, path } of TABS) {
    await app.open(path)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  }
  // Moving between tabs loads their code too.
  await app.open()
  for (const { name } of TABS) {
    await app.tab(name).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
  }
  await page.getByRole('button', { name: 'add transaction' }).click()
  await expect(page.getByRole('dialog', { name: 'add transaction' })).toBeVisible()
})
