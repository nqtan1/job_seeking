import { expect, type Page, test } from '@playwright/test'
import { expectNoA11yViolations, narrow, signUp } from './support.ts'

// On a phone the conversation comes first; the sources pane is one tap away.
const openPane = async (page: Page) => {
  if (narrow(page)) await page.getByRole('button', { name: 'Show sources' }).click()
}

test('Daybook work: start a work, find it in the list, open it, delete it', async ({ page }) => {
  await signUp(page, 'work')
  await page.goto('/work')
  await expect(page.getByRole('heading', { level: 1, name: 'Your works' })).toBeVisible()
  await expect(page.getByText('No work yet')).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByLabel('What is this work about?').fill('Long-context methods')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await expect(page.getByText('Ask a question to start.', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Message')).toBeVisible()
  await openPane(page)
  await expect(page.getByText('No sources yet', { exact: false })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('link', { name: 'All works' }).click()
  const list = page.getByRole('list', { name: 'Your works' })
  await list.getByRole('link', { name: /Long-context methods/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await openPane(page)
  await page.getByRole('button', { name: 'How I got this' }).click()
  await expect(page.getByText('No step yet.')).toBeVisible()

  // right click on the row: the menu asks once more, then the work is gone for good
  await page.getByRole('link', { name: 'All works' }).click()
  await list.getByRole('link', { name: /Long-context methods/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('menuitem', { name: 'Confirm: delete' }).click()
  await expect(page.getByText('No work yet')).toBeVisible()
  await page.reload()
  await expect(page.getByText('No work yet')).toBeVisible()
})

test('a request with several parts: its to-do list is worked through and kept with the answer', async ({
  page,
}) => {
  await signUp(page, 'worktodo')
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('Lyon or Porto')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await page.getByLabel('Message').fill('Compare the rent in Lyon and in Porto')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText('Lyon is a little cheaper than Porto.')).toBeVisible({
    timeout: 30_000,
  })
  await page.getByText('To-do list: 2 of 3 done').click()
  const items = page.getByRole('list', { name: 'To-do list' }).getByRole('listitem')
  await expect(items).toHaveCount(3)
  await expect(items.nth(0)).toContainText('About 900 EUR a month')
  await expect(items.nth(2)).toContainText('No reliable source')
  await expectNoA11yViolations(page)

  // two agents did it at the same time: their own steps open under the step they shared
  await page.getByRole('button', { name: 'How I got this' }).first().click()
  await expect(page.getByText('Agents worked at the same time')).toBeVisible()
  await page.locator('summary', { hasText: 'Rent in Porto' }).click()
  await expect(page.getByText('A scripted report.', { exact: false }).last()).toBeVisible()
  await expectNoA11yViolations(page)
})

test('Work: write to the agent while it works, stop it, let it go on', async ({ page }) => {
  await signUp(page, 'harness')
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('Two options')
  await page.getByRole('button', { name: 'Start a work' }).click()
  const box = page.getByLabel('Message')
  await box.fill('Compare A and B [compare]')
  await box.press('Enter')
  const stop = page.getByRole('button', { name: 'Stop', exact: true })
  await expect(stop).toBeVisible()
  await box.fill('Add Lyon')
  if (narrow(page)) await page.getByRole('button', { name: 'Send', exact: true }).click()
  else await box.press('Enter')
  await expect(page.getByText('Add Lyon')).toBeVisible()
  await expectNoA11yViolations(page)

  await stop.click()
  const go = page.getByRole('button', { name: 'Continue', exact: true })
  await expect(go).toBeVisible()
  await expect(stop).toBeHidden()
  await expectNoA11yViolations(page)
  await go.click()
  await expect(page.getByText('Compared with Lyon', { exact: false })).toBeVisible({
    timeout: 25_000,
  })
  await expect(page.getByRole('link', { name: 'source' }).first()).toBeVisible()

  await openPane(page)
  await page
    .getByRole('complementary', { name: 'Sources and steps' })
    .getByRole('button', { name: 'How I got this' })
    .click()
  await expect(page.getByText('Settled: option A exists.', { exact: false }).first()).toBeVisible()
})
