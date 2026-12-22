import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('chat with a flow: it says which agent it asked and why, and where each point comes from', async ({
  page,
}) => {
  await signUp(page, 'flowchat')
  await page.goto('/agents')
  await page.getByRole('button', { name: 'New agent' }).first().click()
  await expect(page.getByRole('heading', { name: 'My agent' }).first()).toBeVisible()

  await page.goto('/automate')
  await page.getByLabel('Name of the new flow').fill('Morning desk')
  await page.getByRole('button', { name: 'New flow' }).click()
  await page.getByRole('link', { name: 'Chat with this flow' }).click()
  await expect(page.getByRole('heading', { level: 2, name: /Morning desk/ })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByLabel('Message', { exact: true }).fill('How is my profile?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Votre profil est solide.').first()).toBeVisible({ timeout: 60_000 })
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/)
  await expect(page.getByRole('list', { name: 'Agents asked' })).toContainText('It fits best.')
  await expect(page.getByText('0 of 2 key points found in a source')).toBeVisible()
  await expect(page.getByText(/Only in what .* reported/)).toBeVisible()
  await expect(page.getByText(/check it yourself/)).toBeVisible()
  await expectNoA11yViolations(page)
  await page.reload() // stored with the answer
  await expect(page.getByRole('button', { name: 'Ask to fix these points' })).toBeVisible()
})
