import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, places, signUp } from './support.ts'

test('job search: the workspace searches offers, keeps the career pages near, and a tool page opens', async ({
  page,
}) => {
  await signUp(page, 'tools')
  await places(page).getByRole('link', { name: 'Job search', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Job search' })).toBeVisible()
  await expect(page.getByRole('search', { name: 'Search France Travail' })).toBeVisible()
  await expect(page.getByText('No jobs yet')).toBeVisible() // a new user: nothing saved yet
  const career = page.getByRole('region', { name: 'Career' })
  await expect(career.getByRole('link', { name: /^CV/ })).toBeVisible()
  await expectNoA11yViolations(page)

  // Registry tools moved to Studio; a tool's own page still opens by its URL.
  await page.goto('/tools/job_search')
  await expect(page.getByRole('heading', { level: 1, name: 'Search jobs' })).toBeVisible()
  await expect(page.getByText('Takes', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Use in a flow' })).toBeVisible()
})
