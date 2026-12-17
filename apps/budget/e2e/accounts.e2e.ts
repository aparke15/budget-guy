import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, addCategory, copied, sheet } from './steps.ts'

test('adds an account, and opens it for the first time offline', async ({ page, context, app, problems }) => {
  await app.open('/accounts')
  await page.getByRole('button', { name: 'add account' }).click()
  const form = page.getByRole('dialog', { name: 'add account' })
  await form.getByLabel('name').fill('everyday')
  await form.getByLabel('amount').fill('1,250.50')
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()

  // It isn't opened until there's no connection.
  await copied(page, 'register')
  await page.evaluate(() => navigator.serviceWorker.ready)
  problems.expectSome()
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('link', { name: /everyday/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'everyday' })).toBeVisible()
  await expect(page.getByRole('listitem').filter({ hasText: 'opening balance' })).toContainText('+$1,250.50')
})

test('changes the order of accounts with a keyboard, and keeps it', async ({ page, app }) => {
  await app.open('/accounts')
  for (const name of ['checking', 'savings', 'visa']) await addAccount(page, name, '10')
  await page.getByRole('button', { name: 'change the order' }).click()
  const order = sheet(page, 'change the order')
  const first = order.getByRole('button', { name: 'move checking down' })
  await first.focus()
  await page.keyboard.press('Enter')
  // The row moved, and the focus went along with it.
  await expect(order.getByRole('listitem')).toHaveText(['savings', 'checking', 'visa'])
  await expect(first).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(order.getByRole('listitem')).toHaveText(['savings', 'visa', 'checking'])
  await expect(first).toBeFocused()
  await order.getByRole('button', { name: 'save' }).click()
  await expect(order).toBeHidden()

  const accounts = page.getByRole('main').getByRole('listitem')
  await expect(accounts).toHaveText([/^savings/, /^visa/, /^checking/])
  await page.reload()
  await expect(accounts).toHaveText([/^savings/, /^visa/, /^checking/])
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
      await addAccount(page, 'checking', '20')
      await page.getByRole('button', { name: 'change the order' }).click()
      await looksRight(page, 'the order of accounts')
      await page.getByRole('button', { name: 'close' }).click()

      await page.getByRole('link', { name: /the-card/ }).click()
      await expect(page.getByRole('listitem').filter({ hasText: 'opening balance' })).toBeVisible()
      await looksRight(page, 'an account')

      await page.getByRole('link', { name: 'recurring transactions' }).click()
      for (const [name, date] of [['streaming', '2026-01-31'], ['a-subscription-with-a-name-that-has-no-spaces-in-it-at-all', '2099-01-31']] as const) {
        await page.getByRole('button', { name: 'add', exact: true }).click()
        const form = sheet(page, 'add recurring transaction')
        await form.getByLabel('name').fill(name)
        await form.getByLabel('amount').fill('12')
        if (name === 'streaming') await addCategory(page, form.getByLabel('category'), 'fun')
        else await form.getByLabel('category').selectOption('fun')
        await form.getByLabel('next date').fill(date)
        await form.getByRole('button', { name: 'save' }).click()
        await expect(form).toBeHidden()
      }
      await page.goBack()
      await page.getByRole('button', { name: 'edit', exact: true }).click()
      const edit = sheet(page, 'edit account')
      await edit.getByRole('button', { name: 'archive this account' }).click()
      await expect(edit.getByRole('button', { name: "don't archive" })).toBeFocused()
      await looksRight(page, 'what to do with recurring transactions when archiving')
      await edit.getByRole('button', { name: 'stop them and archive' }).click()
      await expect(edit).toBeHidden()
      await expect(page.getByText(/limit, archived$/)).toBeVisible()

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
