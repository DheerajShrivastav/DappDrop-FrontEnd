/**
 * 08-site phase 2, Builder B: /campaigns, /dashboard, /admin and /humanity-callback.
 * Run against a production build: npm run build && npm run test:gates
 *
 * Unlike the phase 1 shell gates, axe here covers the FULL page (body included), in both themes,
 * at 320 / 375 / 768 / 1440 px. The wallet-only states (the claim strip, a host's dashboard) are
 * checked on the dev fixture route /_dev/list (see landing-studio/08-site/build/phase2-B-handoff.md);
 * in production that route must 404.
 */
import { test, expect, type Page } from '@playwright/test'
import { deployedCampaignCount } from './deployment'

const AXE = require.resolve('axe-core/axe.min.js')
const THEMES = ['obsidian', 'porcelain'] as const
const WIDTHS = [
  [320, 640],
  [375, 812],
  [768, 1024],
  [1440, 900],
] as const

async function remember(page: Page, theme: string) {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('dd-theme', t)
    } catch {}
  }, theme)
}

async function openApp(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'load' })
  await page.locator('[data-account-pill]:not([data-account-pill="loading"])').first().waitFor({ state: 'attached', timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready)
}

/** /campaigns has settled: the list, an empty state or the error state (never just skeletons). */
async function campaignsSettled(page: Page) {
  await page.locator('section[aria-label="Campaign list"] :is(ul, h2, [data-error-state])').first().waitFor({ timeout: 30_000 })
  await expect(page.locator('section[aria-label="Campaign list"] [aria-busy="true"]')).toHaveCount(0)
}

async function axe(page: Page) {
  await page.addScriptTag({ path: AXE })
  return page.evaluate(async () => {
    // @ts-expect-error axe is injected above
    // The dev server's own overlay (<nextjs-portal>, its "N Issues" badge) never ships and isn't
    // page DOM: with the CI WalletConnect placeholder, Reown logs "Origin … not found on Allowlist"
    // and the badge appears mid-test. Excluded so a dev-tooling a11y bug can't fail a fixture.
    const r = await window.axe.run({ include: [document], exclude: [['nextjs-portal']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
    return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  })
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth)

test.describe('app list + dashboard (08-site phase 2, Builder B)', () => {
  for (const t of THEMES) {
    for (const [width, height] of WIDTHS) {
      test(`/campaigns · ${t} · ${width} px: full-page axe 0, no horizontal overflow`, async ({ page }) => {
        await remember(page, t)
        await page.setViewportSize({ width, height })
        await openApp(page, '/campaigns')
        await campaignsSettled(page)
        expect(await axe(page)).toEqual([])
        expect(await noOverflow(page)).toBe(true)
      })

      test(`/dashboard · ${t} · ${width} px: the in-place connect state, full-page axe 0, no overflow`, async ({ page }) => {
        await remember(page, t)
        await page.setViewportSize({ width, height })
        await openApp(page, '/dashboard')
        await expect(page.getByRole('heading', { level: 2, name: 'Connect the wallet you host with.' })).toBeVisible()
        expect(await axe(page)).toEqual([])
        expect(await noOverflow(page)).toBe(true)
      })
    }

    for (const path of ['/admin', '/humanity-callback']) {
      for (const [width, height] of [WIDTHS[1], WIDTHS[3]]) {
        test(`${path} · ${t} · ${width} px: full-page axe 0, no overflow`, async ({ page }) => {
          await remember(page, t)
          await page.setViewportSize({ width, height })
          await openApp(page, path)
          await expect(page.locator('main h1')).toHaveCount(1)
          expect(await axe(page)).toEqual([])
          expect(await noOverflow(page)).toBe(true)
        })
      }
    }
  }

  test('/campaigns: one h1, the testnet lead, and no placeholder data', async ({ page }) => {
    await openApp(page, '/campaigns')
    await campaignsSettled(page)
    await expect(page.locator('main h1')).toHaveText('Campaigns')
    await expect(page.locator('main')).toContainText('Sepolia testnet')
    const text = await page.locator('main').innerText()
    expect(text).not.toMatch(/Reward TBD|600 × 400|Reward for /)
  })

  // The v0.7.0 redeploy launched with no campaigns (ids restart at 1, and its entrypoint hides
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

  test('/dashboard: no redirect and no toast for a disconnected visitor (APP-12)', async ({ page }) => {
    await openApp(page, '/dashboard')
    await expect(page.getByRole('heading', { level: 2, name: 'Connect the wallet you host with.' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(new URL(page.url()).pathname).toBe('/dashboard')
    await expect(page.locator('main h1')).toHaveText('Your campaigns')
    await expect(page.getByRole('main').getByRole('button', { name: 'Connect wallet' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: 'Start a campaign' })).toHaveAttribute('href', '/create-campaign')
    await expect(page.getByText('Unauthorized')).toHaveCount(0)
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
