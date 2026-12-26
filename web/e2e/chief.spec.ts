import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

// ADR 0090: an idea in the chat becomes a plan, one click starts it, the run is reported.
test('the Assistant plans a flow, starts it on one click and reports what it found', async ({
  page,
}) => {
  await signUp(page, 'chief')
  await page.goto('/chat')
  await page.getByLabel('Message', { exact: true }).fill('Watch bike prices every morning')
  await page.getByRole('button', { name: 'Send', exact: true }).click()

  const steps = page.getByRole('list', { name: 'Steps' })
  await expect(steps).toContainText("Find today's price", { timeout: 60_000 })
  await expect(page.getByText(/item: gravel bike/)).toBeVisible()
  await expect(page.getByText(/Every day at/)).toBeVisible()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Open the flow' }).first()).toBeVisible()

  // the scripted worker runs it at once, then writes the report
  await expect(async () => {
    await page.goto('/inbox')
    await expect(page.getByText('Best price today: 900 EUR.').first()).toBeVisible({
      timeout: 3_000,
    })
  }).toPass({ timeout: 60_000 })
  await expectNoA11yViolations(page)
})
