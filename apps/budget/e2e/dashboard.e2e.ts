import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'
import { addAccount, addCategory, sheet } from './steps.ts'

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA')

/** Adds a monthly rule to an account, from the list of accounts, and goes back there. */
async function addRule(page: Page, account: RegExp, name: string, amount: string, from: string, category = '') {
  await page.getByRole('link', { name: account }).click()
  await page.getByRole('link', { name: /^recurring transactions/ }).click()
  await page.getByRole('button', { name: 'add', exact: true }).click()
  const form = sheet(page, 'add recurring transaction')
  await form.getByLabel('name').fill(name)
  await form.getByLabel('amount').fill(amount)
  if (category) await addCategory(page, form.getByLabel('category'), category)
  await form.getByLabel('next date').fill(from)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

test('shows everything at once, posts what is due, and opens offline', async ({ page, context, app, person, problems }) => {
  await app.open('/')
  await page.getByRole('main').getByRole('link', { name: 'accounts' }).click()
  await addAccount(page, 'everyday', '1000')
  await addRule(page, /^everyday/, 'gym', '10', inDays(-1), 'health')
  await app.goTo('dashboard')

  const cash = page.getByRole('term').filter({ hasText: 'cash' }).locator('..').getByRole('definition')
  await expect(cash).toContainText('$1,000.00')
  await expect(page.getByRole('region', { name: 'accounts' }).getByRole('link', { name: /^everyday/ })).toContainText('low point')
  // The answer gets lost on the way back, so it's sent again, and is still posted once.
  problems.expectSome()
  await person.trouble({ kind: 'lose-reply', path: '/rpc/post_occurrence', times: 1 })
  await page.getByRole('region', { name: 'overdue (1)' }).getByRole('button', { name: /^gym/ }).click()
  await sheet(page, 'gym').getByRole('button', { name: 'post it' }).click()
  await expect(page.getByRole('region', { name: /^overdue/ })).toBeHidden()
  await expect(cash).toContainText('$990.00', { timeout: 20_000 })
  const posted = page.getByRole('region', { name: 'recent' }).getByRole('button', { name: /^gym/ })
  await expect(posted).toContainText('-$10.00')

  await page.evaluate(() => navigator.serviceWorker.ready)
  await context.setOffline(true)
  await page.reload()
  await expect(cash).toContainText('$990.00')
  await expect(posted).toBeVisible()
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('the dashboard fits and reads well with a lot in it', async ({ page, app }) => {
      await app.open('/')
      await expect(page.getByText(/^start with the accounts/)).toBeVisible()
      await looksRight(page, 'without accounts')

      await app.open('/accounts')
      await addAccount(page, 'the-account-with-a-name-that-has-no-spaces-in-it-at-all', '88,888,888,888.88')
      await page.getByRole('button', { name: 'add account' }).click()
      const card = sheet(page, 'add account')
      await card.getByLabel('name').fill('visa')
      await card.getByLabel('type').selectOption('credit')
      await card.getByLabel('credit limit').fill('1000')
      await card.getByLabel('amount').fill('77,777,777,777.77')
      await card.getByRole('button', { name: 'save' }).click()
      await expect(card).toBeHidden()
      await addRule(page, /^the-account/, 'a-rule-with-a-name-that-has-no-spaces-in-it-and-goes-on', '99999999999.99', inDays(-100), 'a-category-that-has-no-spaces-in-its-name-either')

      await app.goTo('plan')
      await page.getByRole('button', { name: /^a-category/ }).click()
      const plan = page.getByRole('dialog', { name: /^plan for/ })
      await plan.getByLabel(/^a-category/).fill('1')
      await plan.getByRole('button', { name: 'save' }).click()
      await expect(plan).toBeHidden()
      await page.getByRole('button', { name: 'add transaction' }).click()
      const form = sheet(page, 'add transaction')
      await form.getByLabel('amount').fill('66666666666.66')
      await form.getByLabel('category').selectOption({ index: 1 })
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form).toBeHidden()

      await app.goTo('dashboard')
      await expect(page.getByRole('region', { name: /^plan for/ }).getByRole('link', { name: /^a-category/ })).toContainText('over')
      await expect(page.getByText('$77,777,776,777.77 over its limit')).toBeVisible()
      await expect(page.getByRole('region', { name: /^overdue/ })).toBeVisible()
      await expect(page.getByRole('region', { name: 'coming up' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'recent' }).getByRole('listitem')).toHaveCount(3)
      await looksRight(page, 'a dashboard')
    })
  })
}
