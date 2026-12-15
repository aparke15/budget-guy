import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

import { expect, TABS, test } from './fixtures.ts'
import { looksRight } from './looks.ts'

/*
 * Every tab in every theme, at phone size: nothing spills off the side, nothing is logged as an
 * error (the fixtures check that), and axe finds nothing wrong, which across themes is mostly about
 * whether each one's colors can be read.
 */

// The themes are data in @kit/theme. Read here as data too, so a new theme is covered without an edit.
const themes = JSON.parse(readFileSync(new URL('../../../packages/theme/src/themes.json', import.meta.url), 'utf8')) as { id: string }[]

type App = { open(path?: string): Promise<void>; tab(name: string): ReturnType<Page['getByRole']> }

async function everyTab(page: Page, app: App, theme: string) {
  await app.open()
  for (const { name } of TABS) {
    await app.tab(name).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await looksRight(page, `${theme}, ${name}`)
  }
  // The sheet covers the screen, so it's a screen of its own.
  await page.getByRole('button', { name: 'add transaction' }).click()
  await expect(page.getByRole('dialog', { name: 'add transaction' })).toBeVisible()
  await looksRight(page, `${theme}, add transaction`)
}

for (const { id } of themes) {
  test(`every tab in the ${id} theme`, async ({ page, app }) => {
    await page.addInitScript((choice) => localStorage.setItem('theme', choice), JSON.stringify({ name: id }))
    await everyTab(page, app, id)
    await expect(page.locator('html')).toHaveAttribute('data-theme', id)
  })
}

for (const colorScheme of ['dark', 'light'] as const) {
  test.describe(`on a ${colorScheme} device`, () => {
    test.use({ colorScheme })
    test('every tab in the theme that follows the device', async ({ page, app }) => {
      await everyTab(page, app, `system (${colorScheme})`)
      await expect(page.locator('html')).toHaveAttribute('data-scheme', colorScheme)
    })
  })
}

test('the theme picker fits and reads well', async ({ page, app }) => {
  await app.open('/more')
  await page.getByRole('button', { name: /^theme: .* change it$/ }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await looksRight(page, 'theme picker')
})
