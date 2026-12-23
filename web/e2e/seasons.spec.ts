import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('the season on the masthead: the year ahead, a preview, off, and back on in Settings', async ({
  page,
}) => {
  await signUp(page, 'seasons')
  const mark = page.getByRole('button', { name: /^Seasons:/ })
  await mark.click()
  const panel = page.getByRole('dialog', { name: 'Seasons' })
  await panel.getByRole('button', { name: 'Both', exact: true }).click()
  await panel.getByRole('button', { name: 'Preview: Tết, Lunar New Year' }).first().click()
  await expect(panel).toBeHidden()
  const shower = page.getByTestId('season-shower')
  await expect(shower).toBeVisible()
  await page.keyboard.press('Shift') // work comes first: any key ends it
  await expect(shower).toHaveCount(0, { timeout: 3000 })

  await mark.click()
  await expectNoA11yViolations(page)
  await panel.getByRole('button', { name: 'None, no decoration' }).click()
  await expect(mark).toHaveCount(0)

  await page.goto('/settings?sec=look')
  await page.getByRole('button', { name: 'Automatic' }).click()
  await expect(mark).toBeVisible()
  await expectNoA11yViolations(page)
})
