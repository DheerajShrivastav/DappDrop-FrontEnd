/**
 * The campaign form is kept in this browser while the host fills it in (dev fixture "kept", so only
 * with GATES_DEV_URL): it comes back after a refresh, can be started over, and two tabs don't
 * overwrite each other. What is stored, and when it counts, is unit-tested in draft-store.test.ts.
 *   GATES_DEV_URL=http://localhost:3200 npx playwright test app-create-draft
 */
import { test, expect, type Page } from '@playwright/test'
import { DESKTOP, DEV, expectAccessible } from './helpers'

const FORM = `${DEV}/_dev/create-campaign?state=kept`
const RESTORED = /^We restored your draft from \d{1,2} \w{3,4}, \d{2}:\d{2}$/

const drafts = (page: Page) => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('dappdrop:campaign-draft:')))
const draft = async (page: Page) => JSON.parse((await drafts(page))[0]?.[1] ?? 'null')
const name = (page: Page) => page.getByRole('textbox', { name: 'Campaign name' })
const notice = (page: Page) => page.getByText(RESTORED)

async function open(page: Page) {
  await page.goto(FORM, { waitUntil: 'load', timeout: 120_000 })
  await name(page).or(page.locator('[data-task-editor="0"]')).first().waitFor({ timeout: 60_000 })
  await page.evaluate(() => document.fonts.ready)
}
async function reload(page: Page) {
  await page.reload({ waitUntil: 'load' })
  await notice(page).waitFor({ timeout: 60_000 })
}
/** Change what's saved, as if it had been saved like that. */
async function rewrite(page: Page, change: (d: any) => void) {
  const [key, text] = (await drafts(page))[0]
  const d = JSON.parse(text)
  change(d)
  // On a page without the form, so nothing saves over it.
  await page.goto(`${DEV}/_dev/create-campaign`, { waitUntil: 'load', timeout: 120_000 })
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, JSON.stringify(d)])
}

test.describe('the draft of /create-campaign (dev server)', () => {
  test.skip(!DEV, 'set GATES_DEV_URL to a dev server to gate the wallet-only wizard states')
  // The first page load waits for the dev server to compile the route.
  test.describe.configure({ timeout: 180_000 })

  test('restored: full-page axe 0, no horizontal scroll and a 44 px button, both themes, 390 and 1440 px', async ({ page }) => {
    await open(page)
    await name(page).fill('Example quest')
    await expect(page.getByText('Your draft is saved in this browser as you go.')).toBeVisible()
    await reload(page)
    for (const size of [{ width: 390, height: 844 }, DESKTOP]) {
      await expectAccessible(page, { sizes: [size] })
      expect((await page.getByRole('button', { name: 'Start over' }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
  })

  test('opening the page saves nothing; what’s typed comes back after a refresh, on the same step', async ({ page }) => {
    await open(page)
    await page.waitForTimeout(1200)
    expect(await drafts(page)).toEqual([])

    await page.getByRole('textbox', { name: 'Describe your project' }).fill('Example is a lending protocol.')
    await name(page).fill('Example quest')
    await page.getByRole('textbox', { name: 'Short description' }).fill('Try Example and join the community.')
    await page.getByRole('textbox', { name: 'Detailed description' }).fill('Example is a lending protocol. Join our Discord and follow us on X.')
    await page.getByRole('checkbox', { name: /Verified humans only/ }).click()
    // Refreshed before the half second is over: the last letters are saved on the way out.
    await reload(page)
    await expect(name(page)).toHaveValue('Example quest')
    await expect(page.getByRole('textbox', { name: 'Detailed description' })).toHaveValue(/Join our Discord/)
    await expect(page.getByRole('checkbox', { name: /Verified humans only/ })).toBeChecked()

    await page.getByRole('button', { name: /^Continue/ }).click()
    const task = page.locator('[data-task-editor="0"]')
    await task.waitFor({ timeout: 60_000 })
    await task.getByRole('textbox', { name: /X handle/ }).fill('@example')
    await reload(page)
    await expect(task.getByRole('textbox', { name: /X handle/ })).toHaveValue('@example')
    expect((await draft(page)).aiPrompt).toBe('Example is a lending protocol.')
  })

  test('emptied again, there is no draft', async ({ page }) => {
    await open(page)
    await name(page).fill('Example quest')
    await expect.poll(() => drafts(page)).toHaveLength(1)
    await name(page).fill('')
    await expect.poll(() => drafts(page)).toHaveLength(0)
  })

  test('Start over asks first, then deletes the draft and its cover', async ({ page }) => {
    const deleted: string[] = []
    await page.route('**/api/uploadthing/cleanup', (r) => {
      deleted.push(r.request().postDataJSON().imageUrl)
      return r.fulfill({ json: { success: true } })
    })
    await page.route('https://example.com/**', (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"/>' }))
    await open(page)
    await name(page).fill('Example quest')
    await expect.poll(() => drafts(page)).toHaveLength(1)
    await rewrite(page, (d) => (d.cover = { url: 'https://example.com/f/cover', token: 'example' }))
    await open(page)
    await expect(page.getByRole('textbox', { name: 'Cover image' })).toHaveValue('https://example.com/f/cover')

    await page.getByRole('button', { name: 'Start over' }).click()
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await expect(dialog).toContainText('Everything you filled in, and the image you uploaded, is deleted.')
    await dialog.getByRole('button', { name: 'Keep it' }).click()
    await expect(name(page)).toHaveValue('Example quest')
    expect(deleted).toEqual([])

    await page.getByRole('button', { name: 'Start over' }).click()
    await dialog.getByRole('button', { name: 'Delete the draft' }).click()
    await expect(name(page)).toHaveValue('')
    await expect(notice(page)).toHaveCount(0)
    await page.waitForTimeout(800)
    expect(await drafts(page)).toEqual([])
    expect(deleted).toEqual(['https://example.com/f/cover'])
  })

  test('two tabs: the first one stops saving and asks which draft to keep', async ({ page, context }) => {
    await open(page)
    await name(page).fill('From the first tab')
    await expect.poll(async () => (await draft(page))?.values.title).toBe('From the first tab')
    const second = await context.newPage()
    await open(second)
    await expect(name(second)).toHaveValue('From the first tab')
    await second.waitForTimeout(800)
    await expect(page.getByText('This draft was changed in another tab')).toHaveCount(0)

    await name(second).fill('From the second tab')
    await expect(page.getByText('This draft was changed in another tab')).toBeVisible()
    await expectAccessible(page, { sizes: [DESKTOP] })
    await name(page).fill('Typed while paused')
    await page.waitForTimeout(800)
    expect((await draft(page)).values.title).toBe('From the second tab')

    await page.getByRole('button', { name: 'Load the latest' }).click()
    await expect(name(page)).toHaveValue('From the second tab')

    await name(page).fill('Changed in the first')
    await expect(second.getByText('This draft was changed in another tab')).toBeVisible()
    await second.getByRole('button', { name: 'Keep this one' }).click()
    await expect.poll(async () => (await draft(second)).values.title).toBe('From the second tab')
    await expect(second.getByText('This draft was changed in another tab')).toHaveCount(0)
  })

  test('dates that have passed: opens on Details and says so; a start that’s still ahead keeps its step', async ({ page }) => {
    await open(page)
    await name(page).fill('Example quest')
    await expect.poll(() => drafts(page)).toHaveLength(1)
    const schedule = page.getByRole('group', { name: 'Schedule' })
    const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString()

    await rewrite(page, (d) => Object.assign(d, { step: 3, schedule: { ...d.schedule, startMode: 'scheduled', scheduledStart: day(-2) } }))
    await open(page)
    await expect(name(page)).toHaveValue('Example quest')
    await expect(schedule).toContainText('That time has passed or is less than 5 minutes away')

    await rewrite(page, (d) => Object.assign(d, { step: 3, schedule: { ...d.schedule, startMode: 'now', preset: 'custom', customEnd: day(-1) } }))
    await open(page)
    await expect(name(page)).toHaveValue('Example quest')
    await expect(schedule).toContainText('Campaigns must run for at least 1 hour.')

    await rewrite(page, (d) => Object.assign(d, { step: 3, schedule: { ...d.schedule, startMode: 'scheduled', scheduledStart: day(2), preset: 7 } }))
    await page.goto(FORM, { waitUntil: 'load', timeout: 120_000 })
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('What do they get?', { timeout: 60_000 })
  })

  test('older than 30 days: an empty form, and the old draft and its cover are deleted', async ({ page }) => {
    const deleted: string[] = []
    await page.route('**/api/uploadthing/cleanup', (r) => {
      deleted.push(r.request().postDataJSON().imageUrl)
      return r.fulfill({ json: { success: true } })
    })
    await open(page)
    await name(page).fill('Example quest')
    await expect.poll(() => drafts(page)).toHaveLength(1)
    await rewrite(page, (d) => {
      d.savedAt = '2026-01-01T10:00:00.000Z'
      d.cover = { url: 'https://example.com/f/old', token: 'example' }
    })
    await open(page)
    await expect(name(page)).toHaveValue('')
    await expect(notice(page)).toHaveCount(0)
    await expect.poll(() => drafts(page)).toEqual([])
    await expect.poll(() => [...new Set(deleted)]).toEqual(['https://example.com/f/old'])
  })
})
