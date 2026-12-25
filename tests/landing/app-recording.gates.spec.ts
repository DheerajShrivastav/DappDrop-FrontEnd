/**
 * Gates for a task that is checked but not on-chain yet, on the campaign page's dev fixtures
 * (/_dev/campaign, a 404 in production):
 *   GATES_DEV_URL=http://localhost:3200 npx playwright test app-recording
 */
import { test, expect, type Page } from '@playwright/test'
import { DESKTOP, DEV, expectAccessible } from './helpers'

const PHONE_390 = { width: 390, height: 844 }

async function open(page: Page, state: string) {
  await page.setViewportSize(DESKTOP)
  await page.goto(`${DEV}/_dev/campaign?state=${state}`, { waitUntil: 'load', timeout: 120_000 })
  await page.locator('.cp-row').first().waitFor({ timeout: 60_000 })
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 30_000 }).catch(() => {})
  await page.evaluate(() => document.fonts.ready)
}

test.describe('a checked task that isn’t recorded yet (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only states')
  test.describe.configure({ timeout: 180_000 })

  for (const state of ['p-recording', 'p-record-from-wallet']) {
    test(`${state}: axe 0, no horizontal scroll and 44 px buttons, both themes, 390 and 1440 px`, async ({ page }) => {
      await open(page, state)
      for (const size of [PHONE_390, DESKTOP]) {
        await expectAccessible(page, { sizes: [size], settle: true })
        const dialog = page.getByRole('alertdialog')
        const buttons = (await dialog.count()) ? dialog.getByRole('button') : page.getByRole('button', { name: /^Check again/ })
        for (const b of await buttons.all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
    })
  }

  test('still being recorded: the row says so, that it is free, and how to look again', async ({ page }) => {
    await open(page, 'p-recording')
    const row = page.locator('[data-task-state="waiting"]')
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('This task is still being recorded. Check again in a minute. It’s free.')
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
    await expect(row).toContainText('This task isn’t recorded yet.')
    await expect(row.getByRole('button', { name: /^Check again/ })).toBeEnabled()
  })
})
