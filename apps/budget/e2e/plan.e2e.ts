import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, sheet } from './steps.ts'

/** Adds a category from its own screen. */
async function addCategory(page: Page, name: string, { group = '', kind = 'expense' } = {}) {
  await page.getByRole('button', { name: 'add category' }).click()
  const form = sheet(page, 'add category')
  await form.getByLabel('name').fill(name)
  await form.getByLabel('group').fill(group)
  await form.getByRole('button', { name: kind, exact: true }).click()
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

/** Enters a transaction for today. */
async function spend(page: Page, category: string, amount: string) {
  await page.getByRole('button', { name: 'add transaction' }).click()
  const form = sheet(page, 'add transaction')
  await form.getByLabel('amount').fill(amount)
  await form.getByLabel('category').selectOption(category)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

test('plans a month, follows what is spent, and reads it offline', async ({ page, context, app, person, problems }) => {
  await app.open('/accounts')
  await addAccount(page, 'everyday', '1000')
  await app.open('/more/categories')
  await addCategory(page, 'groceries')
  await addCategory(page, 'pay', { kind: 'income' })
  await app.tab('plan').click()

  // The answer gets lost on the way back, so it's sent again, and still sets each amount once.
  problems.expectSome()
  await person.trouble({ kind: 'lose-reply', path: '/rpc/set_plan', times: 1 })
  await page.getByRole('button', { name: /^groceries/ }).click()
  const form = page.getByRole('dialog', { name: /^plan for/ })
  await expect(form.getByLabel('groceries')).toBeFocused()
  await form.getByLabel('groceries').fill('400')
  await form.getByLabel('pay').fill('3000')
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
  const groceries = page.getByRole('button', { name: /^groceries/ })
  await expect(groceries).toContainText('$0.00 of $400.00')
  await expect(page.getByText('not sent yet')).toHaveCount(0, { timeout: 20_000 })

  await spend(page, 'groceries', '412.50')
  await expect(groceries).toContainText('$12.50 over')

  await page.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  await page.reload()
  await expect(groceries).toContainText('$412.50 of $400.00')
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('a plan fits and reads well with a lot in it', async ({ page, app }) => {
      await app.open('/plan')
      await expect(page.getByText(/^add what you spend on/)).toBeVisible()
      await looksRight(page, 'without categories')

      await app.open('/accounts')
      await addAccount(page, 'everyday', '1000')
      await app.open('/more/categories')
      await addCategory(page, 'a-category-with-a-name-that-has-no-spaces-in-it-at-all', { group: 'a-group-with-no-spaces-in-its-name-either-and-it-goes-on' })
      for (const name of ['rent', 'power', 'water', 'phone', 'groceries', 'eating out', 'fuel']) await addCategory(page, name, { group: 'every month' })
      await addCategory(page, 'pay', { kind: 'income' })
      await spend(page, 'a-category-with-a-name-that-has-no-spaces-in-it-at-all', '88888888888.88')
      await spend(page, 'groceries', '25')

      await app.tab('plan').click()
      await page.getByRole('button', { name: /^groceries/ }).click()
      const form = page.getByRole('dialog', { name: /^plan for/ })
      const field = form.getByLabel('groceries')
      // Clear of the save button, which stays put over the list.
      const [input, save] = await Promise.all([field.boundingBox(), form.getByRole('button', { name: 'save' }).boundingBox()])
      expect(input!.y + input!.height).toBeLessThan(save!.y)
      await field.fill('1.234')
      await form.getByLabel(/^a-category/).fill('77777777777.77')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form.getByText("that isn't an amount.")).toBeVisible()
      await looksRight(page, 'the form with something wrong')

      await field.fill('100')
      await form.getByLabel('pay').fill('99999999999.99')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form).toBeHidden()
      await expect(page.getByText('$11,111,111,111.11 over')).toBeVisible()
      await looksRight(page, 'a plan')

      await page.getByRole('navigation', { name: 'month' }).getByRole('link').last().click()
      await expect(page.getByRole('link', { name: 'back to this month' })).toBeVisible()
      await page.getByRole('button', { name: 'edit plan' }).click()
      await form.getByRole('button', { name: /^fill in/ }).click()
      await expect(field).toHaveValue('100.00')
      await looksRight(page, 'the next month')
    })
  })
}
