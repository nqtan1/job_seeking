import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

// Chromium's fake microphone; the server writes down and speaks with canned answers.
test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

test('voice: dictate a question, send it, listen to the answer', async ({ page }) => {
  await signUp(page, 'voice')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Dictate' }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'OK', exact: true }).click()
  const done = page.getByRole('button', { name: 'Done', exact: true })
  await expect(done).toBeFocused()
  await expectNoA11yViolations(page)
  await page.waitForTimeout(1000) // something to record
  await done.click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toHaveValue('What do I have today?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()

  const listen = page.getByRole('button', { name: 'Listen', exact: true })
  await expect(listen).toBeVisible({ timeout: 60_000 })
  const spoken = page.waitForResponse((r) => r.url().endsWith('/api/v1/voice/speech'))
  await listen.click()
  expect((await spoken).status()).toBe(200)
  const stop = page.getByRole('button', { name: 'Stop listening' })
  // the canned sound may be over before the click lands
  await stop.click({ timeout: 2000 }).catch(() => {})
  await expect(listen).toBeVisible()
  await expectNoA11yViolations(page)
})
