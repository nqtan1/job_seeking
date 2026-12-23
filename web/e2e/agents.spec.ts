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
  // the cards only: the region starts with the skills shared by every agent
  const cards = page.getByRole('list', { name: 'Your agents' })
  await expect(cards.getByRole('button').first()).toContainText(/My agent.*A\d/)
  await expect(page.getByLabel('Instructions')).toContainText('Describe what this agent')
  await expectNoA11yViolations(page)

  await page.getByLabel('Instructions').fill('Keep answers short.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Saved as version \d+/)).toBeVisible()

  // a verifier: it opens pages in flows, takes a second input and gives back separate fields
  await page.getByRole('checkbox', { name: 'Read a web page' }).check()
  await page.getByLabel('Also use these tools when it runs in a flow').check()
  await page.getByRole('button', { name: 'Add an input' }).click()
  await page.getByLabel('What it gives back').selectOption('fields')
  await page.getByRole('button', { name: 'Add a field' }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText(/Saved as version \d+/)).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Also use these tools when it runs in a flow')).toBeChecked()
  await expect(page.getByLabel('Field name 2')).toHaveValue('field_2')

  await page.getByRole('button', { name: 'Level', exact: true }).click()
  await page.getByRole('radio', { name: /A1/ }).check()
  await page.getByRole('button', { name: 'Set this level' }).click()
  await expect(page.getByText('Level changed.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Permissions' })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('button', { name: 'Skills', exact: true }).click()
  const skills = page.getByRole('region', { name: 'Skills', exact: true })
  await expect(skills.getByText('0 of 3 on')).toBeVisible()
  await skills.getByLabel('Skill files (.md)').setInputFiles({
    name: 'tone.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Calm tone\nStay calm and kind.'),
  })
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Calm tone')
  await expect(page.getByLabel('Instructions')).toHaveValue('Stay calm and kind.')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await skills.getByRole('button', { name: 'Add a skill' }).click()
  await page.getByLabel('Start from').selectOption({ label: 'Honest fit scoring' })
  await expect(page.getByLabel('Instructions')).toContainText('Name the gaps clearly')
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Save skill' }).click()
  await expect(skills.getByText('Honest fit scoring')).toBeVisible()
  await expect(skills.getByText('1 of 3 on')).toBeVisible()
  await skills.getByRole('button', { name: 'Honest fit scoring: On' }).click()
  await expect(skills.getByText('0 of 3 on')).toBeVisible()
  await skills.getByRole('button', { name: 'Honest fit scoring: On' }).click()
  await expect(skills.getByText('1 of 3 on')).toBeVisible()
  await skills.getByRole('button', { name: 'Edit: Honest fit scoring' }).click()
  await page.getByLabel('Instructions').fill('Always say the gaps first.')
  await page.getByRole('button', { name: 'Save skill' }).click()
  await expect(skills.getByText('Always say the gaps first.')).toBeVisible()
  await expectNoA11yViolations(page)
  await skills.getByRole('button', { name: 'Delete: Honest fit scoring' }).click()
  await skills.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(skills.getByText('0 of 3 on')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Skills for every agent' })).toBeVisible()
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
