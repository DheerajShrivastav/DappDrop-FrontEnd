/**
 * A campaign that was started but isn't fully set up (dev fixtures, so only with GATES_DEV_URL):
 * the notice above the form says what's next, and nothing can be sent while it isn't clear what the
 * last transaction did. The dashboard and the campaign page lead back to the form. What counts as
 * done is unit-tested in setup-progress.test.ts.
 *   GATES_DEV_URL=http://localhost:3200 npx playwright test app-create-setup
 */
import { test, expect, type Page } from '@playwright/test'
import { DESKTOP, DEV, expectAccessible } from './helpers'

/** The example hosts and drafts (src/app/(app)/%5Fdev/list and /campaign). */
const DASHBOARD = { host: '0x3f9c00000000000000000000000000000000a1e2', draft: '204' }
const CAMPAIGN = { host: '0x51e2000000000000000000000000000000007bd0', draft: '9000' }

async function openState(page: Page, state: string) {
  await page.goto(`${DEV}/_dev/create-campaign?state=${state}`, { waitUntil: 'load', timeout: 120_000 })
  await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready)
}
const finish = (page: Page) => page.getByRole('button', { name: 'Finish setup' })

/** Leave a setup of this campaign in the browser, as the form would for this wallet. */
async function startSetup(page: Page, wallet: string, campaignId: string) {
  await openState(page, 'kept')
  await page.getByRole('textbox', { name: 'Campaign name' }).fill('Example quest')
  const saved = () => page.evaluate(() => Object.entries(localStorage).find(([k]) => k.startsWith('dappdrop:campaign-draft:')))
  await expect.poll(saved).toBeTruthy()
  const [key, text] = (await saved())!
  const setup = { campaignId, startTime: 1, endTime: 2, done: ['create'], sending: null }
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key.replace(/0x\w+$/, wallet), JSON.stringify({ ...JSON.parse(text), setup })])
}

test.describe('continuing a campaign’s setup (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only wizard states')
  // The first page load waits for the dev server to compile the route.
  test.describe.configure({ timeout: 180_000 })

  for (const [state, buttons] of Object.entries({
    'review-retry': ['Start over'],
    'setup-confirming': [],
    'setup-unsure': ['Check again', 'I didn’t confirm it'],
    'setup-ended': ['Start over'],
  })) {
    test(`${state}: full-page axe 0, no horizontal scroll and 44 px buttons, both themes, 390 and 1440 px`, async ({ page }) => {
      await openState(page, state)
      for (const size of [{ width: 390, height: 844 }, DESKTOP]) {
        await expectAccessible(page, { sizes: [size] })
        for (const name of buttons) expect((await page.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
      }
    })
  }

  test('says what’s next; starting over says the campaign stays', async ({ page }) => {
    await openState(page, 'review-retry')
    await expect(page.getByRole('status').filter({ hasText: 'Campaign #12 isn’t finished' })).toContainText('Next: lock the reward.')
    await expect(finish(page)).toBeEnabled()
    await page.getByRole('button', { name: 'Start over' }).click()
    await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toContainText('Campaign #12 stays on the blockchain as a draft; you can cancel it on its page.')
  })

  test('a payment that’s being confirmed: nothing can be sent, and the transaction is one click away', async ({ page }) => {
    await openState(page, 'setup-confirming')
    await expect(page.getByRole('status').filter({ hasText: 'still being confirmed' })).toContainText('Don’t send it again.')
    await expect(page.getByRole('link', { name: 'See the transaction' })).toHaveAttribute('href', /\/tx\/0x(5c){32}$/)
    await expect(finish(page)).toBeDisabled()
    await expect(finish(page)).toHaveAccessibleDescription('Your last transaction isn’t confirmed yet.')
    await expect(page.getByRole('button', { name: /^Edit/ })).toHaveCount(0)
  })

  test('a payment that may not have been sent: the host is asked before anything is sent again', async ({ page }) => {
    await openState(page, 'setup-unsure')
    const notice = page.getByRole('status').filter({ hasText: 'We can’t tell if your payment went through' })
    await expect(notice).toContainText('Sending it again when it did go through pays twice.')
    await expect(finish(page)).toBeDisabled()
    await notice.getByRole('button', { name: 'I didn’t confirm it' }).click()
    await expect(page.getByText('Next: lock the reward.')).toBeVisible()
    await expect(finish(page)).toBeEnabled()
  })

  test('its end time has passed: leads to the campaign’s page to cancel it', async ({ page }) => {
    await openState(page, 'setup-ended')
    await expect(page.getByText('Campaign #12’s end time has passed')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Go to campaign #12' })).toHaveAttribute('href', '/campaign/12')
    await expect(finish(page)).toBeDisabled()
  })

  test('the dashboard and the campaign page offer Continue setup, not Open', async ({ page }) => {
    await startSetup(page, DASHBOARD.host, DASHBOARD.draft)
    await page.goto(`${DEV}/_dev/list?view=dashboard`, { waitUntil: 'load', timeout: 120_000 })
    await expect(page.getByRole('link', { name: /^Continue setup/ })).toHaveAttribute('href', '/create-campaign')

    await page.goto(`${DEV}/_dev/campaign?state=h-draft`, { waitUntil: 'load', timeout: 120_000 })
    const step = page.locator('[data-step="opened"]')
    await expect(step.getByRole('button', { name: 'Open campaign' })).toBeVisible({ timeout: 60_000 })

    await startSetup(page, CAMPAIGN.host, CAMPAIGN.draft)
    await page.goto(`${DEV}/_dev/campaign?state=h-draft`, { waitUntil: 'load', timeout: 120_000 })
    await expect(step.getByRole('link', { name: 'Continue setup' })).toHaveAttribute('href', '/create-campaign', { timeout: 60_000 })
    await expect(step.getByRole('button', { name: 'Open campaign' })).toHaveCount(0)
    await expectAccessible(page, { sizes: [{ width: 390, height: 844 }, DESKTOP] })
  })
})
