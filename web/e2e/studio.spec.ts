import { expect, test } from '@playwright/test'
import { expectNoA11yViolations, signUp } from './support.ts'

test('Studio overview: a ready-made flow shows as a card with its steps, tools and accounts', async ({
  page,
}) => {
  await signUp(page, 'studio')
  await page.goto('/studio')
  await expect(page.getByText('No flow yet')).toBeVisible() // the empty state leads to the build box
  await expect(page.getByRole('button', { name: 'Build it' })).toBeDisabled()

  // a ready-made chip builds the flow (and its agents) and opens it in the editor
  await page.getByRole('button', { name: 'Use: Follow up after applying' }).click()
  await expect(page).toHaveURL(/\/automations\/[0-9a-f-]{36}/, { timeout: 30_000 })

  await page.goto('/studio')
  const card = page.getByRole('listitem').filter({
    has: page.getByRole('heading', { name: 'Follow up after applying' }),
  })
  await expect(card.getByText('Not run yet')).toBeVisible()
  await expect(card.getByText('Not scheduled')).toBeVisible()
  await expect(card.getByRole('list').getByRole('listitem').first()).toBeVisible() // the step chain
  await expect(card.getByRole('button', { name: 'Run Follow up after applying now' })).toBeEnabled()
  // its agents appear in the agents grid; the side panel says where flows can send
  await expect(
    page.getByRole('region', { name: 'Agents' }).getByRole('listitem').first(),
  ).toBeVisible()
  await expect(page.getByText('Telegram · not connected')).toBeVisible()
  await expect(page.getByText('Email · 0 contacts')).toBeVisible()

  // Run now opens the flow's own run dialog
  await card.getByRole('button', { name: 'Run Follow up after applying now' }).click()
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Watch it run' })).toBeVisible()
  await expectNoA11yViolations(page)
})
