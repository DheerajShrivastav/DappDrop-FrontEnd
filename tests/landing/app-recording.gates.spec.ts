/**
 * Gates for a task that is checked but not on-chain yet, on the campaign page's dev fixtures
 * (/_dev/campaign, a 404 in production):
 *   GATES_DEV_URL=http://localhost:3200 npx playwright test app-recording
 */
import { test, expect, type Page } from '@playwright/test'

const AXE = require.resolve('axe-core/axe.min.js')
const DEV = process.env.GATES_DEV_URL
const THEMES = ['obsidian', 'porcelain'] as const

async function open(page: Page, state: string, { theme = 'obsidian', width = 1440, height = 900 } = {}) {
  await page.addInitScript((t) => localStorage.setItem('dd-theme', t), theme)
  await page.setViewportSize({ width, height })
  await page.goto(`${DEV}/_dev/campaign?state=${state}`, { waitUntil: 'load', timeout: 120_000 })
  await page.locator('.cp-row').first().waitFor({ timeout: 60_000 })
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 30_000 }).catch(() => {})
  await page.evaluate(() => document.fonts.ready)
}

async function axe(page: Page) {
  // Let a dialog's opening animation finish: mid-fade, axe measures blended colours.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
        .map((a) => a.finished.catch(() => undefined)),
    ),
  )
  await page.addScriptTag({ path: AXE })
  return page.evaluate(async () => {
    // @ts-expect-error axe is injected above
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
    return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  })
}

test.describe('a checked task that isn’t recorded yet (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only states')
  test.describe.configure({ timeout: 180_000 })

  for (const state of ['p-recording', 'p-record-from-wallet']) {
    for (const theme of THEMES) {
      for (const [width, height] of [[390, 844], [1440, 900]]) {
        test(`${state} · ${theme} · ${width} px: axe 0, no horizontal scroll, 44 px buttons`, async ({ page }) => {
          await open(page, state, { theme, width, height })
          expect(await axe(page)).toEqual([])
          expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
          const dialog = page.getByRole('alertdialog')
          const buttons = (await dialog.count()) ? dialog.getByRole('button') : page.getByRole('button', { name: /^Check again/ })
          for (const b of await buttons.all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        })
      }
    }
  }

  test('still being recorded: the row says it is checked, free, and how to look again', async ({ page }) => {
    await open(page, 'p-recording')
    const row = page.locator('[data-task-state="waiting"]')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('Your task is checked and still being recorded. Check again in a minute. It’s free.')
    await expect(row.getByRole('button', { name: 'Check again: Follow @example on X' })).toBeEnabled()
    await expect(row).not.toContainText('Couldn’t verify')
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
  })

  test('DappDrop can’t pay: the participant is asked first, with the reason, and can say no', async ({ page }) => {
    await open(page, 'p-record-from-wallet')
    const dialog = page.getByRole('alertdialog', { name: 'Record this task from your wallet?' })
    await expect(dialog).toContainText('today’s limit is reached')
    await expect(dialog).toContainText('pay the network fee')
    await expect(dialog.getByRole('button', { name: 'Open my wallet' })).toBeEnabled()
    await dialog.getByRole('button', { name: 'Not now' }).click()
    await expect(dialog).toHaveCount(0)
    const row = page.locator('[data-task-state="waiting"]')
    await expect(row).toContainText('Your task is checked, but not recorded yet.')
    await expect(row.getByRole('button', { name: /^Check again/ })).toBeEnabled()
  })
})
