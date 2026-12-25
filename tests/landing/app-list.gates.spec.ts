/**
 * 08-site phase 2, Builder B: /campaigns, /dashboard, /admin and /humanity-callback.
 * Run against a production build: npm run build && npm run test:gates
 *
 * axe covers the FULL page (header and footer included), in both themes, at 320 / 375 / 768 /
 * 1440 px. The wallet-only states (the claim strip, a host's dashboard) are
 * checked on the dev fixture route /_dev/list (see landing-studio/08-site/build/phase2-B-handoff.md);
 * in production that route must 404.
 */
import { test, expect, type Page } from '@playwright/test'
import { deployedCampaignCount } from './deployment'
import { DESKTOP, PHONE, SIZES, expectAccessible, openApp, remember } from './helpers'

/** /campaigns has settled: the list, an empty state or the error state (never just skeletons). */
async function campaignsSettled(page: Page) {
  await page.locator('section[aria-label="Campaign list"] :is(ul, h2, [data-error-state])').first().waitFor({ timeout: 30_000 })
  await expect(page.locator('section[aria-label="Campaign list"] [aria-busy="true"]')).toHaveCount(0)
}

test.describe('app list + dashboard (08-site phase 2, Builder B)', () => {
  test('/campaigns: full-page axe 0 and no horizontal scroll, both themes, 320 to 1440 px', async ({ page }) => {
    await openApp(page, '/campaigns')
    await campaignsSettled(page)
    await expectAccessible(page, { sizes: SIZES })
  })

  test('/dashboard, not connected: full-page axe 0 and no horizontal scroll, both themes, 320 to 1440 px', async ({ page }) => {
    await openApp(page, '/dashboard')
    await expect(page.getByRole('heading', { level: 2, name: 'Connect the wallet you host with.' })).toBeVisible()
    await expectAccessible(page, { sizes: SIZES })
  })

  for (const path of ['/admin', '/humanity-callback']) {
    test(`${path}: one h1, full-page axe 0 and no horizontal scroll, both themes, 375 and 1440 px`, async ({ page }) => {
      await openApp(page, path)
      await expect(page.locator('main h1')).toHaveCount(1)
      await expectAccessible(page, { sizes: [PHONE, DESKTOP] })
    })
  }

  test('/campaigns: one h1 and the testnet lead', async ({ page }) => {
    await openApp(page, '/campaigns')
    await campaignsSettled(page)
    await expect(page.locator('main h1')).toHaveText('Campaigns')
    await expect(page.locator('main')).toContainText('Sepolia testnet')
  })

  // Every deployment starts with no campaigns (ids restart at 1, and its entrypoint hides
  // nothing in src/config/hidden-campaigns.ts): the honest empty state, never invented cards.
  test('/campaigns matches the deployment: "No live campaigns yet" while it has none, else campaign cards', async ({ page }) => {
    const count = await deployedCampaignCount()
    await openApp(page, '/campaigns')
    await campaignsSettled(page)
    const list = page.locator('section[aria-label="Campaign list"]')
    if (count === 0) {
      await expect(list.getByRole('heading', { name: 'No live campaigns yet.' })).toBeVisible()
      await expect(list.getByRole('link', { name: 'Start a campaign' })).toHaveAttribute('href', '/create-campaign')
      await expect(list.getByRole('link', { name: 'how it works' })).toHaveAttribute('href', '/how-it-works')
      await expect(list.locator('a[href^="/campaign/"]')).toHaveCount(0)
      // Nothing hidden either: the toggle only exists when there are hidden test runs.
      await expect(page.getByRole('button', { name: 'Show them' })).toHaveCount(0)
    } else {
      await expect(list.locator('a[href^="/campaign/"]').first()).toBeVisible()
    }
  })

  test('/campaigns: the filters are named controls and work from the keyboard', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, '/campaigns')
    await campaignsSettled(page)
    const search = page.getByRole('searchbox', { name: 'Search campaigns' })
    await expect(search).toBeVisible()
    for (const name of ['Reward', 'Payout', 'Sort']) await expect(page.getByRole('combobox', { name }).first()).toBeVisible()
    const all = page.getByRole('radio', { name: /^All · \d+$/ })
    await all.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: /^Open · \d+$/ })).toBeChecked()
    // Phone: Status + "More filters" (a disclosure).
    await page.setViewportSize({ width: 375, height: 812 })
    const more = page.getByRole('button', { name: 'More filters' })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('combobox', { name: 'Payout' }).last()).toBeVisible()
  })

  test('/dashboard: no redirect for a disconnected visitor (APP-12)', async ({ page }) => {
    await openApp(page, '/dashboard')
    await expect(page.getByRole('heading', { level: 2, name: 'Connect the wallet you host with.' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(new URL(page.url()).pathname).toBe('/dashboard')
    await expect(page.locator('main h1')).toHaveText('Your campaigns')
    await expect(page.getByRole('main').getByRole('button', { name: 'Connect wallet' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Start a campaign' })).toHaveAttribute('href', '/create-campaign')
  })

  test('/humanity-callback opened directly: an honest state instead of a crash', async ({ page }) => {
    await openApp(page, '/humanity-callback')
    await expect(page.locator('#__next_error__')).toHaveCount(0)
    // Refine pass: the H1 names the page; it says "Verifying" only while something is verifying.
    await expect(page.locator('main h1')).toHaveText('Humanity check')
    const state = process.env.NEXT_PUBLIC_HUMANITY_CLIENT_ID ? /The humanity check didn’t go through\./ : /The humanity check isn’t set up here\./
    await expect(page.getByRole('heading', { level: 2, name: state })).toBeVisible()
  })

  // The build has to carry the Humanity settings (placeholders are enough), as the live site does:
  // its SDK writes its own theme on <html> once the page has loaded.
  test('the light theme stays on once an app page has loaded, and after moving to another', async ({ page }) => {
    expect(process.env.NEXT_PUBLIC_HUMANITY_CLIENT_ID, 'build and run with the Humanity placeholders').toBeTruthy()
    await remember(page, 'porcelain')
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, '/campaigns')
    await expect(page.locator('html')).toHaveAttribute('data-theme', /light|dark/) // the SDK has written
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    expect(await background()).toBe('rgb(244, 241, 234)')
    await page.locator('a[href="/create-campaign"]:visible').first().click()
    await page.waitForURL('**/create-campaign')
    expect(await background()).toBe('rgb(244, 241, 234)')
  })

  test('the list fixture route is unreachable in a production build', async ({ request }) => {
    const res = await request.get('/_dev/list?view=dashboard')
    expect(res.status()).toBe(404)
    expect(await res.text()).not.toContain('Example: Testnet launch quest')
  })
})
