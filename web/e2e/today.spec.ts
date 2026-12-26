import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { expectNoA11yViolations, narrow, signUp } from './support.ts'

// The scripted worker's AI is off while this file exists (see radar-retry.spec.ts).
const AI_OFF = path.resolve(import.meta.dirname, '../../backend/.e2e-run/fail-ai')
test.afterEach(() => fs.rmSync(AI_OFF, { force: true }))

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
  results: [
    line('result', 'EU AI Act summary', 'result', { result_id: ID(5) }),
    ...Array.from({ length: 20 }, (_, i) =>
      line('result', `Older digest ${i + 1}`, 'result', { result_id: ID(5) }),
    ),
  ],
  calendar: [line('calendar_block', 'Deep work', 'calendar', { block_id: ID(6) }, { ends_at: at })],
}
const EVENTS = [
  {
    id: 'e1',
    title: 'Deep work',
    source: 'google',
    status: 'busy',
    color: 'banana',
    starts_at: at,
    ends_at: new Date(Date.now() + 6e4).toISOString(),
  },
]
const application = {
  job_id: null,
  job_title: 'Data Engineer',
  applied_at: null,
  updated_at: new Date(Date.now() - 8.5 * 864e5).toISOString(),
  interview_at: null,
}
const APPLICATIONS = [
  { ...application, id: ID(8), company_name: 'Quiet Inc', status: 'applied' },
  {
    ...application,
    id: ID(9),
    company_name: 'Soon Ltd',
    status: 'interview',
    interview_at: new Date(Date.now() + 1.5 * 864e5).toISOString(),
  },
]

test('today: every line opens its thing, the Assistant answers in its column', async ({ page }) => {
  await signUp(page, 'today')
  await page.goto('/')
  await expect(page.getByText('Nothing waits for you.')).toBeVisible() // the real, empty brief
  await expectNoA11yViolations(page)

  await page.route('**/api/v1/today', (route) => route.fulfill({ json: BRIEF }))
  await page.route('**/api/v1/calendar?*', (route) =>
    route.fulfill({ json: { connected: true, items: EVENTS } }),
  )
  await page.route('**/api/v1/applications', (route) => route.fulfill({ json: APPLICATIONS }))
  await page.goto('/')
  const needs = page.getByRole('region', { name: /Needs you/ })
  await expect(needs.getByRole('link', { name: /Weekly digest/ })).toContainText(
    'expires in 3 days',
  )
  const todo = page.getByRole('region', { name: /Job search: to do/ })
  await expect(todo).toContainText('Interview at Soon Ltd in 2 days')
  await expect(todo.getByRole('link', { name: 'Draft a follow-up' })).toBeVisible()
  const hrefs = {
    'Weekly digest': `/automate?flow=${ID(7)}&run=${ID(2)}&step=n1`,
    'Lease reply': `/work/${ID(1)}?session=${ID(3)}&step=${ID(4)}`,
    'Long-context methods': `/work/${ID(1)}?session=${ID(3)}`,
    'EU AI Act summary': `/automations/runs/${ID(5)}`,
  }
  for (const [name, href] of Object.entries(hrefs))
    await expect(page.getByRole('link', { name: new RegExp(name) })).toHaveAttribute('href', href)
  await expectNoA11yViolations(page)

  // a long block scrolls inside: on a desktop the page itself does not, and its last line is reachable
  const spare = await page.locator('#daybook-main').evaluate((e) => e.scrollHeight - e.clientHeight)
  if (test.info().project.name === 'desktop') expect(spare).toBeLessThanOrEqual(1)
  await page.getByRole('link', { name: /Older digest 20/ }).scrollIntoViewIfNeeded()
  await expect(page.getByRole('link', { name: /Older digest 20/ })).toBeInViewport()

  // a result has the right-click menu
  const result = page.getByRole('link', { name: /EU AI Act summary/ })
  await result.scrollIntoViewIfNeeded() // scrolling closes a menu: on a phone the row is far down
  await result.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
  await expectNoA11yViolations(page)
  await page.keyboard.press('Escape')

  // the agenda changes view in place, by keyboard; its old address lands on the same view
  const agenda = page.getByRole('region', { name: 'Calendar' })
  await expect(agenda.getByText('Deep work')).toBeVisible()
  await agenda.getByRole('button', { name: 'Week' }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/\?view=week$/)
  await expect(agenda.getByRole('heading', { level: 3 })).toHaveCount(7)
  await expect(needs).toBeVisible()
  await expectNoA11yViolations(page)
  await page.goto('/calendar?view=month')
  await expect(page).toHaveURL(/\/\?view=month$/)
  await expect(agenda.getByText(/Deep work/).first()).toBeAttached()
  await expectNoA11yViolations(page)

  await page.getByRole('link', { name: /Weekly digest/ }).click()
  await expect(page).toHaveURL(new RegExp(`/automate\\?flow=${ID(7)}&run=${ID(2)}&step=n1$`))
  await page.goBack()

  if (narrow(page)) {
    // a phone has one place to chat: Today only leads there
    await page.getByRole('link', { name: 'Ask your assistant' }).click()
    await expect(page).toHaveURL(/\/chat$/)
    return
  }
  // the Assistant answers in its column; the chat is in the address, so a reload keeps it
  const chat = page.getByRole('region', { name: 'Ask the Assistant' })
  await chat.getByLabel('Message', { exact: true }).fill('Plan my week')
  await chat.getByRole('button', { name: 'Send', exact: true }).click()
  const answer = chat.getByRole('paragraph').filter({ hasText: 'Votre profil est solide.' })
  await expect(answer).toBeVisible({ timeout: 60_000 })
  await expect(page).toHaveURL(/[?&]chat=[0-9a-f-]{36}/)
  await page.reload()
  await expect(answer).toBeVisible()
  await expectNoA11yViolations(page)
})

test('my list: a line taken with + or dragged in, ticked, kept after a reload', async ({
  page,
}) => {
  await signUp(page, 'mylist')
  await page.route('**/api/v1/today', (route) => route.fulfill({ json: BRIEF }))
  await page.route('**/api/v1/applications', (route) => route.fulfill({ json: APPLICATIONS }))
  await page.goto('/')
  const list = page.getByRole('region', { name: /My list/ })
  await list.getByLabel('New task').fill('Buy stamps')
  await page.keyboard.press('Enter')
  await expect(list.getByRole('checkbox', { name: 'Done: Buy stamps' })).toBeVisible()
  await page
    .getByRole('button', { name: 'Add to my list: Prepare the interview at Soon Ltd' })
    .click()
  const interview = list.getByRole('link', { name: 'Prepare the interview at Soon Ltd' })
  await expect(interview).toHaveAttribute('href', `/tracker/${ID(9)}/prep`)
  let lines = 2
  if (test.info().project.name === 'desktop') {
    await page.getByRole('link', { name: /Lease reply/ }).dragTo(list) // a touch screen has the +
    await expect(list.getByRole('link', { name: 'Review: Lease reply' })).toBeVisible()
    lines = 3
  }
  await list.getByRole('checkbox', { name: 'Done: Buy stamps' }).click()
  await expect(list.getByRole('checkbox', { name: 'Done: Buy stamps' })).toBeChecked()
  await expect(list.getByRole('status')).toHaveText(`1 of ${lines} done`)
  await expectNoA11yViolations(page)
  await page.screenshot({ path: test.info().outputPath('my-list.png'), fullPage: true })
  await page.reload()
  await expect(list.getByRole('checkbox', { name: 'Done: Buy stamps' })).toBeChecked()
  await list.getByRole('button', { name: 'Remove: Buy stamps' }).click()
  await expect(list.getByLabel('New task')).toBeFocused()
  await expect(list.getByRole('checkbox')).toHaveCount(lines - 1)
  if (test.info().project.name === 'phone') return
  // on a desktop the list keeps its height, and no view scrolls the page, even with a long chat
  await page.setViewportSize({ width: 1366, height: 620 })
  const height = async () => (await list.boundingBox())!.height
  const before = await height()
  for (let i = 0; i < 6; i++) {
    await list.getByLabel('New task').fill(`Task ${i}`)
    await page.keyboard.press('Enter')
    await expect(list.getByRole('checkbox', { name: `Done: Task ${i}` })).toBeAttached()
  }
  expect(await height()).toBe(before)
  const chat = page.getByRole('region', { name: 'Ask the Assistant' })
  await chat.getByRole('textbox').fill('A long question about my day. '.repeat(40))
  await page.keyboard.press('Enter')
  await expect(chat.getByRole('button', { name: 'New chat' })).toBeEnabled({ timeout: 20_000 })
  // choosing where agents search opens under the text, which stays in the window
  await chat.getByRole('button', { name: /^Search in/ }).click()
  await expect(chat.getByRole('searchbox')).toBeAttached()
  await expect(chat.getByRole('textbox', { name: 'Message' })).toBeInViewport({ ratio: 1 })
  for (const view of ['Day', 'Week', 'Month']) {
    await page.getByRole('button', { name: view, exact: true }).click()
    await expect
      .poll(() => page.locator('#daybook-main').evaluate((e) => e.scrollHeight - e.clientHeight))
      .toBeLessThanOrEqual(1)
  }
})

test('a refused action is said over the page: no block moves, a click says how to fix it', async ({
  page,
}) => {
  await signUp(page, 'notice')
  await page.goto('/')
  const blocks = page.locator('#daybook-main section')
  const boxes = () =>
    blocks.evaluateAll((all) =>
      all.map((e) => {
        const { x, y, width, height } = e.getBoundingClientRect()
        return [e.id, x, y, width, height].join(' ')
      }),
    )
  await expect(page.getByText('Nothing waits for you.')).toBeVisible()
  const input = page.getByRole('region', { name: /My list/ }).getByLabel('New task')
  await input.fill('Buy stamps')
  await page.waitForLoadState('networkidle')
  const before = await boxes()
  await page.route('**/api/v1/todos', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 429, json: { code: 'rate_limited', detail: 'Too many requests.' } })
      : route.fallback(),
  )
  await input.press('Enter')
  const notice = page.getByRole('alert').filter({ hasText: 'Too many requests.' })
  await expect(notice).toBeVisible()
  expect(await boxes()).toEqual(before)
  await expectNoA11yViolations(page)
  await page.screenshot({ path: test.info().outputPath('notice.png') })
  await notice.getByText('How to fix').click()
  await expect(notice.getByText(/Wait a minute/)).toBeVisible()
  expect(await boxes()).toEqual(before)
  await expectNoA11yViolations(page)
  await page.screenshot({ path: test.info().outputPath('notice-open.png') })
  await notice.getByRole('button', { name: 'Close this message' }).click()
  await expect(notice).toHaveCount(0)
})

test('a failed session is said on the work, and the next question is answered', async ({
  page,
}) => {
  await signUp(page, 'failask')
  await page.goto('/work')
  await page.getByRole('main').getByRole('textbox').fill('My week')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page).toHaveURL(/\/work\/[0-9a-f-]{36}$/)
  fs.mkdirSync(path.dirname(AI_OFF), { recursive: true })
  fs.writeFileSync(AI_OFF, '')
  await page.getByLabel('Message').fill('Plan my week')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const note = page.getByText(/The session stopped/)
  await expect(note).toBeVisible()
  await expect(note.getByRole('button', { name: 'How I got this' })).toBeVisible()
  await expectNoA11yViolations(page)

  fs.rmSync(AI_OFF, { force: true })
  await page.getByLabel('Message').fill('Try again')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(page.getByText(/Scripted answer/)).toBeVisible()
})

test('follow a topic: a block that fills itself, kept after a reload', async ({ page }) => {
  await signUp(page, 'follow')
  await page.goto('/')
  await page.getByRole('button', { name: 'Customize' }).click()
  const left = page.getByRole('region', { name: 'Left column' })
  await expect(left.getByRole('textbox')).toHaveCount(2)
  await expectNoA11yViolations(page)
  // by hand: a card dragged to the other column
  if (test.info().project.name === 'desktop') {
    const right = page.getByRole('region', { name: 'Right column' })
    await right.getByRole('listitem').last().dragTo(left.getByRole('listitem').first())
    await expect(left.getByRole('textbox')).toHaveCount(3)
  }
  await left.getByRole('button', { name: 'Add a block' }).click()
  const panel = page.getByRole('dialog', { name: 'Add a block' })
  await panel.getByRole('textbox', { name: 'Topic' }).fill('small language models')
  await expectNoA11yViolations(page)
  await panel.getByRole('button', { name: 'Follow this topic' }).click()

  const block = page.getByRole('region', { name: 'small language models' })
  await expect(block.getByText('Scripted.')).toBeVisible({ timeout: 60_000 }) // the worker's answer
  await expect(block.getByRole('link', { name: 'Example research' })).toBeVisible()
  await expect(block.getByRole('link', { name: /^next: Monday/ })).toBeVisible()
  await page.reload()
  await expect(block.getByText('Scripted.')).toBeVisible()
  await expectNoA11yViolations(page)
  await block.getByRole('link', { name: /^next: / }).click()
  await expect(page).toHaveURL(/\/automate\?flow=/)
  await expect(page.getByText('Search the web').first()).toBeVisible()
})
