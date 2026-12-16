import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, addCategory, sheet } from './steps.ts'

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('makes a balance match the bank, with a connection', async ({ page, context, app, problems }) => {
      await app.open('/accounts')
      await addAccount(page, 'checking', '100')
      await page.getByRole('link', { name: /checking/ }).click()
      await page.getByRole('button', { name: 'add transaction' }).click()
      const form = sheet(page, 'add transaction')
      await form.getByLabel('amount').fill('30')
      await addCategory(page, form.getByLabel('category'), 'food')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form).toBeHidden()
      const balance = page.getByRole('definition').first()
      await expect(balance).toHaveText('$70.00')

      await page.getByRole('button', { name: 'adjust balance' }).click()
      const adjust = sheet(page, 'adjust balance')
      await adjust.getByLabel('real balance').fill('65')
      await expect(adjust.getByText('the app has $70.00. saving takes off $5.00.')).toBeVisible()
      await looksRight(page, 'adjusting a balance')

      problems.expectSome()
      await context.setOffline(true)
      await adjust.getByRole('button', { name: 'save' }).click()
      await expect(adjust.getByText('this needs a connection')).toBeVisible()
      await context.setOffline(false)
      await adjust.getByRole('button', { name: 'save' }).click()
      await expect(adjust).toBeHidden()
      await expect(balance).toHaveText('$65.00')
      await expect(page.getByRole('listitem').filter({ hasText: 'adjustment' })).toContainText('-$5.00')
      await looksRight(page, 'an account that was adjusted')
    })
  })
}
