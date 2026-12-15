import type { Page } from '@playwright/test'
import axe, { type AxeResults } from 'axe-core'
import { readFileSync } from 'node:fs'

import { expect, TABS, test } from './fixtures.ts'

/*
 * Every tab in every theme, at phone size: nothing spills off the side, nothing is logged as an
 * error (the fixtures check that), and axe finds nothing wrong, which across themes is mostly about
 * whether each one's colors can be read.
 */

// The themes are data in @kit/theme. Read here as data too, so a new theme is covered without an edit.
const themes = JSON.parse(readFileSync(new URL('../../../packages/theme/src/themes.json', import.meta.url), 'utf8')) as { id: string }[]

/** How far the page can be scrolled sideways. Zero when everything fits. */
const sideways = (page: Page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - document.documentElement.clientWidth)

/**
 * What axe finds wrong with the page as it is now. axe is put on the page once and asked each time,
 * which takes a tenth as long as loading it for every scan.
 */
async function accessibilityProblems(page: Page): Promise<string[]> {
  if (!(await page.evaluate(() => 'axe' in window))) await page.evaluate(axe.source)
  const { violations } = await page.evaluate(
    () =>
      // Left out: the theme buttons are named "paper theme" and "theme: paper. change it" for screen
      // readers, which isn't word for word what they show. Take that rule out of here once they are.
      (window as unknown as { axe: typeof axe }).axe.run(document, { rules: { 'label-content-name-mismatch': { enabled: false } }, resultTypes: ['violations'] }) as Promise<AxeResults>,
  )
  return violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}: ${node.failureSummary}`))
}

/** Waits until nothing is moving or fading. Halfway through, colors are a blend that nobody is meant to read. */
const settled = (page: Page) =>
  page.evaluate(async () => {
    const ending = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    await Promise.allSettled(ending.map((animation) => animation.finished))
  })

async function looksRight(page: Page, where: string) {
  await settled(page)
  expect.soft(await sideways(page), `${where}: sideways scrolling, in pixels`).toBe(0)
  expect.soft(await accessibilityProblems(page), `${where}: accessibility`).toEqual([])
}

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
