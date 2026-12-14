import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'
import path from 'node:path'

// Synthetic fixtures only.
export const FIXTURES = path.resolve(import.meta.dirname, '../../backend/tests/fixtures')

/** The phone layout (below Tailwind `md`): the places are a bottom tab bar, the sidebar a drawer. */
export const narrow = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768

/** The menu on screen once signed in: the sidebar ("Main") on a desktop, the bottom bar ("Places") on a phone. */
export const places = (page: Page) =>
  page.getByRole('navigation', { name: narrow(page) ? 'Places' : 'Main', exact: true })

/** The phone bar's links (ADR 0051); every other row is in the drawer. */
const PHONE_BAR = ['Home', 'Jobs', 'Chat', 'Applications']

/** A link whose name starts with `name` (a badge such as "2 new matches" adds to the name). */
const named = (name: string) => new RegExp(`^${name}(\\s|$)`)

/** Phone: open the drawer (the full sidebar: "Main", "Chats", the account menu). Desktop: nothing to do. */
export async function openMenu(page: Page) {
  if (narrow(page)) await places(page).getByRole('button', { name: 'Menu', exact: true }).click()
}

/** Open a menu row by its label: the sidebar on a desktop; the bottom bar on a phone, else Menu → drawer. */
export async function go(page: Page, name: string) {
  if (narrow(page) && PHONE_BAR.includes(name))
    return places(page)
      .getByRole('link', { name: named(name) })
      .click()
  await openMenu(page)
  await page
    .getByRole('navigation', { name: 'Main', exact: true })
    .getByRole('link', { name: named(name) })
    .click()
}

/** A tab of the page's tab row (nav "Section"); its name may carry a badge too. */
export const tab = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Section' })
    .getByRole('link', { name: named(name) })
    .click()

/** The radar: the Jobs row, then its Radar tab. */
export async function radar(page: Page) {
  await go(page, 'Jobs')
  await tab(page, 'Radar')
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

/** WCAG 2.2 AA, serious and critical only: the end of every spec. */
export async function expectNoA11yViolations(page: Page) {
  // measure the settled page: a fade-in caught half-way reads as low contrast
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // runs in the browser (a string: this tsconfig has no DOM types); an endless animation must not hang
  await page.evaluate(`Promise.race([
    // a cancelled animation (its element left the page) rejects: settled all the same
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))),
    new Promise((done) => setTimeout(done, 2000)),
  ])`)
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze()
  const bad = violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`)
  expect(bad).toEqual([])
}
