import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, addCategory, sheet } from './steps.ts'

test('adds a recurring rule to an account, and reads it offline', async ({ page, context, app, problems }) => {
  await app.open('/accounts')
  await addAccount(page, 'everyday', '100')
  await page.getByRole('link', { name: /everyday/ }).click()
  await page.getByRole('link', { name: 'recurring rules' }).click()
  await page.getByRole('button', { name: 'add rule' }).click()
  const form = sheet(page, 'add recurring rule')
  await expect(form.getByLabel('name')).toBeFocused()
  await form.getByLabel('name').fill('rent')
  await form.getByLabel('amount').fill('900')
  await addCategory(page, form.getByLabel('category'), 'home')
  await form.getByLabel('next date').fill('2099-01-31')
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
  const rent = page.getByRole('button', { name: /^rent/ })
  await expect(rent).toContainText('the last day of every month, from jan 31, 2099')
  await expect(rent).toContainText('-$900.00')

  await page.evaluate(() => navigator.serviceWorker.ready)
  problems.expectSome()
  await context.setOffline(true)
  await page.reload()
  await expect(rent).toBeVisible()
  await app.tab('more').click()
  await page.getByRole('link', { name: 'recurring rules' }).click()
  await expect(page.getByRole('region', { name: 'everyday' }).getByRole('button', { name: /^rent/ })).toBeVisible()
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('recurring rules fit and read well with a lot in them', async ({ page, app }) => {
      await app.open('/accounts')
      await addAccount(page, 'the-account-with-a-name-that-has-no-spaces-in-it-at-all', '99,999,999,999.99')
      await addAccount(page, 'savings', '1')
      await page.getByRole('link', { name: /the-account/ }).click()
      await page.getByRole('link', { name: 'recurring rules' }).click()
      await page.getByRole('button', { name: 'add rule' }).click()
      const form = sheet(page, 'add recurring rule')
      await form.getByLabel('next date').fill('2026-02-28')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form.getByText('a recurring rule needs a name.')).toBeVisible()
      await looksRight(page, 'the form with something wrong')

      await form.getByRole('button', { name: 'transfer' }).click()
      await form.getByLabel('name').fill('a-transfer-with-a-name-that-has-no-spaces-in-it-and-goes-on')
      await form.getByLabel('amount').fill('88888888888.88')
      await form.getByLabel('on the last day of every month').check()
      await form.getByLabel('add it on the day').check()
      await looksRight(page, 'a transfer')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form).toBeHidden()
      const rule = page.getByRole('button', { name: /^a-transfer/ })
      await expect(rule).toContainText('the last day of every month')
      await looksRight(page, "an account's rules")

      await rule.click()
      await sheet(page, 'edit recurring rule').getByRole('button', { name: 'remove' }).click()
      await expect(page.getByRole('button', { name: 'keep it' })).toBeFocused()
      await looksRight(page, 'removing one')
      await page.getByRole('button', { name: 'close' }).click()
      await app.open('/more/recurring')
      await expect(rule).toBeVisible()
      await looksRight(page, 'every rule')
    })
  })
}
