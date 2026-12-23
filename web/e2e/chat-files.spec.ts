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
