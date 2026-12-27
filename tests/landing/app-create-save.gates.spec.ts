/**
 * The wizard's last step, when part of the campaign wasn't saved (dev fixture, so only with
 * GATES_DEV_URL): the host sees what and why, "Try again" repeats only the saving, and "Open
 * campaign" appears once everything is saved. The API is answered here; nothing reaches a server.
 * Also the sign-in that drafting with AI needs.
 *   GATES_DEV_URL=http://localhost:3200 npx playwright test app-create-save
 */
import { test, expect, type Page } from '@playwright/test'
import { DESKTOP, DEV, expectAccessible } from './helpers'

/** The fixture's connected host (src/app/(app)/%5Fdev/create-campaign/fixture.tsx). */
const HOST = '0x3f9c4b1e8d2a7c6f5e0b9a8d7c6e5f4a3b2ca1e2'

async function openState(page: Page, state: string) {
  await page.goto(`${DEV}/_dev/create-campaign?state=${state}`, { waitUntil: 'load', timeout: 120_000 })
  await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready)
}

test.describe('the last step of /create-campaign (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only wizard states')
  // The first page load waits for the dev server to compile the route.
  test.describe.configure({ timeout: 180_000 })

  test('not saved: full-page axe 0, no horizontal scroll and a 44 px button, both themes, 390 and 1440 px', async ({ page }) => {
    await openState(page, 'created-not-saved')
    for (const size of [{ width: 390, height: 844 }, DESKTOP]) {
      await expectAccessible(page, { sizes: [size] })
      expect((await page.getByRole('button', { name: 'Try again' }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('not saved: names each part and the reason, and offers only Try again', async ({ page }) => {
    await openState(page, 'created-not-saved')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your campaign isn’t fully saved.')
    const panel = page.locator('[data-not-saved]')
    await expect(panel.getByRole('listitem')).toHaveText([
      /Cover image and descriptions.*Not saved/,
      /“Verified humans only”.*Not saved/,
      /Task 1: Join the Example Discord server.*Not saved/,
      /Task 2: Follow @example on X.*Not saved/,
      /Task 3: Send 0\.001 Sepolia ETH.*Not saved/,
      /The required verified-human task.*Not saved/,
    ])
    await expect(panel.getByRole('alert')).toContainText('Approve the sign-in message in your wallet, then try again.')
    await expect(page.locator('main').getByRole('button')).toHaveText(['Try again'])
    await expect(page.locator('[data-go-live]')).toHaveCount(0)
  })

  test('Try again repeats only what isn’t saved, then the campaign can be opened', async ({ page }) => {
    const sent: { path: string; body: Record<string, unknown> }[] = []
    let detailsFail = true
    await page.route('**/api/auth/session', (r) => r.fulfill({ json: { address: HOST } }))
    await page.route(/\/api\/(campaigns\/12\/image|campaign-task-metadata)$/, (r) => {
      const path = new URL(r.request().url()).pathname
      sent.push({ path, body: r.request().postDataJSON() })
      return path.endsWith('/image') && detailsFail
        ? r.fulfill({ status: 503, json: { error: 'Could not read the campaign from the network. Please try again.' } })
        : r.fulfill({ json: { success: true } })
    })
    await openState(page, 'created-not-saved')
    const panel = page.locator('[data-not-saved]')

    // The task settings go through, the details don't.
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(panel.getByRole('listitem')).toHaveText([/Cover image and descriptions/, /“Verified humans only”/])
    await expect(panel.getByRole('alert')).toContainText('Could not read the campaign from the network.')
    await expect(page.getByRole('button', { name: 'Open campaign' })).toHaveCount(0)
    expect(sent.map((s) => s.path)).toEqual(['/api/campaigns/12/image', ...Array(4).fill('/api/campaign-task-metadata')])

    detailsFail = false
    sent.length = 0
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('button', { name: 'Open campaign' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your campaign is a draft.')
    await expect(panel).toHaveCount(0)
    expect(sent.map((s) => [s.path, s.body.humanityGated])).toEqual([['/api/campaigns/12/image', true]])
  })

  test('Try again without a session or a wallet says to connect it', async ({ page }) => {
    await page.route('**/api/auth/session', (r) => r.fulfill({ json: { address: null } }))
    await openState(page, 'created-not-saved')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.locator('[data-not-saved]').getByRole('alert')).toContainText('Connect your wallet, then try again.')
    await expect(page.locator('[data-not-saved]').getByRole('listitem')).toHaveCount(6)
  })

  test('drafting with AI asks for a sign-in first, and sends no description without one', async ({ page }) => {
    let answerSession = () => {}
    const asked = new Promise<void>((resolve) => (answerSession = resolve))
    await page.route('**/api/auth/session', async (r) => {
      await asked
      await r.fulfill({ json: { address: null } })
    })
    const sent: string[] = []
    page.on('request', (r) => {
      if (r.headers()['next-action']) sent.push(r.url())
    })
    await openState(page, 'details')
    const panel = page.locator('[data-ai-draft]')
    await panel.getByLabel('Describe your project').fill('Example is a lending protocol on Sepolia.')
    await panel.getByRole('button', { name: 'Draft my campaign' }).click()
    await expect(panel.getByRole('status')).toContainText('Checking your sign-in…')
    answerSession()
    await expect(panel.getByRole('alert')).toContainText('Connect your wallet, then try again.')
    await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible()
    expect(sent).toEqual([])
  })

  test('the review lists the last step as saving, with no transaction', async ({ page }) => {
    await openState(page, 'review')
    const steps = page.getByRole('region', { name: 'What happens when you click Create' })
    await expect(steps.getByRole('listitem').last()).toContainText('Save the image, descriptions and task settings (no transaction)')
  })

  test('Continue to review only shows the review; Create campaign is what submits', async ({ page }) => {
    await openState(page, 'rewards-locked')
    await page.evaluate(() => {
      const w = window as unknown as { submits: number }
      w.submits = 0
      document.addEventListener('submit', () => (w.submits += 1), true)
    })
    const submits = () => page.evaluate(() => (window as unknown as { submits: number }).submits)
    await page.getByRole('button', { name: 'Continue to review' }).click()
    const create = page.getByRole('button', { name: /^(Create campaign|Finish setup)$/ })
    await expect(create).toBeVisible()
    expect(await submits()).toBe(0)
    await create.click()
    expect(await submits()).toBe(1)
  })
})
