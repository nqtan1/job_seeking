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

test('a big request in the chat is handed to a work on one click, which answers it and can then repeat', async ({
  page,
}) => {
  await signUp(page, 'handover')
  await page.goto('/chat')
  await page.getByLabel('Message', { exact: true }).fill('Hand over the rents question')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Work on “Lyon or Porto” in the background').first()).toBeVisible()
  await expect(page.getByText('Minutes, at most')).toBeVisible()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await page.getByRole('link', { name: 'Open the work' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Lyon or Porto' })).toBeVisible()
  await expect(page.getByText('Lyon is a little cheaper than Porto.')).toBeVisible({
    timeout: 30_000,
  })
  // finished: the chat opens with the request as a draft, and sending it gives a plan to confirm
  await page.getByRole('link', { name: 'Repeat this' }).click()
  const box = page.getByLabel('Message', { exact: true })
  await expect(box).toHaveValue(/Every Monday at 08:00.*Compare the rent in Lyon and in Porto/s)
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Steps' })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
})

test('an answer whose stream was cut shows by itself, without a reload', async ({ page }) => {
  await signUp(page, 'cutoff')
  await page.goto('/chat')
  // the server answers in full; the page only gets the first bytes, as when the proxy hangs up
  await page.route('**/coach/conversations/*/messages', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    await route.fetch()
    await route.fulfill({ contentType: 'text/event-stream', body: ': ping\n\n' })
  })
  await page.getByLabel('Message', { exact: true }).fill('Lyon or Paris')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const chat = page.getByRole('region', { name: 'Conversation' })
  await expect(chat.getByText('Lyon keeps you 440 € a month better off').first()).toBeVisible({
    timeout: 20_000,
  })
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/)
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('')
})
