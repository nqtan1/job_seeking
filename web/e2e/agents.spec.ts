import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('Daybook agents: the list, Setup saved as a new version, levels, permissions and pause', async ({
  page,
}) => {
  await signUp(page, 'dbagents')
  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/helpers') // create one the usual way: from a template
  await page.getByRole('button', { name: 'Use: Follow-up writer' }).click()
  await expect(page.getByLabel('Instructions')).toContainText('follow-up')

  await page.goto('/agents')
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible()
  const index = page.getByRole('region', { name: 'Your agents' })
  const row = index.getByRole('button').first()
  await expect(row).toContainText(/A\d/)
  await row.click()
  await expect(page).toHaveURL(/agent=/)
  await expectNoA11yViolations(page)

  await page.getByLabel('Instructions').fill('Keep answers short.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Saved as version \d+/)).toBeVisible()

  await page.getByRole('button', { name: 'Level', exact: true }).click()
  await page.getByRole('radio', { name: /A1/ }).check()
  await page.getByRole('button', { name: 'Set this level' }).click()
  await expect(page.getByText('Level changed.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Permissions' })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('button', { name: 'Pause all agents' }).click()
  await expect(page.getByRole('button', { name: 'Resume all agents' })).toBeVisible()
  await expect(page.getByText(/All agents are paused/)).toBeVisible()
})
