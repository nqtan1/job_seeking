import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expectNoA11yViolations, signUp } from './support.ts'

// What Chromium's fake microphone hears, again and again: a second of voice, eight of silence. The
// server writes down and speaks with canned answers.
const SPEECH = path.join(tmpdir(), 'recruitai-talk.wav')
const RATE = 16_000
const wav = Buffer.alloc(44 + RATE * 2 * 9)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(RATE, 24)
wav.writeUInt32LE(RATE * 2, 28)
wav.writeUInt16LE(2, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(wav.length - 44, 40)
for (let i = RATE * 2; i < RATE * 3; i++)
  wav.writeInt16LE(Math.round(12_000 * Math.sin(i / 8) * Math.sin(i / 900)), 44 + i * 2)
writeFileSync(SPEECH, wav)

test.use({
  permissions: ['microphone'],
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      `--use-file-for-fake-audio-capture=${SPEECH}`,
    ],
  },
})

test('talk: one tap, then two turns go by without another', async ({ page }) => {
  await signUp(page, 'talk')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'Talk', exact: true }).click()
  await page.getByRole('button', { name: 'Start talking' }).click()
  const bar = page.getByRole('region', { name: 'Talk with the Assistant' })
  await expect(bar).toBeVisible()
  await expectNoA11yViolations(page)
  const spoken = page.waitForResponse((r) => r.url().endsWith('/api/v1/voice/speech'))
  expect((await spoken).status()).toBe(200)
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]+/) // its own address, and the talk goes on
  await expect(page.getByText('What do I have today?', { exact: true })).toHaveCount(2, {
    timeout: 40_000,
  })
  await expect(bar).toBeVisible()
  await expectNoA11yViolations(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible()
})
