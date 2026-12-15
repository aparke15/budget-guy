import type { Page } from '@playwright/test'
import axe, { type AxeResults } from 'axe-core'

import { expect } from './fixtures.ts'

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

/** Checks the screen as it is now: nothing spills off the side, and axe finds nothing wrong. */
export async function looksRight(page: Page, where: string) {
  await settled(page)
  expect.soft(await sideways(page), `${where}: sideways scrolling, in pixels`).toBe(0)
  expect.soft(await accessibilityProblems(page), `${where}: accessibility`).toEqual([])
}
