import { expect, test, type Page } from '@playwright/test'
import { expectNoA11yViolations, go, narrow, signUp } from './support.ts'

// the one "+ Add" menu of the flow editor (a disclosure, so not a button)
const addMenu = (page: Page) => page.locator('summary', { hasText: /^\s*Add\s*$/ })

test('the full flow editor: agent step → run in place → run page → replay → schedule → blocks; accounts', async ({
  page,
}) => {
  const problems: string[] = []
  page.on('pageerror', (e) => problems.push(e.message))

  await signUp(page, 'helpers')
  // an agent for the flow, made on the Agents screen (a blank one: its answer is canned here)
  await go(page, 'Agents')
  await page.getByRole('button', { name: 'New agent' }).click()
  await expect(page).toHaveURL(/agent=/)

  // a flow made on Automate, then opened in the full editor (the canvas) by its address
  await go(page, 'Automate')
  await page.getByLabel('Name of the new flow').fill('Follow-up flow')
  await page.getByRole('button', { name: 'New flow' }).click()
  await expect(page).toHaveURL(/flow=/)
  const flowUrl = `/automations/${new URL(page.url()).searchParams.get('flow')}`
  await page.goto(flowUrl)
  await page.getByRole('button', { name: 'Steps', exact: true }).click()
  await addMenu(page).click()
  await page.getByRole('button', { name: 'My agent' }).click()
  await expect(page.getByRole('button', { name: 'My agent Agent' })).toBeVisible()
  // added steps link themselves in: Start → My agent → Result, nothing to wire by hand
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
  await page.locator('summary', { hasText: 'Details' }).first().click() // the data between steps is a detail
  await expect(page.getByRole('region', { name: 'Data between steps' })).toContainText('notes')

  // What moves from Start to the agent is visible, with the previews rendered by the server.
  await page.getByRole('button', { name: '→ My agent', exact: true }).click()
  await expect(page.getByText('The next step cannot see:')).toBeVisible()
  await expect(page.getByText('What this step gives back')).toBeVisible() // with an example each

  await expect(page.getByRole('button', { name: 'Run flow' })).toBeDisabled() // unsaved
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByText('Saved.')).toBeVisible()
  // a flow with an agent opens whole beside the list in Automate, no page in between
  await page.goto('/automate')
  await page
    .getByRole('navigation', { name: 'Flows' })
    .getByRole('button', { name: 'Follow-up flow' })
    .click()
  await expect(page.getByRole('button', { name: 'Run flow' })).toBeEnabled()
  await expectNoA11yViolations(page)
  await page.goto(flowUrl)

  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.getByRole('dialog').getByLabel('Topic').fill('Applied to Acme last Monday')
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
  // Today links to a run of this flow in Automate: it shows first, beside the list
  const runUrl = page.url()
  await page.goto(
    `${flowUrl.replace('/automations/', '/automate?flow=')}&run=${runUrl.split('/').pop()}`,
  )
  await expect(live.getByText('Done', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Flows' })).toBeVisible()
  await page.goto(runUrl)
  await expect(page.getByText('Done', { exact: true }).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('region', { name: 'Result' })).toContainText(
    'A canned helper answer.',
  )
  await page.getByRole('button', { name: 'How it was made' }).click() // one view at a time
  await expect(page.getByRole('region', { name: 'Steps' })).toBeVisible()
  // a step opens on Input → What it did → Output (the live view's step details)
  // the running step opens by itself (on a phone a second click would fold it): open it only if closed
  const did = page.getByRole('heading', { name: 'What it did' })
  if (!(await did.isVisible()))
    await page
      .getByRole('list', { name: 'Steps' })
      .first()
      .getByRole('button', { name: /My agent/ })
      .click()
  await expect(did).toBeVisible()
  // (the last one: Details sits inside the "How it was made" fold)
  // Details opens by itself when the page was opened while the run was going: open it only if closed
  const details = page.locator('details', { has: page.locator('summary', { hasText: 'Details' }) })
  if ((await details.last().getAttribute('open')) === null)
    await page.locator('summary', { hasText: 'Details' }).first().click()
  await page.getByRole('button', { name: 'Steps', exact: true }).click()
  await expect(page.getByRole('region', { name: 'Data between steps' })).toContainText('characters')
  await page.getByRole('button', { name: 'Replay' }).click()
  await expect(page.getByRole('slider', { name: 'Replay' })).toBeVisible()

  // A schedule: pick "every day", it is saved and can be paused.
  await page.goto(flowUrl)
  const sched = page.locator('section', { has: page.getByText('Schedule', { exact: true }) })
  await sched.getByRole('button', { name: 'Add a schedule' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Every day', { exact: true }).click()
  await dialog.getByLabel('Topic').fill('Daily check')
  await dialog.getByRole('button', { name: 'Add this schedule' }).click()
  await expect(sched.getByText(/Every day at/)).toBeVisible()
  await sched.getByRole('button', { name: /^Pause/ }).click()
  await expect(sched.getByRole('button', { name: /^Resume/ })).toBeVisible()

  // Action blocks: add "Search jobs"; it links itself in before Result, so the flow stays runnable.
  await page.goto(flowUrl)
  if (narrow(page)) await page.getByRole('button', { name: 'Canvas', exact: true }).click() // a phone opens on Steps
  await expect(page.getByText('Ready', { exact: true })).toBeVisible()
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

  // Accounts (linked from Tools › Telegram): add someone to email; they stay "waiting for their
  // OK" until they confirm.
  await page.goto('/accounts')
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

test('the canvas: a line drawn from the bottom of a step to the top of another stays there after a save', async ({
  page,
}) => {
  test.skip(narrow(page), 'a mouse drag on the canvas')
  await signUp(page, 'sides')
  await go(page, 'Automate')
  await page.getByLabel('Name of the new flow').fill('Sides')
  await page.getByRole('button', { name: 'New flow' }).click()
  await expect(page).toHaveURL(/flow=/)
  await page.goto(`/automations/${new URL(page.url()).searchParams.get('flow')}`)
  await addMenu(page).click()
  await page.getByRole('button', { name: /Search jobs/ }).click()
  const step = page.locator('.react-flow__node', { hasText: 'Search jobs' })
  const result = page.locator('.react-flow__node').filter({ hasText: /^Result/ })
  await expect(page.locator('.react-flow__edge')).toHaveCount(2)
  await page.waitForTimeout(400) // the view glides to fit the new step

  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(...from)
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 12 })
    await page.mouse.up()
  }
  const middle = async (el: typeof step): Promise<[number, number]> => {
    const b = (await el.boundingBox())!
    return [b.x + b.width / 2, b.y + b.height / 2]
  }
  const [x, y] = await middle(result)
  await drag([x, y], [x - 180, y + 170]) // Result under the step
  await drag(
    await middle(step.locator('.react-flow__handle-bottom')),
    await middle(result.locator('.react-flow__handle-top')),
  )
  await expect(page.locator('.react-flow__edge')).toHaveCount(2) // the line moved, no second one
  const line = page.locator('.react-flow__edge path.flow-edge').last()
  // where the line starts and ends, to 10 px (reading the size of a zoomed step is not exact)
  const path = async () => {
    const n = ((await line.getAttribute('d')) ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number)
    return [n[0], n[1], n.at(-2)!, n.at(-1)!]
  }
  const drawn = await path()
  const saved = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/versions'))
  await page.getByRole('button', { name: /^Save/ }).click()
  const edges = (await saved).postDataJSON().graph.edges
  expect(edges[1]).toMatchObject({ from: { side: 'bottom' }, to_side: 'top' })
  await expect(page.getByText('Saved.')).toBeVisible()
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/sides.png` })
  await page.reload()
  await expect(line).toBeVisible()
  for (const [i, n] of (await path()).entries()) expect(Math.abs(n - drawn[i])).toBeLessThan(10)
})
