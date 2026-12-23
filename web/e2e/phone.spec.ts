import { expect, test, type Page } from '@playwright/test'
import { expectNoA11yViolations, places, signUp } from './support.ts'

test.use({ hasTouch: true })

const rect = async (page: Page, name: string) =>
  (await page.getByLabel(name, { exact: true }).boundingBox())!

/** The message box is docked: all of it on screen, right above the bottom bar (or the keyboard). */
async function expectDocked(page: Page, floor: number) {
  // the layout follows a resize a moment later: it must settle there, not be there at once
  await expect(async () => {
    const box = await rect(page, 'Message')
    const send = (await page.getByRole('button', { name: 'Send', exact: true }).boundingBox())!
    const end = Math.max(box.y + box.height, send.y + send.height)
    expect(end).toBeLessThanOrEqual(floor)
    expect(end).toBeGreaterThan(floor - 70)
  }).toPass({ timeout: 5000 })
}

test('a foldable phone: one screen to chat, the box stays, the chats stand beside it when open', async ({
  page,
}) => {
  test.skip(test.info().project.name === 'desktop', 'it sets its own sizes')
  await page.setViewportSize({ width: 344, height: 780 })
  await signUp(page, 'fold')
  await places(page).getByRole('link', { name: 'Ask' }).click()
  await expect(page).toHaveURL(/\/chat$/)
  await expect(places(page).getByRole('link', { name: 'Ask' })).toHaveAttribute('aria-current', 'page') // prettier-ignore
  const bar = (await places(page).boundingBox())!.y
  await expectDocked(page, bar)

  const box = page.getByLabel('Message', { exact: true })
  const send = page.getByRole('button', { name: 'Send', exact: true })
  await box.fill('First line')
  await box.press('Enter') // a touch keyboard: a new line, not a half-written message sent
  await expect(box).toHaveValue('First line\n')
  await box.pressSequentially('and the rest. '.repeat(30))
  await send.click()
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 60_000 })
  await box.fill('And a second question, long enough. '.repeat(20))
  await send.click()
  await expect(page.getByText('Votre profil est solide.')).toHaveCount(2, { timeout: 60_000 })
  await expectDocked(page, bar) // a long chat scrolls behind it
  await expectNoA11yViolations(page)

  // the keyboard is up: the bar leaves, the box sits on the keyboard
  await box.focus()
  await page.setViewportSize({ width: 344, height: 430 })
  await expect(places(page)).toBeHidden()
  await expectDocked(page, 430)

  // unfolded: the chats beside the chat; folded again: the chat alone, no drawer thrown over it
  await box.blur()
  await page.setViewportSize({ width: 690, height: 760 })
  await expect(page.getByRole('complementary', { name: 'Chats' })).toBeVisible()
  await expectNoA11yViolations(page)
  await page.setViewportSize({ width: 344, height: 780 })
  await expect(page.getByRole('complementary', { name: 'Chats' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Chats' })).toBeHidden()

  // Work: the same docked box, and the sources take the screen one at a time
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('Long-context methods')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Long-context methods' })).toBeVisible()
  await expectDocked(page, bar)
  await page.getByRole('button', { name: 'Show sources' }).click()
  await expect(page.getByText('No sources yet', { exact: false })).toBeVisible()
  await expect(page.getByLabel('Message', { exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Hide sources' }).click()
  await expect(page.getByLabel('Message', { exact: true })).toBeVisible()
})
