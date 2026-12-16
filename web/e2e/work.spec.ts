import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

// The scripted worker has no answer for an agent session's plan, so a session cannot run here:
// this covers creating a work, finding it in the list and opening it (live steps: vitest).
test('Daybook work: start a work, find it in the list, open it', async ({ page }) => {
  await signUp(page, 'work')
  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/work')
  await expect(page.getByRole('heading', { level: 1, name: 'Your works' })).toBeVisible()
  await expect(page.getByText('No work yet')).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByLabel('What is this work about?').fill('Long-context methods')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await expect(page.getByText('Ask a question to start.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Message')).toBeVisible()
  await expect(page.getByText('No sources yet', { exact: false })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('link', { name: 'All works' }).click()
  const list = page.getByRole('list', { name: 'Your works' })
  await list.getByRole('link', { name: /Long-context methods/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await page.getByRole('button', { name: 'How I got this' }).click()
  await expect(page.getByText('No step yet.')).toBeVisible()
})
