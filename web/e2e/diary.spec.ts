import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, signUp } from './support.ts'

const TASK = 'Send the portfolio to Acme'

test('the diary: write this week, sources, own words kept, delete', async ({ page }) => {
  await signUp(page, 'diary')
  // one thing done, so that the week has a story to tell
  await page.getByLabel('New task').fill(TASK)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('checkbox', { name: `Done: ${TASK}` }).check()

  await go(page, 'Diary')
  await expect(page.getByRole('heading', { level: 1, name: 'Diary' })).toBeVisible()
  await expect(page.getByText('Tasks · 1')).toBeVisible()
  await page.getByRole('button', { name: 'Write this page' }).click()
  await expect(page).toHaveURL(/\/diary\/[0-9a-f-]{36}/)

  const article = page.getByRole('article')
  await expect(article.getByRole('heading', { name: 'Summary' })).toBeVisible({ timeout: 60_000 })
  await expect(article.getByRole('list', { name: 'Sources' }).first()).toContainText(TASK)

  const words = article.getByRole('textbox', { name: 'Your own words' })
  await words.fill('A good week.')
  await expect(article.getByText('Saved', { exact: true })).toBeVisible()
  await page.reload()
  await expect(words).toHaveValue('A good week.')

  await article.getByRole('button', { name: 'Edit the summary' }).click()
  await article.getByRole('textbox', { name: 'Summary' }).fill('My own summary.')
  await article.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(article.getByText('My own summary.')).toBeVisible()
  await article.getByRole('button', { name: 'Write again' }).click()
  await article.getByRole('button', { name: 'Replace my edited summary' }).click()
  await expect(article.getByText('My own summary.')).toHaveCount(0, { timeout: 60_000 })
  await expect(article.getByRole('heading', { name: 'Summary' })).toBeVisible({ timeout: 60_000 })
  await expect(words).toHaveValue('A good week.')
  await expectNoA11yViolations(page)

  await article.getByRole('button', { name: 'Delete' }).click()
  await article.getByRole('button', { name: /Confirm: delete/ }).click()
  await expect(page).toHaveURL(/\/diary$/)
  await expect(page.getByText(/Nothing is written yet/)).toBeVisible()
  await expectNoA11yViolations(page)
})
