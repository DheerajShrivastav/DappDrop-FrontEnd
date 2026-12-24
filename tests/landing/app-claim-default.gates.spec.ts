import { expect, test } from '@playwright/test'

/**
 * The claim panel as it ships by default: gas-free claiming is off (src/config/app.ts), so the only
 * way to claim shown is the person's own wallet. The gas-free states are in app-campaign.gates.spec.ts.
 */
const DEV = process.env.GATES_DEV_URL

test.describe('claiming with gas-free off (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only states')
  test.describe.configure({ timeout: 180_000 })

  test('one claim button, from your own wallet, and nothing about gas-free', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`${DEV}/_dev/campaign?state=p-claimable-wallet`)
    const actions = page.locator('[data-claim-actions]')
    await expect(actions).toHaveAttribute('data-claim-actions', 'wallet')
    await expect(actions.getByRole('button')).toHaveText(['Claim 250 EXAMPLE with my wallet'])
    await expect(actions.getByRole('button')).toBeEnabled()
    await expect(page.locator('[data-reward-state="claimable"]')).not.toContainText(/gas-free/i)
  })
})
