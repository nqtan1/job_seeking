import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, signUp } from './support.ts'

test('Daybook agents: the list, Setup saved as a new version, levels, permissions and pause', async ({
  page,
}) => {
  await signUp(page, 'dbagents')
  await go(page, 'Agents')
  await expect(page.getByRole('heading', { level: 1, name: 'Agents' })).toBeVisible()
  await page.getByRole('button', { name: 'New agent' }).click() // a blank agent opens at once
  await expect(page).toHaveURL(/agent=/)
  const index = page.getByRole('region', { name: 'Your agents' })
  await expect(index.getByRole('button').first()).toContainText(/My agent.*A\d/)
  await expect(page.getByLabel('Instructions')).toContainText('Describe what this agent')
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

  await page.getByRole('button', { name: 'Setup', exact: true }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Archive this agent' }).click()
  await expectNoA11yViolations(page) // the confirm state too (a solid red button, 4.5:1 in both themes)
  await page.getByRole('button', { name: 'Yes, archive' }).click()
  await expect(page.getByText('Agent archived.')).toBeVisible()
  await expect(page.getByText('No agents yet')).toBeVisible()

  await page.getByRole('button', { name: 'Pause all agents' }).click()
  await expect(page.getByRole('button', { name: 'Resume all agents' })).toBeVisible()
  await expect(page.getByText(/All agents are paused/)).toBeVisible()
  await expectNoA11yViolations(page) // paused: the masthead must not push the phone sideways
})
