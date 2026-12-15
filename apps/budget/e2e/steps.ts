import type { Page } from '@playwright/test'

import { expect } from './fixtures.ts'

/** An open sheet, by its title. */
export const sheet = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true })

/** Adds an account from the accounts screen. */
export async function addAccount(page: Page, name: string, amount: string) {
  await page.getByRole('button', { name: 'add account' }).click()
  const form = sheet(page, 'add account')
  await form.getByLabel('name').fill(name)
  await form.getByLabel('amount').fill(amount)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

/** Adds a category from inside a form, the way someone new to the app would. */
export async function addCategory(page: Page, select: ReturnType<Page['getByLabel']>, name: string) {
  await select.selectOption('add a category…')
  const form = sheet(page, 'add category')
  await form.getByLabel('name').fill(name)
  await form.getByRole('button', { name: 'save' }).click()
  await expect(form).toBeHidden()
}

/**
 * Waits until this device has saved its own copy of something the app reads, named by the start of
 * its query key. That the server was asked isn't enough: the answer still has to arrive.
 */
export async function copied(page: Page, what: string) {
  const isSaved = () =>
    page.evaluate(async (what) => {
      const done = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error!)
        })
      for (const { name } of await indexedDB.databases()) {
        if (!name?.startsWith('budget:')) continue
        const db = await done(indexedDB.open(name))
        const keys = await done(db.transaction('cache').objectStore('cache').getAllKeys())
        db.close()
        if (keys.some((key) => String(key).startsWith(`["${what}"`))) return true
      }
      return false
    }, what)
  await expect.poll(isSaved, `a saved copy of "${what}"`).toBe(true)
}
