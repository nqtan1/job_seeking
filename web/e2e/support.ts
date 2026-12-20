import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import path from 'node:path'

// Synthetic fixtures only.
export const FIXTURES = path.resolve(import.meta.dirname, '../../backend/tests/fixtures')

/** The phone layout (below Tailwind `md`): the places are a bottom bar, the rest is in the Menu. */
export const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768

/** The places on screen once signed in: the masthead ("Main") on a desktop, the bottom bar ("Places")
 *  on a phone. */
export const places = (page: Page) =>
  page.getByRole('navigation', { name: narrow(page) ? 'Places' : 'Main', exact: true })

const MASTHEAD = ['Today', 'Work', 'Job search', 'Library', 'Agents', 'Automate', 'Tools']
const PHONE_BAR = ['Today', 'Work', 'Inbox']
/** The job search group's screens: Job search, then its tab. */
const JOB_TABS: Record<string, string> = {
  Jobs: 'Offers',
  Radar: 'Radar',
  Applications: 'Applications',
  CV: 'CV',
  Letters: 'Letters',
}

/** A link whose name starts with `name` (a count such as "Inbox 2" adds to the name). */
const named = (name: string) => new RegExp(`^${name}(\\s|$)`)

/** The Menu sheet (every place, Settings, Admin, sign out): the bar's Menu on a phone, the
 *  masthead's on a desktop. */
async function openMenu(page: Page) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  return page.getByRole('dialog', { name: 'Menu' })
}

/** Open a place by its name: the masthead (desktop) or the bottom bar (phone), else the Menu; a job
 *  search screen (Jobs, Radar, Applications, CV, Letters) through Job search and its tab. */
export async function go(page: Page, name: string) {
  const job = JOB_TABS[name]
  if (job) {
    await go(page, 'Job search')
    return tab(page, job)
  }
  if ((narrow(page) ? PHONE_BAR : MASTHEAD).includes(name))
    return places(page)
      .getByRole('link', { name: named(name) })
      .click()
  await (await openMenu(page)).getByRole('link', { name: named(name) }).click()
}

/** A tab of the job search group (nav "Job search"). */
export const tab = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Job search', exact: true })
    .getByRole('link', { name: named(name) })
    .click()

/** The radar: Job search, then its Radar tab. */
export const radar = (page: Page) => go(page, 'Radar')

/** The ready-made research flow (Automate › ready-made), installed and open in the full editor. */
export async function researchFlow(page: Page) {
  await go(page, 'Automate')
  await page.getByRole('link', { name: 'Start from a ready-made flow' }).click()
  await page.getByRole('button', { name: 'Use: Research report' }).click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
}

export async function signUp(page: Page, prefix: string) {
  const email = `${prefix}${Date.now()}@example.com`
  await page.goto('/signin') // '/' is the public page for visitors
  await page.getByRole('button', { name: 'No account? Sign up' }).click()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('password123')
  await page.getByLabel('Confirm password').fill('password123')
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  await expect(places(page)).toBeVisible()
  await verifyEmail(page, email)
}

/** What clicking the link in the verification mail does: the emulator marks the address
 *  verified, and coming back to the tab (focus) makes the app refresh its token (lib/auth.ts).
 *  Unverified accounts get a small AI quota and cannot send e-mail. */
export async function verifyEmail(page: Page, email: string) {
  const admin = `http://localhost:9099/identitytoolkit.googleapis.com/v1/projects/demo-recruitai`
  const headers = { Authorization: 'Bearer owner' }
  const found = await page.request.post(`${admin}/accounts:lookup`, {
    headers,
    data: { email: [email] },
  })
  const { users } = (await found.json()) as { users: { localId: string }[] }
  const updated = await page.request.post(`${admin}/accounts:update`, {
    headers,
    data: { localId: users[0].localId, emailVerified: true },
  })
  expect(updated.ok()).toBe(true)
  const refreshed = page.waitForResponse((r) => r.url().includes('securetoken.googleapis.com'))
  await page.evaluate(`window.dispatchEvent(new Event('focus'))`)
  await refreshed
}

/** The canned profile from the CV fixture, saved (the chat needs one). */
export async function saveProfileFromCv(page: Page) {
  await go(page, 'CV')
  await page.getByLabel('CV file').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  await page.getByRole('button', { name: 'Extract profile' }).click()
  await expect(page.getByLabel('Name', { exact: true })).not.toHaveValue('', { timeout: 120_000 })
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Profile saved.')).toBeVisible()
}

/** WCAG 2.2 AA, serious and critical only, and on a phone no sideways scroll (the page or the
 *  shell's main area): the end of every spec. */
export async function expectNoA11yViolations(page: Page) {
  if (narrow(page))
    expect(
      await page.evaluate(`[document.documentElement, document.getElementById('daybook-main')]
        .filter(Boolean).filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.tagName)`),
    ).toEqual([])
  // measure the settled page: a fade-in caught half-way reads as low contrast
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // runs in the browser (a string: this tsconfig has no DOM types); an endless animation must not hang
  // Settled = no animation running over two frames in a row: a transition can start a frame late (a theme
  // switch on a slow runner) and a single look at getAnimations() would miss it, then axe reads mid-fade colours.
  await page.evaluate(`Promise.race([
    (async () => {
      const frames = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      for (let i = 0; i < 20; i++) {
        await frames()
        const running = document.getAnimations()
        if (!running.length) return
        // a cancelled animation (its element left the page) rejects: settled all the same
        await Promise.all(running.map((a) => a.finished.catch(() => {})))
      }
    })(),
    new Promise((done) => setTimeout(done, 3000)),
  ])`)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(bad).toEqual([])
}
