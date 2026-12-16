import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const at = new Date().toISOString()
const line = (kind: string, title: string, route: string, ids: object, more = {}) => ({
  kind,
  title,
  detail: '',
  at,
  link: { route, ids },
  ...more,
})
/** One line of each kind (synthetic): the board's links are what this spec proves. */
const BRIEF = {
  needs_you: [
    line(
      'flow_review',
      'Weekly digest',
      'flow_run',
      { flow_id: ID(7), run_id: ID(2), node_id: 'n1' },
      {
        expires_at: new Date(Date.now() + 3 * 864e5 - 6e5).toISOString(),
      },
    ),
    line('session_review', 'Lease reply', 'work', {
      work_id: ID(1),
      session_id: ID(3),
      step_id: ID(4),
    }),
  ],
  running: [
    line('work_running', 'Long-context methods', 'work', { work_id: ID(1), session_id: ID(3) }),
  ],
  results: [line('result', 'EU AI Act summary', 'result', { result_id: ID(5) })],
  calendar: [line('calendar_block', 'Deep work', 'calendar', { block_id: ID(6) }, { ends_at: at })],
}

test('today: every line opens its thing, the ask box starts a work', async ({ page }) => {
  await signUp(page, 'today')
  // the e2e stack runs with daybook_ui off: ask for the Daybook screens in /me only
  await page.route('**/api/v1/me', async (route) => {
    const res = await route.fetch()
    await route.fulfill({ response: res, json: { ...(await res.json()), daybook_ui: true } })
  })
  await page.goto('/')
  await expect(page.getByText('Nothing waits for you.')).toBeVisible() // the real, empty brief
  await expectNoA11yViolations(page)

  await page.route('**/api/v1/today', (route) => route.fulfill({ json: BRIEF }))
  await page.goto('/')
  const needs = page.getByRole('region', { name: /Needs you/ })
  await expect(needs.getByRole('link', { name: /Weekly digest/ })).toContainText(
    'expires in 3 days',
  )
  const hrefs = {
    'Weekly digest': `/automate?flow=${ID(7)}&run=${ID(2)}&step=n1`,
    'Lease reply': `/work/${ID(1)}?session=${ID(3)}&step=${ID(4)}`,
    'Long-context methods': `/work/${ID(1)}?session=${ID(3)}`,
    'EU AI Act summary': `/automations/runs/${ID(5)}`,
    'Deep work': `/?block=${ID(6)}`,
  }
  for (const [name, href] of Object.entries(hrefs))
    await expect(page.getByRole('link', { name: new RegExp(name) })).toHaveAttribute('href', href)
  await expectNoA11yViolations(page)

  // a calendar line marks its block on the board, by keyboard
  await page.getByRole('link', { name: /Deep work/ }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`block=${ID(6)}`))
  await expect(page.getByRole('link', { name: /Deep work/ })).toHaveAttribute(
    'aria-current',
    'true',
  )

  await page.getByRole('link', { name: /Weekly digest/ }).click()
  await expect(page).toHaveURL(new RegExp(`/automate\\?flow=${ID(7)}&run=${ID(2)}&step=n1$`))
  await page.goBack()

  await page.getByRole('textbox', { name: 'Ask the Assistant' }).fill('Plan my week')
  await page.getByRole('button', { name: 'Start' }).click()
  await expect(page).toHaveURL(/\/work\/[0-9a-f-]{36}$/)
})
