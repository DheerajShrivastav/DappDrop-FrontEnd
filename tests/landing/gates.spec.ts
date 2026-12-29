/**
 * QW-09 → 07-wow: release gates for the Monolith pages (/, /how-it-works, /security).
 * Run against a production build: npm run build && npm run test:gates
 *
 * Lighthouse (LCP/TBT/CLS/weight/requests) runs separately from lighthouserc.json; build-output
 * gates (static, first-load JS, no framer-motion/wagmi/rainbow) in scripts/check-landing-bundle.mjs;
 * contrast (both themes) in scripts/contrast-check.mjs. Build contract:
 * landing-studio/07-wow/build-contract.md.
 */
import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { DESKTOP, PHONE, SIZES, THEMES, expectAccessible, open, openApp, remember } from './helpers'

// 07-wow (2026-10-13): the Monolith homepage measured 5,741 px at 375 × 812 through the end of
// #final (the footer isn't counted), with the stub <VaultStage/>. The hard cap is that + 15 %.
// (The old long page's cap was 9,000 px through #start; that content now lives on /how-it-works.)
const HEIGHT_HARD = 6600
const DOM_MAX = 1200
const WORDS_MAX = 300
const PAGES = ['/', '/how-it-works', '/security'] as const
// 08-site (2026-10-16): the whole marketing site is Monolith-themed.
const SITE = [...PAGES, '/about', '/changelog'] as const

/** Records the theme and the body colour at DOMContentLoaded, i.e. before the first paint. */
async function recordFirst(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      ;(window as unknown as { __first: unknown }).__first = {
        theme: document.documentElement.dataset.ddTheme,
        bg: getComputedStyle(document.body).backgroundColor,
      }
    })
  })
}

const first = (page: Page) => page.evaluate(() => (window as unknown as { __first: unknown }).__first)
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.ddTheme)

test.describe('static HTML', () => {
  for (const path of SITE) {
    test(`${path}: no element is server-rendered invisible`, async ({ request }) => {
      const html = await (await request.get(path)).text()
      expect(html).not.toContain('style="opacity:0')
    })
  }

  test('the no-flash theme script is inline in <head> and defaults to obsidian', async ({ request }) => {
    const html = await (await request.get('/')).text()
    const head = html.slice(0, html.indexOf('</head>'))
    expect(head).toContain("localStorage.getItem('dd-theme')")
    expect(head).toContain("var t='obsidian'")
    expect(html).toMatch(/<html[^>]*data-dd-theme="obsidian"/)
  })
})

test.describe('loading', () => {
  test('no _rsc prefetch and no app-route chunks on load', async ({ page }) => {
    const urls: string[] = []
    page.on('request', (r) => urls.push(r.url()))
    await page.setViewportSize(PHONE)
    await open(page)
    await page.waitForTimeout(1000)
    expect(urls.filter((u) => u.includes('_rsc='))).toEqual([])
    expect(urls.filter((u) => /\/app\/\(app\)\//.test(decodeURIComponent(u)))).toEqual([])
    expect(urls.filter((u) => /fonts\.g(oogleapis|static)/i.test(u))).toEqual([])
  })

  for (const path of ['/', '/how-it-works']) {
    test(`${path}: the H1 is the LCP element and is not inside #slip`, async ({ page }) => {
      await page.addInitScript(() => {
        ;(window as unknown as { __lcp: PerformanceEntry[] }).__lcp = []
        new PerformanceObserver((l) => (window as unknown as { __lcp: PerformanceEntry[] }).__lcp.push(...l.getEntries())).observe({
          type: 'largest-contentful-paint',
          buffered: true,
        })
      })
      await page.setViewportSize(PHONE)
      await open(page, path)
      const lcp = await page.evaluate(() => {
        const list = (window as unknown as { __lcp: (PerformanceEntry & { element?: Element })[] }).__lcp
        const el = list[list.length - 1]?.element
        return el ? { tag: el.tagName, inSlip: !!el.closest('#slip') } : null
      })
      expect(lcp).toEqual({ tag: 'H1', inSlip: false })
    })
  }

  test('the hero CTA goes straight to /create-campaign and prefetches it only on intent', async ({ page }) => {
    const hits: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('create-campaign')) hits.push(r.url())
    })
    await open(page)
    const cta = page.locator('#hero-cta')
    await expect(cta).toHaveAttribute('href', '/create-campaign')
    await page.waitForTimeout(1500)
    expect(hits).toEqual([])
    await cta.hover()
    await expect.poll(() => hits.length).toBeGreaterThan(0)
  })
})

test.describe('homepage copy and contract markup (07-wow)', () => {
  test('Monolith copy, beats in order, ≤ 300 visible words', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    await expect(page.locator('h1')).toHaveText('Don’t promise rewards. Lock them in.')
    await expect(page.locator('#fund h2')).toHaveText('The reward goes in first.')
    await expect(page.locator('#prove h2')).toHaveText('24 hours to check the list.')
    await expect(page.locator('#claim h2')).toHaveText('Claimed straight to their wallets.')
    await expect(page.locator('#modes h2')).toHaveText('Pick the tasks. Pick the payout.')
    await expect(page.locator('#final h2')).toHaveText('Lock in your first reward.')
    // Founder decision 2026-10-15: no audit wording on the homepage (it lives on /security).
    await expect(page.locator('#trust')).toContainText('Public code')
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/audit/i)
    await expect(page.locator('#trust a')).toHaveAttribute('href', '/security')
    const beats = await page.locator('main [data-beat]').evaluateAll((els) => els.map((e) => `${e.id}:${e.getAttribute('data-beat')}`))
    expect(beats).toEqual(['top:hero', 'fund:fund', 'prove:prove', 'claim:claim', 'modes:after', 'trust:after', 'final:after'])
    // Copy §0: visible tokens containing a letter or digit; screen-reader-only text excluded.
    const words = await page.evaluate(() => {
      const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT)
      let n = 0
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const el = t.parentElement!
        if (el.closest('.sr-only, script') || !el.checkVisibility()) continue
        n += (t.textContent || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length
      }
      return n
    })
    console.log(`homepage: ${words} visible words in <main> at 1440`)
    expect(words).toBeLessThanOrEqual(WORDS_MAX)
  })

  test('tasks say how they are checked: Post on X is checked (#45), follows on X stay self-reported', async ({ page }) => {
    await open(page)
    expect(await page.locator('[aria-labelledby="chips-checked"] li').allInnerTexts()).toEqual(['Join Discord', 'Join Telegram', 'Post on X', 'Verified human', 'Connect wallet'])
    expect(await page.locator('[aria-labelledby="chips-self"] li').allInnerTexts()).toEqual(['Follow on X'])
    await open(page, '/how-it-works')
    const tasks = page.locator('#tasks')
    await expect(tasks).toContainText('Participants connect Discord through Discord’s own sign-in')
    await expect(tasks).toContainText('Participants connect Telegram through Telegram’s login widget')
    await expect(tasks.locator('li', { hasText: /^\s*Post on X/ })).toContainText('Live')
    await expect(tasks.locator('li', { hasText: 'Follow, like or repost on X' })).toContainText('Live · self-reported')
  })

  test('the vault stage renders once inside <main>, before the sections, and is aria-hidden', async ({ page }) => {
    await open(page)
    const r = await page.evaluate(() => {
      const main = document.querySelector('main')!
      const stages = main.querySelectorAll('[data-vault-stage]')
      const hero = document.getElementById('top')!
      return {
        count: stages.length,
        hidden: stages[0]?.closest('[aria-hidden="true"]') != null,
        before: !!stages[0] && !!(stages[0].compareDocumentPosition(hero) & Node.DOCUMENT_POSITION_FOLLOWING),
      }
    })
    expect(r).toEqual({ count: 1, hidden: true, before: true })
  })

  test('header: ≤ 4 nav items + the CTA to the app; aria-current on the subpages', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/security')
    expect(await page.locator('nav[aria-label="Main"] li a').count()).toBeLessThanOrEqual(4)
    await expect(page.locator('nav[aria-label="Main"] [data-cta="header_start"]')).toHaveAttribute('href', '/create-campaign')
    await expect(page.locator('nav[aria-label="Main"] a[href="/security"]')).toHaveAttribute('aria-current', 'page')
  })

  test('old homepage hashes redirect to their new pages', async ({ page }) => {
    await page.goto('/#faq-beta', { waitUntil: 'networkidle' })
    expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe('/how-it-works#faq-beta')
    await page.goto('/#can-cant', { waitUntil: 'networkidle' })
    expect(new URL(page.url()).pathname + new URL(page.url()).hash).toBe('/security#can-cant')
  })
})

test.describe('themes (07-wow)', () => {
  test('default is Obsidian, even when the OS prefers light; set before first paint', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light', viewport: PHONE })
    const page = await ctx.newPage()
    await recordFirst(page)
    await open(page)
    expect(await first(page)).toEqual({ theme: 'obsidian', bg: 'rgb(5, 5, 6)' })
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark')
    await expect(page.locator('[data-theme-toggle]')).toHaveAttribute('aria-pressed', 'false')
    await ctx.close()
  })

  test('a remembered Porcelain applies before first paint (no flash of Obsidian)', async ({ page }) => {
    await remember(page, 'porcelain')
    await recordFirst(page)
    await open(page)
    expect(await first(page)).toEqual({ theme: 'porcelain', bg: 'rgb(244, 241, 234)' })
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light')
    await expect(page.locator('[data-theme-toggle]')).toHaveAttribute('aria-pressed', 'true')
  })

  test('the toggle switches, persists across pages and reloads, and fires dappdrop:themechange', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    await page.evaluate(() => {
      const w = window as unknown as { __events: unknown[] }
      w.__events = []
      window.addEventListener('dappdrop:themechange', (e) => w.__events.push((e as CustomEvent).detail))
    })
    const toggle = page.getByRole('button', { name: 'Light theme' })
    await toggle.click()
    expect(await theme(page)).toBe('porcelain')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => (window as unknown as { __events: unknown[] }).__events)).toEqual([{ theme: 'porcelain' }])
    expect(await page.evaluate(() => localStorage.getItem('dd-theme'))).toBe('porcelain')
    await open(page, '/how-it-works')
    expect(await theme(page)).toBe('porcelain')
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(244, 241, 234)')
    await page.getByRole('button', { name: 'Light theme' }).click()
    await page.reload({ waitUntil: 'networkidle' })
    expect(await theme(page)).toBe('obsidian')
  })

  test('works with storage blocked: Obsidian, and the toggle still switches', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('blocked', 'SecurityError')
        },
      })
    })
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    expect(await theme(page)).toBe('obsidian')
    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(await theme(page)).toBe('porcelain')
    expect(errors).toEqual([])
  })

  for (const path of ['/about', '/changelog']) {
    test(`${path}: Obsidian by default and a remembered Porcelain, both before first paint; the toggle works`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 1440, height: 900 } })
      const page = await ctx.newPage()
      await recordFirst(page)
      await open(page, path)
      expect(await first(page)).toEqual({ theme: 'obsidian', bg: 'rgb(5, 5, 6)' })
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark')
      await page.getByRole('button', { name: 'Light theme' }).click()
      expect(await theme(page)).toBe('porcelain')
      await page.reload({ waitUntil: 'networkidle' })
      expect(await first(page)).toEqual({ theme: 'porcelain', bg: 'rgb(244, 241, 234)' })
      await expect(page.locator('[data-theme-toggle]')).toHaveAttribute('aria-pressed', 'true')
      await ctx.close()
    })
  }
})

test.describe('layout', () => {
  for (const path of SITE) {
    for (const width of [320, 375, 390]) {
      test(`${path}: no horizontal overflow at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await open(page, path)
        const { sw, cw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
        expect(sw).toBe(cw)
      })
    }
  }

  test('phone: CTA within the first 600 px, 3-line H1, page height and DOM budgets', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page)
    const m = await page.evaluate(() => {
      const h1 = document.querySelector('h1')!
      return {
        ctaBottom: document.getElementById('hero-cta')!.getBoundingClientRect().bottom,
        h1Lines: Math.round(h1.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight)),
        // Through the end of #final (the footer isn't counted).
        height: Math.round(document.getElementById('final')!.getBoundingClientRect().bottom + scrollY),
        nodes: document.querySelectorAll('*').length,
      }
    })
    console.log(`homepage at 375: ${m.height} px through #final (cap ${HEIGHT_HARD}), ${m.nodes} DOM nodes`)
    expect(m.ctaBottom).toBeLessThanOrEqual(600)
    expect(m.h1Lines).toBeLessThanOrEqual(3)
    expect(m.height).toBeLessThanOrEqual(HEIGHT_HARD)
    expect(m.nodes).toBeLessThanOrEqual(DOM_MAX)
  })
})

test.describe('no JavaScript', () => {
  test.use({ javaScriptEnabled: false })
  test('H1 and CTA are visible, in Obsidian', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto('/')
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('h1')!).opacity)).toBe('1')
    await expect(page.locator('#hero-cta')).toBeVisible()
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(5, 5, 6)')
  })
})

test.describe('motion', () => {
  for (const path of ['/', '/how-it-works']) {
    test(`${path}: reduced motion: no animations`, async ({ browser }) => {
      const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
      const page = await ctx.newPage()
      await open(page, path)
      await page.mouse.wheel(0, 2500)
      await page.waitForTimeout(1500)
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0)
      if (path === '/how-it-works') {
        await page.getByRole('button', { name: 'Replay animation' }).click()
        await page.waitForTimeout(100)
        expect(await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBe(0)
      }
      await ctx.close()
    })
  }

  test('the H1 is never animated', async ({ page }) => {
    await open(page)
    expect(await page.evaluate(() => document.querySelector('h1')!.getAnimations().length)).toBe(0)
  })

  test('/how-it-works: the slip trace runs once and leaves no animations behind', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    await open(page, '/how-it-works')
    // Scroll-driven animations are permanent (scroll-linked), not timed: the footer wordmark's fill
    // and, since the refine pass, the section headings' scroll reveal. Only time-based animations
    // (the document timeline) count.
    const timed = () =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((x) => x.timeline instanceof DocumentTimeline)
            .filter((x) => !((x.effect as KeyframeEffect | null)?.target as Element | null)?.closest('footer')).length,
      )
    await expect.poll(timed).toBeGreaterThan(0)
    await expect.poll(timed, { timeout: 10_000 }).toBe(0)
    await ctx.close()
  })

  test('/how-it-works: Pause is the first control in the slip, with aria-pressed', async ({ page }) => {
    await open(page, '/how-it-works')
    const btn = page.locator('#slip').locator('button, a').first()
    await expect(btn).toHaveAttribute('aria-label', 'Pause animation')
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
    await btn.click()
    await expect(btn).toHaveAttribute('aria-pressed', 'true')
  })
})

test.describe('keyboard', () => {
  test('the skip link is the first tab stop and moves focus to main', async ({ page }) => {
    await open(page)
    await page.keyboard.press('Tab')
    expect(await page.evaluate(() => document.activeElement?.textContent?.trim())).toBe('Skip to main content')
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main')
  })

  test('phone menu: opens as a modal, Esc closes it, focus returns to the trigger', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await open(page)
    const trigger = page.getByRole('button', { name: 'Menu' })
    await expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await trigger.click()
    await expect(page.locator('#site-menu')).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const linkHeights = await page.locator('#site-menu nav a').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(Math.min(...linkHeights)).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    await expect(page.locator('#site-menu')).toBeHidden()
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-controls'))).toBe('site-menu')
  })
})

// Loaded once per size: these pages open and close their sections by width when they load.
test.describe('accessibility (axe, WCAG 2.2 AA) and no horizontal scroll, both themes', () => {
  for (const [path, sizes] of [
    ['/', SIZES],
    ['/how-it-works', [PHONE, DESKTOP]],
    ['/security', [PHONE, DESKTOP]],
    ['/about', SIZES],
    ['/changelog', SIZES],
  ] as const) {
    for (const size of sizes) {
      test(`${path}: 0 violations at ${size.width} px`, async ({ page }) => {
        await page.setViewportSize(size)
        await open(page, path)
        await expectAccessible(page)
      })
    }
  }

  test('/: 0 violations at 375 px with reduced motion', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: PHONE })
    const page = await ctx.newPage()
    await open(page)
    await expectAccessible(page)
    await ctx.close()
  })
})

test.describe('subpage behaviours (moved from the old homepage)', () => {
  test('deep links open their <details>: /how-it-works#faq-beta (phone)', async ({ page }) => {
    await page.setViewportSize(PHONE)
    await page.goto('/how-it-works#faq-beta', { waitUntil: 'networkidle' })
    expect(await page.evaluate(() => (document.getElementById('faq-beta') as HTMLDetailsElement).open)).toBe(true)
  })

  test('/changelog: the area filter, by keyboard: only that area, each change level with its date', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/changelog')
    await page.getByRole('radio', { name: 'All' }).focus()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('radio', { name: 'Contracts' })).toBeChecked()
    const days = await page.locator('.cl-release:visible').evaluateAll((els) =>
      els.map((day) => {
        const shown = [...day.querySelectorAll<HTMLElement>('.cl-change')].filter((c) => c.offsetParent)
        const middle = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2 }
        return { areas: shown.map((c) => c.dataset.area), offset: Math.round(Math.abs(middle(day.querySelector('time')!) - middle(shown[0].querySelector('p')!))) }
      }),
    )
    expect(days.length).toBeGreaterThan(1)
    for (const day of days) {
      expect(new Set(day.areas)).toEqual(new Set(['Contracts']))
      expect(day.offset).toBeLessThanOrEqual(4)
    }
  })

  test('/changelog: a day’s date stays under the header while its changes scroll past', async ({ page }) => {
    for (const viewport of [PHONE, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport)
      await open(page, '/changelog')
      // A day with several changes: a short one is gone before its date has to stay.
      const day = page.locator('.cl-release', { has: page.locator('.cl-change:nth-child(4)') }).first()
      await day.locator('.cl-change').last().evaluate((el) => scrollTo({ top: scrollY + el.getBoundingClientRect().top - 200, behavior: 'instant' }))
      await expect.poll(async () => Math.round((await day.locator('h2').boundingBox())!.y)).toBe(64)
    }
  })

  test("/security: the can/can't card is open at every width", async ({ page }) => {
    for (const viewport of [PHONE, { width: 1440, height: 900 }]) {
      await page.setViewportSize(viewport)
      await open(page, '/security')
      expect(await page.evaluate(() => (document.querySelector('#can-cant details') as HTMLDetailsElement).open)).toBe(true)
    }
  })

  test('/how-it-works phone collapses (founder decision 2026-10-11): closed below 768, open from 768, deep links open', async ({ page }) => {
    const states = () => page.evaluate(() => [...document.querySelectorAll<HTMLDetailsElement>('details[data-collapse-mobile]')].map((d) => d.open))
    await page.setViewportSize(PHONE)
    await open(page, '/how-it-works')
    const phone = await states()
    expect(phone.length).toBeGreaterThanOrEqual(15)
    expect(phone.every((o) => !o)).toBe(true)
    await page.setViewportSize({ width: 768, height: 1024 })
    await open(page, '/how-it-works')
    expect((await states()).every((o) => o)).toBe(true)
    await page.setViewportSize(PHONE)
    await page.goto('/how-it-works#rule-r4', { waitUntil: 'networkidle' })
    expect(await page.evaluate(() => (document.querySelector('#rule-r4 details') as HTMLDetailsElement).open)).toBe(true)
  })

  test('receipts point at deployed code only (explorer source or a tag, never dev)', async ({ page }) => {
    const hrefs: string[] = []
    for (const path of ['/how-it-works', '/security']) {
      await open(page, path)
      hrefs.push(...(await page.locator('[data-receipt]').evaluateAll((els) => els.map((e) => e.getAttribute('href') || ''))))
    }
    expect(hrefs.length).toBeGreaterThan(0)
    for (const h of hrefs) {
      expect(h).toMatch(/^https:\/\/(sepolia\.etherscan\.io\/address\/0x[0-9a-fA-F]{40}#code|github\.com\/.+\/blob\/v[^/]+\/)/)
      expect(h).not.toMatch(/\/(blob|tree)\/dev\//)
    }
  })
})

test.describe('statement footer (founder brief 2026-10-14)', () => {
  test('same structure on every marketing page: columns, honest chips, the app CTA, a decorative wordmark', async ({ page }) => {
    for (const path of SITE) {
      await open(page, path)
      const f = page.locator('footer[data-footer]')
      expect(await f.locator('nav h2').allTextContents()).toEqual(['Product', 'Trust', 'Developers', 'Company'])
      const trust = (await f.locator('ul[aria-label="Status"] > li').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())
      // The deploy date shows once claims.contractsDeployedOn is set (the v0.7.0 redeploy set it).
      const deployedOn = /contractsDeployedOn:\s*'(\d{4}-\d{2}-\d{2})'/.exec(readFileSync('src/config/claims.ts', 'utf8'))?.[1]
      expect(trust).toEqual([
        expect.stringMatching(/^Public beta/),
        expect.stringMatching(/^Contracts verified on \S+/),
        'Public code',
        ...(deployedOn ? [`Contracts deployed ${deployedOn}`] : []),
      ])
      // Founder decision 2026-10-15: no audit wording in the footer.
      expect(await f.innerText()).not.toMatch(/audit/i)
      await expect(f.locator('[data-cta="footer_primary"]')).toHaveAttribute('href', '/create-campaign')
      await expect(f).toContainText('never ask for your seed phrase or private key.')
      await expect(f.locator('.ft-mark-wrap')).toHaveAttribute('aria-hidden', 'true')
    }
  })

  test('no dead links: every internal footer link resolves, and its #fragment exists', async ({ page, request }) => {
    await open(page)
    const hrefs = [...new Set(await page.locator('footer[data-footer] a[href^="/"]').evaluateAll((els) => els.map((e) => e.getAttribute('href')!)))]
    expect(hrefs.length).toBeGreaterThan(5)
    for (const href of hrefs) {
      const [path, hash] = href.split('#')
      const res = await request.get(path, { maxRedirects: 0 })
      expect(res.status(), href).toBe(200)
      if (hash) expect(await res.text(), href).toContain(`id="${hash}"`)
    }
  })

  test('the wordmark spans the content width without overflow, 320 to 1440', async ({ page }) => {
    for (const width of [320, 360, 375, 414, 430, 768, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      await open(page)
      const m = await page.evaluate(() => {
        const mark = document.querySelector<HTMLElement>('.ft-mark')!
        const r = document.createRange()
        r.selectNodeContents(mark)
        const text = r.getBoundingClientRect()
        const box = mark.getBoundingClientRect()
        return { textW: text.width, boxW: box.width, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }
      })
      expect(m.sw, `overflow at ${width}`).toBe(m.cw)
      expect(m.textW, `wordmark wider than its box at ${width}`).toBeLessThanOrEqual(m.boxW + 1)
      expect(m.textW, `wordmark doesn't span the width at ${width}`).toBeGreaterThan(m.boxW * 0.94)
    }
  })

  test('reduced motion: the fill is static and complete, and no footer animation runs', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    await open(page)
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.waitForTimeout(300)
    const r = await page.evaluate(() => {
      const mark = document.querySelector<HTMLElement>('.ft-mark')!
      return { anims: mark.getAnimations().length, pos: getComputedStyle(mark).backgroundPositionY.split(',')[2].trim() }
    })
    expect(r).toEqual({ anims: 0, pos: '86%' })
    await ctx.close()
  })

  test('motion: the gold rises with the scroll and is complete at the bottom; the cursor light follows', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page)
    const posY = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.ft-mark')!).backgroundPositionY.split(',')[2]))
    const supported = await page.evaluate(() => CSS.supports('animation-timeline: view()'))
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight - innerHeight - 140, behavior: 'instant' }))
    await page.waitForTimeout(300)
    const mid = await posY()
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.waitForTimeout(300)
    const end = await posY()
    if (supported) expect(mid).toBeLessThan(end)
    expect(end).toBeCloseTo(86, 0)
    const box = (await page.locator('.ft-mark').boundingBox())!
    await page.mouse.move(box.x + 300, box.y + 100)
    await page.waitForTimeout(200)
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.ft-mark')!).getPropertyValue('--mx'))).toBe('300px')
  })

  test('/security keeps the factual audit status (founder decision 2026-10-15)', async ({ page }) => {
    await open(page, '/security')
    await expect(page.locator('main')).toContainText('Not audited')
  })

  test('no seam: the last section and the footer share one background', async ({ page }) => {
    for (const t of THEMES) {
      for (const path of SITE) {
        await remember(page, t)
        await open(page, path)
        const [last, footer] = await page.evaluate(() => {
          const sections = document.querySelectorAll('main section')
          const bg = (el: Element) => getComputedStyle(el).backgroundColor
          const s = sections[sections.length - 1]
          const own = bg(s)
          return [own === 'rgba(0, 0, 0, 0)' ? bg(document.querySelector('.lp-theme')!) : own, bg(document.querySelector('footer')!)]
        })
        expect(last, `${t} ${path}`).toBe(footer)
      }
    }
  })

  test('Back to top: returns to the top and moves focus to <main>', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await open(page, '/how-it-works')
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }))
    await page.locator('[data-back-to-top]').click()
    await page.waitForFunction(() => scrollY < 10, null, { timeout: 5000 })
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('main')
  })
})

/**
 * The app shell (header, footer, theme) on the app routes. The full pages, shell included, are
 * checked with axe in app-list, app-create and app-campaign.gates.spec.ts.
 */
const APP_ROUTES = ['/campaigns', '/campaign/4', '/create-campaign', '/dashboard'] as const
const APP_TITLES: Record<(typeof APP_ROUTES)[number], RegExp> = {
  '/campaigns': /^Campaigns · DappDrop$/,
  '/campaign/4': /^.+ · DappDrop$/,
  '/create-campaign': /^New campaign · DappDrop$/,
  '/dashboard': /^Dashboard · DappDrop$/,
}

test.describe('app shell (08-site phase 1)', () => {
  for (const path of APP_ROUTES) {
    test(`${path}: a page <title> in the server HTML`, async ({ request }) => {
      const html = await (await request.get(path)).text()
      expect(html.match(/<title>([^<]*)<\/title>/)?.[1]).toMatch(APP_TITLES[path])
    })

    test(`${path}: Obsidian by default and a remembered Porcelain, both before first paint`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 1440, height: 900 } })
      const page = await ctx.newPage()
      await recordFirst(page)
      await openApp(page, path)
      expect(await first(page)).toEqual({ theme: 'obsidian', bg: 'rgb(5, 5, 6)' })
      await remember(page, 'porcelain')
      await openApp(page, path)
      expect(await first(page)).toEqual({ theme: 'porcelain', bg: 'rgb(244, 241, 234)' })
      await ctx.close()
    })
  }

  test('header: app nav, the theme toggle and the account pill; the phone menu opens as a modal', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await openApp(page, '/campaigns')
    await page.getByRole('button', { name: 'Light theme' }).click()
    expect(await theme(page)).toBe('porcelain')
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(244, 241, 234)')
    await page.getByRole('button', { name: 'Light theme' }).click()
    const nav = page.locator('[data-app-header] nav[aria-label="Main"]')
    expect(await nav.locator('a').allInnerTexts()).toEqual(['Campaigns', 'How it works', 'Security'])
    await expect(nav.locator('a[href="/campaigns"]')).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-account-pill="connect"]')).toHaveText(/Connect wallet/)
    await page.setViewportSize(PHONE)
    await openApp(page, '/campaigns')
    await page.getByRole('button', { name: 'Menu' }).click()
    await expect(page.locator('#site-menu')).toBeVisible()
    const heights = await page.locator('#site-menu nav a').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Escape')
    await expect(page.locator('#site-menu')).toBeHidden()
  })

  test('compact footer: four columns, the safety line', async ({ page }) => {
    await openApp(page, '/campaigns')
    const f = page.locator('footer[data-app-footer]')
    expect(await f.locator('nav h2').allTextContents()).toEqual(['Product', 'Trust', 'Developers', 'Company'])
    await expect(f).toContainText('never ask for your seed phrase or private key.')
    expect(await f.innerText()).not.toMatch(/audit/i)
  })

  test('the primitives gallery is unreachable in a production build', async ({ request }) => {
    const res = await request.get('/_dev/primitives')
    expect(res.status()).toBe(404)
    expect(await res.text()).not.toContain('Every app primitive in its states')
  })

  test('marketing pages stay wallet-free with the app theme in place', async ({ request }) => {
    for (const path of SITE) {
      const html = await (await request.get(path)).text()
      expect(html).not.toMatch(/rainbowkit|WagmiProvider|app-theme/i)
    }
  })
})

/**
 * Post-launch polish: the root 404 (src/app/global-not-found.tsx) in Monolith: a server component
 * with no client islands; the theme comes from the no-flash head script alone. It stays out of
 * every other page's HTML, so the home page's arrives in the first network round trip.
 */
const MISSING = '/this-page-does-not-exist'

test.describe('root 404 (Monolith)', () => {
  test('a 404 status, the Monolith page, ways back, and no audit wording or wallet code', async ({ page }) => {
    const res = await page.goto(MISSING, { waitUntil: 'networkidle' })
    expect(res?.status()).toBe(404)
    await expect(page.locator('[data-not-found].lp-theme')).toHaveCount(1)
    await expect(page.locator('h1')).toHaveText('This page doesn’t exist.')
    await expect(page.locator('main').getByRole('link', { name: 'Back to the home page' })).toHaveAttribute('href', '/')
    await expect(page.locator('main').getByRole('link', { name: 'Browse campaigns' })).toHaveAttribute('href', '/campaigns')
    await expect(page.locator('header').getByRole('link', { name: 'DappDrop home' })).toHaveAttribute('href', '/')
    const footer = page.locator('footer')
    expect(await footer.locator('nav h2').allTextContents()).toEqual(['Product', 'Trust', 'Developers', 'Company'])
    await expect(footer).toContainText('never ask for your seed phrase or private key.')
    // Founder decision: "Not audited yet" lives on /security only.
    expect(await page.evaluate(() => document.body.innerText)).not.toMatch(/audit/i)
    const html = await page.content()
    expect(html).not.toMatch(/rainbowkit|WagmiProvider|app-theme/i)
    expect(html).toContain('<meta name="robots" content="noindex"')
    expect(await (await page.request.get('/')).text()).not.toContain('This page doesn’t exist.')
  })

  test('Obsidian by default and a remembered Porcelain, both before first paint', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light', viewport: { width: 1440, height: 900 } })
    const page = await ctx.newPage()
    await recordFirst(page)
    await page.goto(MISSING, { waitUntil: 'networkidle' })
    expect(await first(page)).toEqual({ theme: 'obsidian', bg: 'rgb(5, 5, 6)' })
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('dark')
    await remember(page, 'porcelain')
    await page.goto(MISSING, { waitUntil: 'networkidle' })
    expect(await first(page)).toEqual({ theme: 'porcelain', bg: 'rgb(244, 241, 234)' })
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)).toBe('light')
    await ctx.close()
  })

  test('axe 0 and no horizontal scroll, both themes, 320 to 1440 px', async ({ page }) => {
    await open(page, MISSING)
    await expectAccessible(page, { sizes: SIZES })
  })
})
