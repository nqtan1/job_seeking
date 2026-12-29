import path from 'node:path'
import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, FIXTURES, signUp } from './support.ts'

test('a PDF opens for its owner, and its address opens nothing in another browser', async ({
  page,
  browser,
}) => {
  await signUp(page, 'privatefile')
  await page.goto('/library')
  await page.getByLabel('Add a paper').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  await expect(page.getByText('Indexed for your agents: 1 of 1')).toBeVisible({ timeout: 30_000 })
  const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/content'))
  await page.getByRole('table', { name: 'Library items' }).getByRole('button').first().click()
  const answer = await read
  expect(answer.status()).toBe(200)
  await expect(page.locator('[data-page="1"] canvas')).toBeVisible()
  await expectNoA11yViolations(page)
  // nothing on the page points at the storage, nor at a link that works on its own
  expect(await page.content()).not.toMatch(/X-Goog-Signature|storage\.googleapis|_dev\/storage/)

  const other = await browser.newContext()
  const stranger = await other.request.get(answer.url())
  expect(stranger.status()).toBe(401)
  expect(await stranger.text()).not.toContain('%PDF')
  await other.close()
})
