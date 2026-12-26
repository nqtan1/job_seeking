import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('an answer shows its verdict, charts, offers and sources; it is rated and its steps go to My list', async ({
  page,
}, info) => {
  await signUp(page, 'blocks')
  await page.goto('/chat')
  await page.getByLabel('Message', { exact: true }).fill('Lyon or Paris?')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}/, { timeout: 60_000 })
  await expect(page.getByText('Rent per month').first()).toBeVisible()

  const marks = page.getByRole('button', { name: 'Rent observatory', exact: true })
  await expect(marks).toHaveCount(3) // the verdict and both rows of the table
  await marks.nth(1).focus()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('tooltip')).toContainText('The median rent of a studio')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)

  for (const phone of [false, true]) {
    if (phone) await page.setViewportSize({ width: 390, height: 844 })
    const wide = await page.evaluate<number>('document.documentElement.scrollWidth - innerWidth')
    expect(wide).toBeLessThanOrEqual(0)
    for (const [i, part] of ['Lyon keeps you', 'Rent in Lyon', 'Studio near'].entries()) {
      await page.getByText(part).first().scrollIntoViewIfNeeded()
      await page.screenshot({ path: info.outputPath(`${phone ? 'phone' : 'desk'}-${i}.png`) })
    }
    await expectNoA11yViolations(page)
  }
  await page.getByRole('button', { name: 'Bad answer' }).click()
  await page.getByRole('button', { name: 'Too long' }).click()
  await expect(page.getByRole('button', { name: 'Too long', pressed: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('phone-rate.png') })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Bad answer', pressed: true })).toBeVisible()

  await page.getByRole('button', { name: 'Add to my list' }).click()
  await expect(page.getByRole('button', { name: 'In my list, on Today' })).toBeVisible()
  await page.goto('/')
  await expect(page.getByText('Book two visits')).toBeVisible()
})

test('checked services wait in Tools, ready to connect', async ({ page }, info) => {
  await signUp(page, 'services')
  await page.goto('/tools?connect=mcp')
  await expect(page.getByRole('button', { name: 'Sign in: Notion' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Connect: data.gouv.fr' })).toBeVisible()
  await expectNoA11yViolations(page)
  await page.screenshot({ path: info.outputPath('services.png'), fullPage: true })
})
