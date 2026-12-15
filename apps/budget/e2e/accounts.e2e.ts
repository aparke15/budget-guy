import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'

test('adds an account, and opens it for the first time offline', async ({ page, context, app, person, problems }) => {
  await app.open('/accounts')
  await page.getByRole('button', { name: 'add account' }).click()
  const form = page.getByRole('dialog', { name: 'add account' })
  await form.getByLabel('name').fill('everyday')
  await form.getByLabel('amount').fill('1,250.50')
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()

  // It isn't opened until there's no connection.
  const copied = () => person.requests('/account_register')
  await expect.poll(async () => (await copied()).length).toBeGreaterThan(0)
  await page.evaluate(() => navigator.serviceWorker.ready)
  problems.expectSome()
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: /everyday/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'everyday' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'opening balance' })).toContainText('+$1,250.50')
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('accounts and categories fit and read well with a lot in them', async ({ page, app }) => {
      await app.open('/accounts')
      await page.getByRole('button', { name: 'add account' }).click()
      const account = page.getByRole('dialog', { name: 'add account' })
      await account.getByLabel('name').fill('the-card-with-a-name-that-has-no-spaces-in-it-at-all-and-goes-on')
      await account.getByLabel('type').selectOption('credit')
      await account.getByLabel('credit limit').fill('0')
      await account.getByLabel('amount').fill('99,999,999,999.99')
      await account.getByRole('button', { name: 'save' }).click()
      await expect(account.getByText('a credit limit must be more than zero')).toBeVisible()
      await looksRight(page, 'a form with something wrong')
      await account.getByLabel('credit limit').fill('99999999999')
      await account.getByRole('button', { name: 'save' }).click()
      await expect(account).toBeHidden()
      await expect(page.getByText('-$99,999,999,999.99')).toBeVisible()
      await looksRight(page, 'accounts')

      await page.getByRole('link', { name: /the-card/ }).click()
      await expect(page.getByRole('listitem').filter({ hasText: 'opening balance' })).toBeVisible()
      await looksRight(page, 'an account')

      await app.open('/more/categories')
      await page.getByRole('button', { name: 'add category' }).click()
      const category = page.getByRole('dialog', { name: 'add category' })
      await category.getByLabel('name').fill('groceries-and-everything-else-from-the-big-store')
      await category.getByLabel('group').fill('food')
      await looksRight(page, 'the category form')
      await category.getByRole('button', { name: 'save' }).click()
      await expect(page.getByRole('heading', { level: 3, name: 'food' })).toBeVisible()
      await looksRight(page, 'categories')
    })
  })
}
