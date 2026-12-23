import { expect, test, type Page } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

/** Painted dots in a strip of open air (a string: this tsconfig has no DOM types). */
const inTheAir = (page: Page) =>
  page.evaluate<number>(`(() => {
    const c = document.querySelector('[data-testid=season-sky]')
    const h = Math.round(c.height * 0.7)
    return c.getContext('2d').getImageData(0, h, c.width, Math.round(c.height * 0.12)).data
      .filter((v, i) => i % 4 === 3 && v > 0).length
  })()`)

test('the season on the masthead: weather to play with, a preview, still, off, and back on', async ({
  page,
}) => {
  await signUp(page, 'seasons')
  const mark = page.getByRole('button', { name: /^Seasons:/ })
  await mark.click()
  const panel = page.getByRole('dialog', { name: 'Seasons' })
  await panel.getByRole('button', { name: 'Both', exact: true }).click()
  await panel.getByRole('button', { name: 'Preview: Tết, Lunar New Year' }).first().click()
  await expect(panel).toBeHidden()
  const sky = page.getByTestId('season-sky')
  await expect(sky).toBeVisible()
  // it never takes a click: what is under it works
  await page.mouse.move(100, 400)
  await page.mouse.move(300, 420, { steps: 10 })
  await page.mouse.click(300, 420)
  await page.getByRole('button', { name: 'Week', exact: true }).click()
  await expect(page).toHaveURL(/view=week/)
  // typing clears the air
  await expect.poll(() => inTheAir(page)).toBeGreaterThan(0)
  await page.getByRole('textbox', { name: 'Ask the assistant' }).fill('')
  await page.keyboard.type('hello')
  await expect.poll(() => inTheAir(page)).toBe(0)

  await mark.click()
  await expectNoA11yViolations(page)
  await panel.getByRole('button', { name: 'Still', exact: true }).click()
  await expect(sky).toHaveCount(0)
  await panel.getByRole('button', { name: 'None, no decoration' }).click()
  await expect(mark).toHaveCount(0)

  await page.goto('/settings?sec=look')
  await page.getByRole('button', { name: 'Automatic' }).click()
  await expect(mark).toBeVisible()
  await expectNoA11yViolations(page)
})
