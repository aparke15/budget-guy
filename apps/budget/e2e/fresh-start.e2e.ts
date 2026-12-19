import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, copied, sheet } from './steps.ts'

test('deletes the budget in every tab and starts an empty one', async ({ page, context, app, person, problems }) => {
  await app.open('/accounts')
  await addAccount(page, 'everyday', '100')
  await copied(page, 'register')
  const other = await context.newPage()
  await other.goto('/accounts')
  await expect(other.getByRole('link', { name: /^everyday/ })).toBeVisible()

  await app.goTo('more')
  await page.getByRole('button', { name: 'delete budget' }).click()
  const dialog = sheet(page, 'delete your budget?')
  await dialog.getByLabel('type delete to go ahead').fill('delete')
  // The answer gets lost on the way back, and trying again is safe.
  problems.expectSome()
  await person.trouble({ kind: 'lose-reply', path: '/rpc/delete_budget_data', times: 1 })
  await dialog.getByRole('button', { name: 'delete my budget' }).click()
  await expect(dialog.getByText('your budget may not be deleted.')).toBeVisible()
  await dialog.getByRole('button', { name: 'delete my budget' }).click()

  await expect(page.getByRole('heading', { level: 1, name: 'dashboard' })).toBeVisible()
  await expect(page.getByText('your budget is deleted. this is a new one.')).toBeVisible()
  await expect(page.getByText('start with the accounts you use day to day')).toBeVisible()
  await expect(other.getByRole('heading', { name: 'this tab is out of date' })).toBeVisible()
  await other.getByRole('button', { name: 'try again' }).click()
  await expect(other.getByRole('heading', { level: 1, name: 'accounts' })).toBeVisible()
  await expect(other.getByRole('link', { name: /^everyday/ })).toHaveCount(0)

  // Still signed in, and what's added now is in the new one.
  await app.goTo('accounts')
  await addAccount(page, 'savings', '5')
  await page.reload()
  await expect(page.getByRole('link', { name: /^savings/ })).toContainText('$5.00')
  await expect(page.getByRole('link', { name: /^everyday/ })).toHaveCount(0)
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('asking before the budget is deleted fits and reads well', async ({ page, app }) => {
      await app.open('/more')
      await page.getByRole('button', { name: 'delete budget' }).click()
      await expect(sheet(page, 'delete your budget?')).toBeVisible()
      await looksRight(page, 'delete your budget?')
    })
  })
}
