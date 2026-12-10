import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { expectNoA11yViolations, places } from './support.ts'

// Needs the isolated stack (backend/tests/e2e_stack.sh up). The scripted worker's "AI" is off while
// backend/.e2e-run/fail-ai exists, which this test creates and removes.
const FIXTURES = path.resolve(import.meta.dirname, '../../backend/tests/fixtures')
const AI_OFF = path.resolve(import.meta.dirname, '../../backend/.e2e-run/fail-ai')
const SHOTS = process.env.E2E_SHOTS

/** Open a career screen through the menu: Job search, its card, then its tab when the page has several. */
const CARD: Record<string, string> = { Profile: 'CV', Radar: 'Jobs', Tracker: 'Applications' }
const go = async (page: Page, name: string) => {
  await places(page).getByRole('link', { name: 'Job search' }).click()
  await page
    .getByRole('region', { name: 'Career' })
    .getByRole('link', { name: new RegExp(`^${CARD[name] ?? name}`) })
    .click()
  if (name === 'Profile' || name === 'Radar')
    await page
      .getByRole('navigation', { name: 'Section' })
      .getByRole('link', { name: new RegExp(`^${name}`) })
      .click()
}

test.afterEach(() => fs.rmSync(AI_OFF, { force: true }))

test('radar: a run interrupted by the AI is explained, loses nothing and is retried in one click', async ({
  page,
}) => {
  await page.goto('/signin') // '/' is the public page for visitors
  await page.getByRole('button', { name: 'No account? Sign up' }).click()
  await page.getByLabel('Email').fill(`retry${Date.now()}@example.com`)
  await page.getByLabel('Password', { exact: true }).fill('password123')
  await page.getByLabel('Confirm password').fill('password123')
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  await go(page, 'Profile')
  await page.getByLabel('CV file').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  await page.getByRole('button', { name: 'Extract profile' }).click()
  await expect(page.getByLabel('Name', { exact: true })).not.toHaveValue('', { timeout: 120_000 })
  await page.getByRole('button', { name: 'Save profile' }).click()
  await expect(page.getByText('Profile saved.')).toBeVisible()
  await go(page, 'Radar')
  await page.getByRole('button', { name: 'Start this radar' }).click()

  // The AI is down: the run finds offers but cannot score them.
  fs.mkdirSync(path.dirname(AI_OFF), { recursive: true })
  fs.writeFileSync(AI_OFF, '')
  await page.getByRole('button', { name: 'Run now' }).click()
  const alert = page.getByRole('alert').filter({ hasText: 'interrupted' })
  await expect(alert).toBeVisible({ timeout: 60_000 })
  await expect(alert).toContainText('the AI was unavailable')
  await expect(alert).toContainText('found 3 offers and scored 0. Nothing was lost')
  await expect(page.getByRole('region', { name: 'What your radar did' })).toContainText(
    'the AI was unavailable',
  )
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '6-interrupted.png'), fullPage: true })

  // The AI is back: one click, no waiting for the cool-down, the same offers are scored.
  fs.rmSync(AI_OFF, { force: true })
  await alert.getByRole('button', { name: 'Retry now' }).click()
  await expect(page.getByRole('region', { name: 'Radar status' })).toContainText(
    /looked at 3 new offers, kept 2/,
    { timeout: 60_000 },
  )
  await expect(page.getByRole('alert').filter({ hasText: 'interrupted' })).toHaveCount(0)
  // The two kept offers are listed at once (opening the list marks them seen, so the strip's
  // unseen counter is already back to zero).
  await expect(
    page.getByRole('region', { name: 'New matches' }).getByRole('button', { name: 'Keep' }),
  ).toHaveCount(2)
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, '7-retried.png'), fullPage: true })
  await expectNoA11yViolations(page)
})
