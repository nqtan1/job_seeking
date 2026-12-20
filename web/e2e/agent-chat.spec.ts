import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, go, saveProfileFromCv, signUp } from './support.ts'

test('the Assistant chat: open it from the Menu, ask, get a streamed reply that is stored', async ({
  page,
}) => {
  await signUp(page, 'chat')
  await saveProfileFromCv(page)

  await go(page, 'Assistant') // in the Menu, on a phone and on a desktop
  await expect(page).toHaveURL(/\/chat$/)
  await page.getByLabel('Message', { exact: true }).fill('Draft a follow-up for Acme.')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  // the fake model's streamed reply (backend/tests/e2e_server.py)
  await expect(
    page.getByRole('paragraph').filter({ hasText: 'Votre profil est solide.' }),
  ).toBeVisible({ timeout: 60_000 })
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/) // the chat is stored

  await expectNoA11yViolations(page)
})
