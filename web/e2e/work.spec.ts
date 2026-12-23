import { expect, type Page, test } from '@playwright/test'
import { expectNoA11yViolations, narrow, signUp } from './support.ts'

// On a phone the conversation comes first; the sources pane is one tap away.
const openPane = async (page: Page) => {
  if (narrow(page)) await page.getByRole('button', { name: 'Show sources' }).click()
}

// The scripted worker has no answer for an agent session's plan, so a session cannot run here:
// this covers creating a work, finding it in the list, opening and deleting it (live steps: vitest).
test('Daybook work: start a work, find it in the list, open it, delete it', async ({ page }) => {
  await signUp(page, 'work')
  await page.goto('/work')
  await expect(page.getByRole('heading', { level: 1, name: 'Your works' })).toBeVisible()
  await expect(page.getByText('No work yet')).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByLabel('What is this work about?').fill('Long-context methods')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await expect(page.getByText('Ask a question to start.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Message')).toBeVisible()
  await openPane(page)
  await expect(page.getByText('No sources yet', { exact: false })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('link', { name: 'All works' }).click()
  const list = page.getByRole('list', { name: 'Your works' })
  await list.getByRole('link', { name: /Long-context methods/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await openPane(page)
  await page.getByRole('button', { name: 'How I got this' }).click()
  await expect(page.getByText('No step yet.')).toBeVisible()

  // right click on the row: the menu asks once more, then the work is gone for good
  await page.getByRole('link', { name: 'All works' }).click()
  await list.getByRole('link', { name: /Long-context methods/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('menuitem', { name: 'Confirm: delete' }).click()
  await expect(page.getByText('No work yet')).toBeVisible()
  await page.reload()
  await expect(page.getByText('No work yet')).toBeVisible()
})
