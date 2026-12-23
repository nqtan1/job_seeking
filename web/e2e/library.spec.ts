import { expect, test } from '@playwright/test'
import path from 'node:path'
import { expectNoA11yViolations, FIXTURES, signUp } from './support.ts'

test('the library: empty, upload a paper, filter, open it from a link', async ({ page }) => {
  await signUp(page, 'library')
  await page.goto('/library')
  await expect(page.getByRole('heading', { level: 1, name: 'Library' })).toBeVisible()
  await expect(page.getByText('Nothing in the library yet')).toBeVisible()

  await page.getByLabel('Add a paper').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  // the row first shows "Untitled"; once the worker has read the pages it shows the first line
  const left = (loc: ReturnType<typeof page.locator>) =>
    loc.evaluate((e) => e.getBoundingClientRect().left)
  const h1 = await left(page.getByRole('heading', { level: 1 }))
  // desktop: content and masthead share one left edge; a phone (places in the bottom bar): the gutter
  if (test.info().project.name === 'phone') expect(h1).toBeGreaterThan(8)
  else
    expect(
      Math.abs(
        h1 - (await left(page.getByRole('navigation', { name: 'Main' }).locator('li').first())),
      ),
    ).toBeLessThan(2)

  const row = page.getByRole('table', { name: 'Library items' }).getByRole('button').first()
  await expect(row).toBeVisible()
  // the worker reads and indexes it; the screen follows by itself until the agents can search it
  await expect(page.getByText('Not searchable by your agents yet')).toHaveCount(0, {
    timeout: 30_000,
  })
  await expect(page.getByText('Drop a PDF here, or choose a file')).toBeVisible() // the old name is gone

  await page.getByLabel('Group').selectOption('research')
  await expect(page).toHaveURL(/group=research/)
  await expect(page.getByText('No item matches these filters')).toBeVisible()
  await page.getByLabel('Group').selectOption('')
  await expect(row).toBeVisible()

  // a long title is cut in its row, it never widens the index under the preview
  const table = page.getByRole('table', { name: 'Library items' })
  expect(await table.evaluate((e) => e.scrollWidth <= e.parentElement!.clientWidth)).toBe(true)

  await row.click()
  await expect(page).toHaveURL(/doc=/)
  await expect(page.getByRole('region', { name: 'Document viewer' })).toBeVisible()
  const link = page.url()
  await page.goto(link) // a shared link lands on the same document
  await expect(page.getByRole('region', { name: 'Document viewer' })).toBeVisible()
  await expectNoA11yViolations(page)
})
