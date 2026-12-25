import { expect, test } from '@playwright/test'
import { signUp } from './support.ts'

const SUM = Array.from({ length: 30 }, (_, i) => `x_{${i}}^2`).join(' + ')
const FRACTION = String.raw`\frac{${SUM}}{n}`
const WIDE = `Short: $$a^2 + b^2$$

$$a^2 + b^2 = c^2$$

$$${FRACTION}$$

- In a line $${FRACTION}$ of a list

\`\`\`
${'+-----------+ ---> '.repeat(12)}
\`\`\`

| ${'a long column | '.repeat(14)}
|${'---|'.repeat(14)}
| ${'value | '.repeat(14)}
`

test('what is wider than the chat scrolls in its own box, never the chat', async ({ page }) => {
  await signUp(page, 'wide')
  await page.route('**/api/v1/coach/conversations/*/messages*', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const response = await route.fetch()
    const json = await response.json()
    for (const m of json.items ?? json) if (m.role === 'assistant') m.content = WIDE
    await route.fulfill({ response, json })
  })
  await page.goto('/chat')
  await page.getByRole('textbox', { name: 'Message' }).fill('Show me')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.locator('.katex-display')).toHaveCount(2)
  const scrolls = (selector: string) =>
    page.locator(selector).evaluateAll((all) => all.map((e) => e.scrollWidth > e.clientWidth + 1))
  expect(await scrolls('.katex-display')).toEqual([false, true])
  expect(await scrolls('p:has(> .katex)')).toEqual([false, true])
  expect(await scrolls('pre')).toEqual([true])
  // nothing around these boxes moves sideways
  expect(
    await page
      .locator('.katex-display')
      .last()
      .evaluate((e) => {
        const moving = []
        for (let at = e.parentElement; at; at = at.parentElement)
          if (at.scrollWidth > at.clientWidth + 1) moving.push(at.className)
        return moving
      }),
  ).toEqual([])
  // and the keys reach them (axe asks for a tabindex; browsers make such a box focusable themselves)
  // (on a phone the table is cards, so it is not a stop on the way)
  const formula = page.locator('.katex-display').last()
  const reached = () => formula.evaluate((e) => e.matches(':focus'))
  await page.getByRole('button', { name: 'Copy' }).focus()
  for (let k = 0; k < 4 && !(await reached()); k++) await page.keyboard.press('Shift+Tab')
  expect(await reached()).toBe(true)
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => formula.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0)
})
