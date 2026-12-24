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
  await expect(page.getByText('Indexed for your agents: 1 of 1')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Indexed 1' }).click() // each count shows only its papers
  await expect(page).toHaveURL(/state=ready/)
  await expect(row).toBeVisible()
  await page.getByRole('button', { name: 'Indexed 1' }).click()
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

  // renamed beside the preview, then from the menu of its row; the server keeps it
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('My own title')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 2, name: 'My own title' })).toBeVisible()
  await row.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  await expect(table.getByRole('textbox', { name: 'Title' })).toBeFocused()
  await expectNoA11yViolations(page)
  await page.keyboard.press('End')
  await page.keyboard.type(' 2')
  await page.keyboard.press('Enter')
  await expect(row).toHaveText(/My own title 2/)
  await page.reload()
  await expect(page.getByRole('heading', { level: 2, name: 'My own title 2' })).toBeVisible()

  // the person's switch: off leaves the agents' index, on comes back to it by itself
  const agents = page.getByRole('checkbox', { name: 'Agents can read this paper' })
  await expect(page.getByText('Indexed: your agents can search it.')).toBeVisible()
  await agents.click()
  await expect(page.getByText('Not indexed, and it costs no AI.')).toBeVisible()
  await expect(agents).not.toBeChecked()
  await expectNoA11yViolations(page)
  await agents.click()
  await expect(page.getByText('Indexed: your agents can search it.')).toBeVisible({
    timeout: 45_000,
  })

  // "Ask" opens a chat that searches this paper only
  await page.getByRole('link', { name: 'Ask about this paper' }).click()
  await expect(page).toHaveURL(/\/chat\?scope=/)
  await expect(page.getByRole('button', { name: /^Search in: / })).toBeVisible()
  await page.goto(link)
  await expect(page.getByRole('region', { name: 'Document viewer' })).toBeVisible()

  // desktop: dragging the line between the columns gives the paper more room, and it is remembered
  const sheet = page.locator('[data-page="1"]')
  const width = () => sheet.evaluate((e) => e.getBoundingClientRect().width)
  if (test.info().project.name !== 'phone') {
    const before = await width()
    const handle = page.getByRole('separator', { name: 'Resize the columns' })
    const line = (await handle.boundingBox())!
    await page.mouse.move(line.x + line.width / 2, line.y + 200)
    await page.mouse.down()
    await page.mouse.move(line.x - 200, line.y + 200, { steps: 5 })
    await page.mouse.up()
    await expect(handle).toHaveAttribute('aria-valuenow', '28') // 46% less 216 of 1200 px
    await expect.poll(width).toBeGreaterThan(before + 150)
    await page.reload()
    await expect(handle).toHaveAttribute('aria-valuenow', '28')
    await expect(sheet.locator('canvas')).toBeVisible()
  }
  await page.screenshot({ path: test.info().outputPath('library.png') })

  // a work on that paper shows it under Sources by itself, before the agent kept any quote
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('Read the paper')
  await page.getByRole('button', { name: 'Start a work' }).click()
  const where = page.getByRole('region', { name: 'Agents search in' })
  await where.getByRole('button', { name: 'Choose where' }).click()
  await where.getByRole('checkbox').first().click()
  await where.getByRole('button', { name: 'Done', exact: true }).click()
  if (test.info().project.name === 'phone')
    await page.getByRole('button', { name: 'Show sources' }).click()
  await expect(sheet.locator('canvas')).toBeVisible()
  if (test.info().project.name !== 'phone') {
    const before = await width()
    const hint = page.getByText('Ask a question to start.', { exact: false })
    await expect(hint).toHaveCSS('font-size', /^1[45]/)
    const line = (await page.getByRole('separator', { name: 'Resize the columns' }).boundingBox())!
    await page.mouse.move(line.x + line.width / 2, line.y + 200)
    await page.mouse.down()
    await page.mouse.move(line.x - 300, line.y + 200, { steps: 5 })
    await page.mouse.up()
    await expect.poll(width).toBeGreaterThan(before + 250)
    // the conversation's text follows its column
    await expect(hint).toHaveCSS('font-size', /^13/)
  }
  await expectNoA11yViolations(page)
  await page.screenshot({ path: test.info().outputPath('work.png') })

  // a chat limited to a collection keeps it after its first answer
  await page.goto('/library')
  await page.getByLabel('New collection').fill('Robots')
  await page.getByRole('button', { name: 'Create' }).click()
  // saved before leaving: a page load would cancel the request
  await expect(page.getByRole('listitem').filter({ hasText: 'Robots' })).toBeVisible()
  await page.goto('/chat')
  await page.getByRole('button', { name: /^Search in/ }).click()
  await page.getByRole('checkbox', { name: /Robots/ }).click()
  await expectNoA11yViolations(page)
  await page.screenshot({ path: test.info().outputPath('chat-where.png') })
  await page.keyboard.press('Escape')
  await page.getByRole('textbox', { name: 'Message' }).fill('What do my papers say?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+/)
  await page.reload()
  await expect(page.getByRole('button', { name: 'Search in: Robots' })).toBeVisible()
})
