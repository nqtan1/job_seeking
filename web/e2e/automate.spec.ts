import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('Daybook automate: build a step list, save versions, run it, approve the review, see it finish', async ({
  page,
}) => {
  await signUp(page, 'automate')
  await page.goto('/automate')
  await expect(page.getByText('Pick a flow to see its steps.')).toBeVisible()
  await page.getByLabel('Name of the new flow').fill('Morning check')
  await page.getByRole('button', { name: 'New flow' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Morning check' })).toBeVisible()
  await expect(page.getByText('No step yet: add the first one.')).toBeVisible()
  await expectNoA11yViolations(page)

  const add = async (name: string) => {
    await page.getByRole('button', { name: '+ Add a step' }).click()
    await page.getByRole('list', { name: 'Add a step' }).getByRole('button', { name }).click()
  }
  await add('Your review')
  await add('Wait')
  await page.getByLabel(/Wait for \(minutes\)/).fill('5')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByRole('button', { name: /Move up/ }).click() // keyboard path: buttons, not drag
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.getByText('Version 2')).toBeVisible()
  await expectNoA11yViolations(page)

  // reorder by keyboard (Space lifts, arrows move, Space drops), then back by dragging the grip
  const steps = page.locator('li').filter({ hasText: /Step \d/ })
  await expect(steps.first()).toContainText('Wait')
  await page.getByRole('button', { name: /Reorder step 2/ }).focus()
  await page.keyboard.press('Space')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Space')
  await expect(steps.first()).toContainText('Your review')
  await page.getByRole('button', { name: /Reorder step 2/ }).dragTo(steps.first(), {
    targetPosition: { x: 40, y: 2 },
  })
  await expect(steps.first()).toContainText('Wait')

  // the Wait would sleep for minutes: take it out again, then run what is left
  await expect(page.getByRole('heading', { level: 2, name: 'Wait' })).toBeVisible() // still chosen
  await page.getByRole('button', { name: 'Remove step' }).click()
  await page.getByRole('button', { name: 'Save version' }).click()
  await expect(page.getByText('Version 3')).toBeVisible()

  await page.getByLabel(/Start with/).fill('Three offers to read')
  await page.getByRole('button', { name: 'Run now' }).click()
  await expect(page.getByText('waiting for you', { exact: true })).toBeVisible({ timeout: 60_000 })
  const review = page.getByRole('region', { name: 'Review', exact: true })
  await expect(review).toContainText('Three offers to read')
  await expectNoA11yViolations(page)
  await review.getByRole('button', { name: 'Approve' }).click()
  await expect(page.getByText(/Run finished/)).toBeVisible({ timeout: 60_000 })

  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Archive this flow' }).click()
  await expectNoA11yViolations(page) // the confirm state too (a solid red button, 4.5:1 in both themes)
  await page.getByRole('button', { name: 'Yes, archive' }).click()
  await expect(page.getByText('Flow archived.')).toBeVisible()
  await expect(page.getByText('Pick a flow to see its steps.')).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'Flows' }).getByText('Morning check'),
  ).toHaveCount(0)
})
