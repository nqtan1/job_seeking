import { expect, test, type Page } from '@playwright/test'
import { expectNoA11yViolations, narrow, places } from './support.ts'

// the one "+ Add" menu of the flow editor (a disclosure, so not a button)
const addMenu = (page: Page) => page.locator('summary', { hasText: /^\s*Add\s*$/ })

test('helpers: template → edit → try → two-step flow → run → inspect → replay', async ({
  page,
}) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))

  await page.goto('/helpers')
  await page.getByRole('button', { name: 'No account? Sign up' }).click()
  await page.getByLabel('Email').fill(`helpers${Date.now()}@example.com`)
  await page.getByLabel('Password', { exact: true }).fill('password123')
  await page.getByLabel('Confirm password').fill('password123')
  await page.getByRole('button', { name: 'Sign up', exact: true }).click()
  await expect(places(page)).toBeVisible()
  await places(page).getByRole('link', { name: 'Studio' }).click()
  // sign-up lands on /helpers, which has the Section menu too: wait for Overview (ADR 0048) to
  // replace it, else the Agents click races it and "Use" hits a page that is about to unmount
  await expect(page.getByRole('heading', { name: 'Studio', level: 1 })).toBeVisible()
  await page
    .getByRole('navigation', { name: 'Section' })
    .getByRole('link', { name: 'Agents', exact: true })
    .click()

  // A helper from a template opens in the editor with its own id and character.
  // (the exact name: Overview also says "No agent yet" and has its own "Use: Job hunter" chip)
  await expect(page.getByText('No agent yet')).toBeVisible()
  await page.getByRole('button', { name: 'Use: Follow-up writer' }).click()
  await expect(page.getByLabel('Instructions')).toContainText('follow-up')
  await page.locator('summary', { hasText: 'Advanced' }).click() // the rarely used settings
  await expect(page.getByText(/^ID: /)).toBeVisible()

  // Edit, try it on unsaved text, then save a version.
  await page.getByLabel('Name', { exact: true }).fill('Mira')
  await page.getByLabel('Instructions').fill('Write a very short polite follow-up.')
  await page.locator('#try-notes').fill('Applied to Acme last Monday')
  await page.getByRole('button', { name: 'Run', exact: true }).click()
  await expect(page.getByText('A canned helper answer.')).toBeVisible()
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByText('Saved.')).toBeVisible()

  // A flow: Start → Mira → Result, built in the Steps view.
  await page.goto('/automations')
  await expect(page.getByText('How Studio works')).toBeVisible() // the three-step guide
  await page.getByRole('button', { name: 'New flow' }).first().click()
  await page.getByLabel('Name').fill('Follow-up flow')
  await page.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(page.getByText(/^Start here:/)).toBeVisible() // a blank flow: the next step, no errors
  await page.getByRole('button', { name: 'Steps', exact: true }).click()
  await addMenu(page).click()
  await page.getByRole('button', { name: 'Mira' }).click()
  await expect(page.getByRole('button', { name: 'Mira Agent' })).toBeVisible()
  // added steps link themselves in: Start → Mira → Result, nothing to wire by hand
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  await page.locator('summary', { hasText: 'Details' }).first().click() // the data between steps is a detail
  await expect(page.getByRole('region', { name: 'Data between steps' })).toContainText('notes')

  // What moves from Start to Mira is visible, with the previews rendered by the server.
  await page.getByRole('button', { name: '→ Mira', exact: true }).click()
  await expect(page.getByText('The next step cannot see:')).toBeVisible()
  await expect(page.getByText('What this step gives back')).toBeVisible() // with an example each

  await expect(page.getByRole('button', { name: 'Run flow' })).toBeDisabled() // unsaved
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.getByLabel('Your text').fill('Applied to Acme last Monday')
  await expect(page.getByText(/Uses up to 1 of your/)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Watch it run' }).click()

  // The run happens in place: the editor stays, the canvas lights up, the result appears beside it.
  await expect(page).toHaveURL(/\/automations\//)
  const live = page.getByRole('region', { name: 'Live view' })
  await expect(live.getByText('Done', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await expect(live.getByRole('region', { name: 'Result' })).toContainText(
    'A canned helper answer.',
  )
  await expect(live.getByText(/^Took /)).toBeVisible()

  // Run again follows the new run in place; the full page keeps the replay and the data between steps.
  await live.getByRole('button', { name: 'Run again' }).click()
  await expect(live.getByText('Done', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await live.getByRole('link', { name: 'Open full page' }).click()
  await expect(page).toHaveURL(/\/automations\/runs\//)
  await expect(page.getByText('Done', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('region', { name: 'Result' })).toContainText(
    'A canned helper answer.',
  )
  // a step opens on Input → What it did → Output (the live view's step details)
  // the running step opens by itself (on a phone a second click would fold it): open it only if closed
  const did = page.getByRole('heading', { name: 'What it did' })
  if (!(await did.isVisible()))
    await page
      .getByRole('list', { name: 'Steps' })
      .first()
      .getByRole('button', { name: /Mira/ })
      .click()
  await expect(did).toBeVisible()
  // Details opens by itself when the page was opened while the run was going: open it only if closed
  const details = page.locator('details', { has: page.locator('summary', { hasText: 'Details' }) })
  if ((await details.first().getAttribute('open')) === null)
    await page.locator('summary', { hasText: 'Details' }).first().click()
  await page.getByRole('button', { name: 'Steps', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Data between steps' })).toContainText('characters')
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.getByRole('slider', { name: 'Replay' })).toBeVisible()

  // The Runs page lists both runs; filters work and "Run again" opens a new run.
  await page.goto('/activity')
  await expect(page.getByRole('list', { name: 'Your runs' }).getByRole('listitem')).toHaveCount(2)
  await page.getByRole('button', { name: 'Failed' }).click()
  await expect(page.getByText('No run matches this filter')).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByRole('list', { name: 'Your runs' }).getByRole('listitem')).toHaveCount(2)

  // A schedule: pick "every day", it is saved and can be paused.
  await page.goto('/automations')
  await page
    .getByRole('link', { name: /Follow-up flow/ })
    .first()
    .click()
  const sched = page.locator('section', { has: page.getByText('Schedule', { exact: true }) })
  await sched.getByRole('button', { name: 'Add a schedule' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Every day', { exact: true }).click()
  await dialog.getByLabel('Your text').fill('Daily check')
  await dialog.getByRole('button', { name: 'Add this schedule' }).click()
  await expect(sched.getByText(/Every day at/)).toBeVisible()
  await sched.getByRole('button', { name: /^Pause/ }).click()
  await expect(sched.getByRole('button', { name: /^Resume/ })).toBeVisible()

  // The job hunter installs in one click and is ready to run: a search sentence in, offers out.
  await page.goto('/automations')
  await page.getByRole('button', { name: 'Use: Job hunter' }).click()
  await expect(page).toHaveURL(/\/automations\//, { timeout: 30_000 })
  if (narrow(page)) await page.getByRole('button', { name: 'Canvas', exact: true }).click() // a phone opens on Steps
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  await expect(page.locator('.react-flow__node', { hasText: 'Find new job offers' })).toBeVisible()

  // A ready-made automation creates its helpers and the flow in one click.
  await page.goto('/automations')
  await page.getByRole('button', { name: 'Use: Follow up after applying' }).click()
  await expect(page).toHaveURL(/\/automations\//, { timeout: 30_000 })
  if (narrow(page)) await page.getByRole('button', { name: 'Canvas', exact: true }).click()
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()

  // Action blocks: add "Search jobs"; it links itself in before Result, so the flow stays runnable.
  await addMenu(page).click()
  await page.getByRole('button', { name: /Search jobs/ }).click()
  await expect(page.locator('.react-flow__node', { hasText: 'Search jobs' })).toBeVisible()
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  // Selecting it shows what it gives back, with an example, so links can be wired by looking.
  await page.locator('.react-flow__node', { hasText: 'Search jobs' }).click()
  await expect(page.getByText('What this step gives back')).toBeVisible()
  await expect(page.getByText('{{count}}')).toBeVisible()
  await page.screenshot({
    path: process.env.SHOTS ? `${process.env.SHOTS}/outputs.png` : undefined,
  })

  // "Start an automation for each" needs its target: the checks say so until one is chosen.
  await addMenu(page).click()
  await page.getByRole('button', { name: /Start a flow for each/ }).click()
  await expect(page.getByText('Choose the flow to start.')).toBeVisible({ timeout: 15_000 })

  // Studio › Accounts: add someone to email; they stay "waiting for their OK" until they confirm.
  await page.goto('/automations')
  await page
    .getByRole('navigation', { name: 'Section' })
    .getByRole('link', { name: 'Accounts', exact: true })
    .click()
  await expect(page.getByText(/No one yet/)).toBeVisible()
  // a new address each run: a real address may only be mailed 3 times a day
  await page.getByLabel('Add a contact').fill(`friend-${Date.now()}@example.com`)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText('Waiting for their OK')).toBeVisible({ timeout: 15_000 })
  await page.screenshot({
    path: process.env.SHOTS ? `${process.env.SHOTS}/contacts.png` : undefined,
  })

  expect(problems).toEqual([])
  await expectNoA11yViolations(page)
})
