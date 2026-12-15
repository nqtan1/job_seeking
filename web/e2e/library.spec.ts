import { expect, test } from '@playwright/test'
import path from 'node:path'
import { expectNoA11yViolations, FIXTURES, signUp } from './support.ts'

test('the library: empty, upload a paper, filter, open it from a link', async ({ page }) => {
  await signUp(page, 'library')
  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/library')
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible()
  await expect(page.getByText('Nothing in the library yet')).toBeVisible()

  await page.getByLabel('Add a paper').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  // the row first shows "Untitled"; once the worker has read the pages it shows the first line
  const left = (loc: ReturnType<typeof page.locator>) =>
    loc.evaluate((e) => e.getBoundingClientRect().left)
  const nav = await left(page.getByRole('navigation', { name: 'Main' }).locator('li').first())
  const h1 = await left(page.getByRole('heading', { level: 1 }))
  // desktop: content and masthead share one left edge; phone masthead is reworked in W8, so only a gutter is checked
  if (test.info().project.name === 'phone') expect(h1).toBeGreaterThan(8)
  else expect(Math.abs(h1 - nav)).toBeLessThan(2)

  const row = page.getByRole('table', { name: 'Library items' }).getByRole('button').first()
  await expect(row).toBeVisible()
  await expect(page.getByText('Drop a PDF here, or choose a file')).toBeVisible() // the old name is gone

  await page.getByLabel('Group').selectOption('research')
  await expect(page).toHaveURL(/group=research/)
  await expect(page.getByText('No item matches these filters')).toBeVisible()
  await page.getByLabel('Group').selectOption('')
  await expect(row).toBeVisible()

  await row.click()
  await expect(page).toHaveURL(/doc=/)
  await expect(page.getByRole('region', { name: 'Document viewer' })).toBeVisible()
  const link = page.url()
  await page.goto(link) // a shared link lands on the same document
  await expect(page.getByRole('region', { name: 'Document viewer' })).toBeVisible()
  await expectNoA11yViolations(page)
})
