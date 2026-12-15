import type { Page } from '@playwright/test'

import { expect, test } from './fixtures.ts'
import { looksRight } from './looks.ts'

const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })

async function addAccount(page: Page, name: string, amount: string) {
  await page.getByRole('button', { name: 'add account' }).click()
  const form = sheet(page, 'add account')
  await form.getByLabel('name').fill(name)
  await form.getByLabel('amount').fill(amount)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

/** Adds a category from inside the transaction form, the way someone new to the app would. */
async function addCategory(page: Page, select: ReturnType<Page['getByLabel']>, name: string) {
  await select.selectOption('add a category…')
  const form = sheet(page, 'add category')
  await form.getByLabel('name').fill(name)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

test('goes from nothing to a first transaction, and the balance follows', async ({ page, app }) => {
  await app.open()
  await page.getByRole('button', { name: 'add transaction' }).click()
  await sheet(page, 'add transaction').getByRole('link', { name: 'go to accounts' }).click()
  await addAccount(page, 'everyday', '100')

  await page.getByRole('link', { name: /everyday/ }).click()
  await page.getByRole('button', { name: 'add transaction' }).click()
  const form = sheet(page, 'add transaction')
  await expect(form.getByLabel('amount')).toBeFocused()
  await form.getByLabel('amount').fill('4.50')
  await form.getByLabel('paid to').fill('corner shop')
  await addCategory(page, form.getByLabel('category'), 'food')
  await expect(form.getByLabel('category')).toHaveValue(/.{36}/)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()

  await expect(page.getByText('added corner shop, -$4.50.')).toBeVisible()
  await expect(page.getByRole('button', { name: /^corner shop/ })).toContainText('$95.50')
  await expect(page.getByRole('definition').first()).toHaveText('$95.50')
  await page.getByRole('button', { name: 'undo' }).click()
  await expect(page.getByRole('definition').first()).toHaveText('$100.00')
})

test('adds a transaction offline, and sends it once when the connection is back', async ({ page, context, app, person, problems }) => {
  await app.open('/accounts')
  await addAccount(page, 'everyday', '100')
  await page.getByRole('link', { name: /everyday/ }).click()
  await page.getByRole('button', { name: 'add transaction' }).click()
  const form = sheet(page, 'add transaction')
  await addCategory(page, form.getByLabel('category'), 'food')
  await form.getByLabel('amount').fill('20')
  await form.getByLabel('paid to').fill('market')

  problems.expectSome()
  await context.setOffline(true)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
  await expect(page.getByRole('button', { name: /^market/ })).toContainText('not sent yet')
  await expect(page.getByText('1 change waiting to be sent')).toBeVisible()

  // The first answer gets lost on the way back, so it's sent again.
  await person.trouble({ kind: 'lose-reply', path: '/rpc/save_transaction', times: 1 })
  await context.setOffline(false)
  await expect(page.getByRole('button', { name: /^market/ })).toContainText('$80.00', { timeout: 20_000 })
  await expect(page.getByText('waiting to be sent')).toBeHidden()
  await expect(page.getByRole('button', { name: /^market/ })).toHaveCount(1)
})

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })

    test('the transaction form fits and reads well', async ({ page, app }) => {
      await app.open('/accounts')
      await addAccount(page, 'everyday', '99,999,999,999.99')
      await page.getByRole('link', { name: /everyday/ }).click()
      await page.getByRole('button', { name: 'add transaction' }).click()
      const form = sheet(page, 'add transaction')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form.getByText('a transaction needs an amount.')).toBeVisible()
      await looksRight(page, 'the form with something wrong')

      await form.getByLabel('amount').fill('88888888888.88')
      await form.getByLabel('paid to').fill('a-shop-with-a-name-that-has-no-spaces-in-it-and-goes-on')
      await addCategory(page, form.getByLabel('category'), 'groceries-and-everything-else-from-the-big-store')
      await form.getByRole('button', { name: 'split between categories' }).click()
      await form.getByRole('group', { name: 'part 1' }).getByLabel('amount').fill('8')
      await form.getByRole('group', { name: 'part 2' }).getByLabel('amount').fill('88888888880.88')
      await expect(form.getByText('it adds up.')).toBeVisible()
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form.getByText('each split needs a category.')).toBeVisible()
      await looksRight(page, 'a split')
      await addCategory(page, form.getByRole('group', { name: 'part 2' }).getByLabel('category'), 'home')
      await form.getByLabel('note', { exact: true }).fill('a longer note about what this was for and why it was so much')
      await form.getByRole('button', { name: 'save' }).click()
      await expect(form).toBeHidden()
      await expect(page.getByRole('button', { name: /^a-shop/ })).toBeVisible()
      await looksRight(page, 'the register, with a toast')

      await page.getByRole('button', { name: /^a-shop/ }).click()
      await expect(sheet(page, 'edit transaction').getByRole('button', { name: 'delete' })).toBeVisible()
      await looksRight(page, 'editing')
    })
  })
}
