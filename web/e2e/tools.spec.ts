import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, signUp } from './support.ts'

test('job search: the workspace searches offers; an old tool address opens it on Tools', async ({
  page,
}) => {
  await signUp(page, 'tools')
  await go(page, 'Jobs') // Job search, its Offers tab
  await expect(page.getByRole('search', { name: 'Search France Travail' })).toBeVisible()
  await expect(page.getByText('No jobs yet')).toBeVisible() // a new user: nothing saved yet
  await expectNoA11yViolations(page)

  await page.goto('/tools/job_search') // a tool's old page: the Tools screen with it open
  await expect(page).toHaveURL(/\/tools\?tool=job_search$/)
  await expect(page.getByRole('heading', { level: 2, name: 'Search jobs' })).toBeVisible()
})

test('Daybook tools: each tool with its level and state, its settings, and the connections', async ({
  page,
}) => {
  await signUp(page, 'dbtools')
  await page.goto('/tools')
  await expect(page.getByRole('heading', { level: 1, name: 'Tools' })).toBeVisible()
  const index = page.getByRole('region', { name: 'Tools and connections' })
  const row = index.getByRole('button', { name: /Search jobs/ })
  await expect(row).toContainText('A0')
  await row.click()
  await expect(page).toHaveURL(/tool=job_search/)
  await expect(page.getByRole('heading', { level: 2, name: 'Search jobs' })).toBeVisible()
  await expect(page.getByText('Nothing to set up: this tool works as it is.')).toBeVisible()
  const tryIt = page.getByRole('region', { name: 'Try it' })
  await expect(tryIt.getByLabel('query')).toBeVisible() // inputs as boxes, Run disabled until filled
  await expect(tryIt.getByRole('button', { name: 'Run it now' })).toBeDisabled()
  await expectNoA11yViolations(page)

  await index.getByRole('button', { name: 'MCP servers' }).click()
  await expect(page).toHaveURL(/connect=mcp/)
  await expect(page.getByText('No MCP server yet.')).toBeVisible()
  await expect(page.getByLabel('Server address (https)')).toBeVisible()

  await page.goto('/tools?connect=google') // where a "not connected" reason sends the person
  await expect(page.getByRole('heading', { level: 2, name: 'Google Calendar' })).toBeVisible()
  await expectNoA11yViolations(page)
})

test('Tools: a connection that is not set up has a guide with the redirect address and key names', async ({
  page,
}) => {
  await signUp(page, 'guide')
  await page.goto('/tools?connect=google')
  await page.getByRole('button', { name: 'How to set this up' }).click()
  const guide = page.getByRole('dialog', { name: 'How to set this up' })
  await expect(guide).toContainText('/connections/google')
  await expect(guide).toContainText('GOOGLE_OAUTH_CLIENT_ID')
  await expect(guide).toContainText('GOOGLE_OAUTH_CLIENT_SECRET')
  await expectNoA11yViolations(page)
  await page.setViewportSize({ width: 390, height: 800 })
  await expectNoA11yViolations(page)
})
