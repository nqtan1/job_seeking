import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('a new user opens Results and is sent to run a first agent', async ({ page }) => {
  await signUp(page, 'results')
  await page.goto('/results')
  await expect(page.getByRole('heading', { level: 1, name: 'Results' })).toBeVisible()
  await expect(page.getByText('Nothing yet: run your first flow')).toBeVisible()
  await expectNoA11yViolations(page)
  await page.getByRole('link', { name: 'Go to Flows' }).click()
  await expect(page).toHaveURL(/\/automations$/)
})
