import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, signUp } from './support.ts'

test('job search: the workspace searches offers, keeps the career pages near, and a tool page opens', async ({
  page,
}) => {
  await signUp(page, 'tools')
  await go(page, 'Jobs') // the Jobs row opens the job search workspace (ADR 0051)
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

test('Daybook tools: each tool with its level and state, its settings, and the connections', async ({
  page,
}) => {
  await signUp(page, 'dbtools')
  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/tools')
  await expect(page.getByRole('heading', { level: 1, name: 'Tools' })).toBeVisible()
  const index = page.getByRole('region', { name: 'Tools and connections' })
  const row = index.getByRole('button', { name: /Search jobs/ })
  await expect(row).toContainText('A0')
  await row.click()
  await expect(page).toHaveURL(/tool=job_search/)
  await expect(page.getByRole('heading', { level: 2, name: 'Search jobs' })).toBeVisible()
  await expect(page.getByText('Nothing to set up: this tool works as it is.')).toBeVisible()
  await expectNoA11yViolations(page)

  await index.getByRole('button', { name: 'MCP servers' }).click()
  await expect(page).toHaveURL(/connect=mcp/)
  await expect(page.getByText('No MCP server yet.')).toBeVisible()
  await expect(page.getByLabel('Server address (https)')).toBeVisible()

  await page.goto('/tools?connect=google') // where a "not connected" reason sends the person
  await expect(page.getByRole('heading', { level: 2, name: 'Google Calendar' })).toBeVisible()
  await expectNoA11yViolations(page)
})
