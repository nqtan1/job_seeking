import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expectNoA11yViolations, FIXTURES, narrow, signUp } from './support.ts'

test('files in a chat: attach, send, open beside the chat, remove', async ({ page }) => {
  await signUp(page, 'chatfiles')
  await page.goto('/chat')
  const picker = page.getByLabel('Files to send', { exact: true })
  await picker.setInputFiles([
    {
      name: 'cv_sample.pdf',
      mimeType: 'application/pdf',
      buffer: readFileSync(path.join(FIXTURES, 'cv_sample.pdf')),
    },
    { name: 'todo.md', mimeType: 'text/markdown', buffer: Buffer.from('# To do\n- buy milk') },
    { name: 'sheet.xlsx', mimeType: 'application/zip', buffer: Buffer.from('PK') },
  ])
  await expect(page.getByText(/sheet\.xlsx: This file type cannot be read/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove todo.md' })).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('button', { name: 'Send', exact: true }).click() // files are enough
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 60_000 })
  await page.reload() // stored with their message
  await page.getByRole('button', { name: 'Show todo.md' }).click()
  await expect(page.getByText('buy milk')).toBeVisible()
  await expect(page.getByText(/Only this chat can read these files/)).toBeVisible()
  await expectNoA11yViolations(page)

  await page.getByRole('button', { name: 'Remove', exact: true }).click()
  await page.getByRole('button', { name: 'Confirm remove' }).click()
  await expect(page.getByRole('button', { name: 'todo.md' })).toHaveCount(0)
  if (narrow(page)) await page.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Show cv_sample.pdf' })).toBeVisible()
})

test('a work: paste a picture, pick the model, open the picture again', async ({ page }) => {
  await signUp(page, 'workfiles')
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('My desk')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await page.getByRole('textbox', { name: 'Message' }).focus()
  await page.evaluate(`(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 60, height: 40 })
    canvas.getContext('2d').fillRect(5, 5, 30, 20)
    const data = new DataTransfer()
    const blob = await new Promise((done) => canvas.toBlob(done))
    data.items.add(new File([blob], 'desk.png', { type: 'image/png' }))
    const paste = new ClipboardEvent('paste', { clipboardData: data, bubbles: true })
    document.activeElement.dispatchEvent(paste)
  })()`)
  await expect(page.getByRole('button', { name: 'Remove desk.png' })).toBeVisible()
  await page.getByRole('button', { name: /^Model/ }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: /^Gemini 3.8 Flash/ }).click()
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Send', exact: true }).click()

  const sent = page.getByRole('button', { name: 'Show desk.png' })
  await expect(sent).toBeVisible()
  await page.reload() // stored with its message; the pick is remembered
  await expect(page.getByRole('button', { name: 'Model: Gemini 3.8 Flash' })).toBeVisible()
  await sent.click()
  await expect(page.getByRole('img', { name: 'desk.png' })).toBeVisible()
  const width = `document.querySelector('img[alt="desk.png"]').naturalWidth`
  await expect.poll(() => page.evaluate(width)).toBe(60) // the picture itself, not a broken link
  await expectNoA11yViolations(page)
  await page.getByRole('button', { name: 'Close', exact: true }).click()

  await page.goto('/chat') // the same pick, in every chat
  await expect(page.getByRole('button', { name: 'Model: Gemini 3.8 Flash' })).toBeVisible()
  await expectNoA11yViolations(page)
})

test('a chat makes the PDF it is asked for and shows it under its reply', async ({ page }) => {
  await signUp(page, 'madefiles')
  await page.goto('/chat')
  await page.getByRole('textbox', { name: 'Message' }).fill('Give me my plan as a PDF')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const read = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/content'))
  await page.getByRole('button', { name: 'Show Study plan.pdf' }).click({ timeout: 60_000 })
  const made = await read
  expect(made.status()).toBe(200)
  // the address without the sign-in opens nothing; "Open the file" shows it from memory in a tab
  expect((await page.request.get(made.url())).status()).toBe(401)
  const tab = page.waitForEvent('popup')
  await page.getByRole('button', { name: 'Open the file' }).click()
  await (await tab).close()
  // drawn by the app, not by the browser's own viewer: a phone has none inside a page
  const shown = page.getByRole('group', { name: 'Study plan.pdf' })
  await expect(shown.locator('canvas').first()).toBeVisible()
  await expect(shown.locator('[data-page="1"] span').first()).toBeAttached() // its text, to select
  const spill = `document.documentElement.scrollWidth - document.documentElement.clientWidth`
  expect(await page.evaluate(spill)).toBeLessThanOrEqual(0)
  await expectNoA11yViolations(page)
})

test('a password typed in a chat is taken out, and the person is told', async ({ page }) => {
  await signUp(page, 'guardrail')
  await page.goto('/chat')
  await page.getByRole('textbox', { name: 'Message' }).fill('My password is hunter2! Help me.')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const told = page.getByText(/Sensitive data .* was removed from your message/)
  await expect(told.first()).toBeVisible() // under the reply, and beside it on a wide screen
  await expect(page.getByText('My password is [PASSWORD] Help me.').last()).toBeVisible()
  await expect(page.getByText('hunter2')).toHaveCount(0)
  await expectNoA11yViolations(page)
})

test('a blocked question stays in the chat with the reason, and the chat goes on', async ({
  page,
}) => {
  await signUp(page, 'blocked')
  await page.goto('/chat')
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('Refuse this question')
  await box.press('Enter')
  const said = page.getByRole('note').filter({ hasText: 'Blocked by the guardrail.' })
  await expect(said).toBeVisible()
  await expect(page).toHaveURL(/\/chat\/.+/)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expectNoA11yViolations(page)

  await page.reload()
  await expect(page.getByText('Refuse this question')).toBeVisible()
  await expect(said).toBeVisible()

  await page.getByRole('textbox', { name: 'Message' }).fill('Good morning')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Listen', exact: true })).toHaveCount(2)
  await expect(said).toHaveCount(1)
})
