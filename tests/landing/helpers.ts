/** Shared by the Playwright gates in this folder. */
import { expect, type Page } from '@playwright/test'

export const THEMES = ['obsidian', 'porcelain'] as const
export type Theme = (typeof THEMES)[number]

export const PHONE = { width: 375, height: 812 }
export const DESKTOP = { width: 1440, height: 900 }
export const SIZES = [{ width: 320, height: 640 }, PHONE, { width: 768, height: 1024 }, DESKTOP]

/** A server that shows the /_dev fixture pages: a finished build started with GATES_FIXTURES=1 (what
 * scripts/checks.sh does), or a dev server. Without either they are a 404. */
export const DEV = process.env.GATES_DEV_URL

/** Sets the remembered theme before any page script runs (as a returning visitor would have it). */
export async function remember(page: Page, theme: Theme) {
  await page.addInitScript((t) => {
    try {
      localStorage.setItem('dd-theme', t)
    } catch {}
  }, theme)
}

/** Marketing pages: loaded, network quiet, fonts in. */
export async function open(page: Page, path = '/') {
  await page.goto(path, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
}

/** App pages keep connections open (WalletConnect, polling), so they never reach networkidle:
 * wait for the load event and the hydrated account pill instead. */
export async function openApp(page: Page, path: string) {
  await page.goto(path, { waitUntil: 'load' })
  await page.locator('[data-account-pill]:not([data-account-pill="loading"])').first().waitFor({ state: 'attached', timeout: 15_000 })
  await page.evaluate(() => document.fonts.ready)
}

/** What the header toggle does, on the open page (its click is tested on its own). */
async function switchTheme(page: Page, theme: Theme) {
  await page.evaluate((t) => {
    localStorage.setItem('dd-theme', t)
    document.documentElement.dataset.ddTheme = t
    window.dispatchEvent(new CustomEvent('dappdrop:themechange', { detail: { theme: t } }))
  }, theme)
}

/** axe (WCAG 2.2 AA + best practice) on the whole page: "rule: selectors" per violation. */
export async function axe(page: Page, { settle = false } = {}) {
  // Mid-fade, axe measures blended colours. Colour transitions always finish first; `settle` also
  // waits for the opening animation of a dialog. Endless ones (a spinner) and scroll-linked ones
  // have no finite end, so they are never waited for. Nor are those on elements that aren't rendered:
  // inside a closed <details> a transition can start, but the browser never plays it to its end.
  // One round isn't enough: when a colour is inherited, the element inside starts its own transition
  // only as the outer one ends. The limit is for a page that never stops starting new ones.
  await page.evaluate(async (all) => {
    for (let round = 0; round < 20; round++) {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      const running = document
        .getAnimations()
        .filter((a) => all || a instanceof CSSTransition)
        .filter((a) => a.playState !== 'finished')
        .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity))
        .filter((a) => (a.effect as KeyframeEffect).target?.checkVisibility())
      if (running.length === 0) return
      await Promise.all(running.map((a) => a.finished.catch(() => undefined)))
    }
  }, settle)
  if (!(await page.evaluate(() => 'axe' in window))) await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') })
  return page.evaluate(async () => {
    // The dev server's own overlay (<nextjs-portal>, its "N Issues" badge) never ships and appears
    // mid-test, so it is left out.
    // @ts-expect-error axe is injected above
    const r = await window.axe.run({ include: [document], exclude: [['nextjs-portal']] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] } })
    return r.violations.map((v: { id: string; nodes: { target: string[] }[] }) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  })
}

export const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/**
 * The open page, in both themes and at every size given: axe 0 and no horizontal scroll. One load
 * covers them all, because no app page picks its layout in JavaScript (the marketing pages do:
 * load those once per size). Reports every combination that fails, not only the first.
 */
export async function expectAccessible(page: Page, { sizes, settle }: { sizes?: { width: number; height: number }[]; settle?: boolean } = {}) {
  for (const size of sizes ?? [page.viewportSize()!]) {
    await page.setViewportSize(size)
    for (const theme of THEMES) {
      await switchTheme(page, theme)
      const at = `${theme} at ${size.width} px`
      expect.soft(await axe(page, { settle }), `axe, ${at}`).toEqual([])
      expect.soft(await overflow(page), `horizontal scroll, ${at}`).toBe(0)
    }
  }
}
