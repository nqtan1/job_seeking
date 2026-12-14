import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, signUp } from './support.ts'

// No CV: a person who only researches. The scripted worker fakes the search, the page and the
// report (backend/tests/e2e_worker.py).
test('research report: run, review from Home, approve, rate; reject and run again', async ({
  page,
}) => {
  await signUp(page, 'review')
  await page.getByRole('link', { name: 'Or research a topic' }).click()
  await page.getByRole('button', { name: 'Use: Research report' }).click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Run flow' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Question').fill('How fast did solar grow in 2025?')
  await dialog.getByRole('button', { name: 'Watch it run' }).click()
  // the editor's live view follows the run until it stops for the review
  await expect(page.getByText('Waiting', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  await go(page, 'Home')
  const needs = page.getByRole('region', { name: 'Needs you' })
  await needs.getByRole('link', { name: 'Review' }).click()
  const review = page.getByRole('region', { name: 'Your review' })
  await expect(review).toContainText('Solar capacity grew in 2025', { timeout: 30_000 })
  await expect(review.getByRole('link', { name: 'Example research' })).toHaveAttribute(
    'href',
    'https://research.example.test/article',
  )
  await expectNoA11yViolations(page)

  await review.getByRole('button', { name: 'Approve', exact: true }).click()
  const result = page.getByRole('region', { name: 'Result', exact: true })
  await expect(result).toContainText('Solar capacity grew in 2025', { timeout: 60_000 })
  await expect(result.getByRole('link', { name: 'Example research' })).toBeVisible()

  const rating = page.getByRole('region', { name: 'Was this useful?' })
  await rating.getByRole('button', { name: 'Good result' }).click()
  await expect(rating.getByText('Saved')).toBeVisible()
  await rating.getByLabel('Note for the next run (optional)').fill('Keep it this short')
  await rating.getByRole('button', { name: 'Save note' }).click()
  await expect(rating.getByText('Saved')).toBeVisible()
  await expectNoA11yViolations(page)

  // again, and this time reject it
  await page.getByRole('button', { name: 'Run again' }).click()
  await expect(review).toBeVisible({ timeout: 60_000 })
  await review.getByRole('button', { name: 'Reject', exact: true }).click()
  await review.getByLabel(/What is wrong/).fill('Compare with 2024')
  await review.getByRole('button', { name: 'Reject this result' }).click()
  await expect(page.getByRole('region', { name: 'You rejected this result' })).toContainText(
    'Compare with 2024',
  )
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Run again with my note' }).click()
  await expect(dialog.getByLabel('Question')).toHaveValue('How fast did solar grow in 2025?')
  await expect(dialog.getByLabel('What to focus on')).toHaveValue('Compare with 2024')
})
