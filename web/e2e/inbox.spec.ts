import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

// A research flow stops on its review step (scripted worker, backend/tests/e2e_worker.py); the
// Daybook Inbox shows it, approving lets the run go on. Settings: the privacy section.
test('Daybook inbox: a waiting review approved from the Inbox; Settings by section', async ({
  page,
}) => {
  await signUp(page, 'dbinbox')
  await page.getByRole('link', { name: 'Or research a topic' }).click()
  await page.getByRole('button', { name: 'Use: Research report' }).click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}/, { timeout: 30_000 })
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Run flow' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Question').fill('How fast did solar grow in 2025?')
  await dialog.getByRole('button', { name: 'Watch it run' }).click()
  await expect(page.getByText('Waiting', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/inbox')
  await expect(page.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible()
  await page.getByRole('button', { name: /^Needs you/ }).click()
  await expect(page).toHaveURL(/show=review/)
  const list = page.getByRole('region', { name: 'Messages' })
  await list
    .getByRole('button', { name: /Review/ })
    .first()
    .click()
  await expect(page).toHaveURL(/item=flow-/)
  const card = page.getByRole('region', { name: 'Review', exact: true })
  await expect(card).toContainText('Solar capacity grew in 2025', { timeout: 30_000 })
  await expectNoA11yViolations(page)

  await card.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(page.getByText('Done. The work goes on.')).toBeVisible()
  await expect(list.getByRole('button', { name: /Review/ })).toHaveCount(0)

  await page.goto('/settings?sec=privacy')
  await expect(page.getByRole('heading', { level: 2, name: 'Privacy and data' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Request export' })).toBeVisible()
  await page.getByRole('button', { name: 'Appearance' }).click()
  await expect(page).toHaveURL(/sec=look/)
  await page.getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expectNoA11yViolations(page)
})
