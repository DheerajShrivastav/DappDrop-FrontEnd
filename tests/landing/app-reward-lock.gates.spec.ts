import { expect, test } from '@playwright/test'

/**
 * What the pages say about the locked reward, and "Take back what's left", on the dev fixtures
 * (GATES_DEV_URL points at a dev server). The rules themselves are unit-tested in
 * src/lib/reward-lock.test.ts and src/lib/take-back.test.ts.
 */
const DEV = process.env.GATES_DEV_URL

test.describe('locked reward and take back (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only states')
  test.describe.configure({ timeout: 180_000 })

  test('a draft with nothing locked can’t be opened from the page', async ({ page }) => {
    await page.goto(`${DEV}/_dev/campaign?state=h-draft-no-reward`)
    await expect(page.locator('[data-host-bar]')).toContainText('No reward is locked')
    await expect(page.getByRole('button', { name: 'Open campaign' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Start a new campaign' })).toHaveAttribute('href', '/create-campaign')
  })

  for (const state of ['p-no-reward', 'p-no-reward-ended', 'h-open-no-reward', 'h-ended-no-reward']) {
    test(`${state}: says “No reward locked” and promises nothing`, async ({ page }) => {
      await page.goto(`${DEV}/_dev/campaign?state=${state}`)
      const body = page.locator('main .cp')
      await expect(body).toContainText('No reward locked')
      await expect(body).not.toContainText(/held in escrow|funded|2,500 EXAMPLE|List public/)
    })
  }

  test('the take-back button is dated until the 30 days are over, then live', async ({ page }) => {
    const button = page.getByRole('button', { name: 'Take back 1,250 EXAMPLE' })
    await page.goto(`${DEV}/_dev/campaign?state=h-take-back-wait`)
    await expect(button).toBeDisabled()
    await expect(page.locator('[data-take-back]')).toContainText(/From \d+ \w+/)
    await page.goto(`${DEV}/_dev/campaign?state=h-take-back`)
    await expect(button).toBeEnabled()
  })

  test('a cancelled NFT campaign offers the NFTs, and says they went back only once they did', async ({ page }) => {
    await page.goto(`${DEV}/_dev/campaign?state=h-cancelled-nft`)
    await expect(page.getByRole('button', { name: 'Take back 130 NFTs' })).toBeEnabled()
    await expect(page.locator('main .cp')).not.toContainText(/went back|refunded/)
    await page.goto(`${DEV}/_dev/campaign?state=h-cancelled-nft-done`)
    await expect(page.locator('main .cp')).toContainText('its NFTs went back to you')
  })

  test('the dashboard leads to the take-back step, and cards say when nothing is locked', async ({ page }) => {
    await page.goto(`${DEV}/_dev/list?view=dashboard&state=no-reward`)
    await expect(page.getByRole('link', { name: /^Take back\s*: Example: Closed/ })).toHaveAttribute('href', '/campaign/304#take-back')
    await page.goto(`${DEV}/_dev/list?view=campaigns&state=no-reward`)
    await expect(page.getByText('No reward locked').first()).toBeVisible()
  })
})
