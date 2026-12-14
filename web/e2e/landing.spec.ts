import { expect, test } from '@playwright/test'
import { expectNoA11yViolations } from './support.ts'

test('a visitor at / sees the public page, tries it, and reaches sign-in', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('You review and decide')
  await expect(page.getByRole('complementary', { name: 'Example run' })).toBeVisible()
  // the free try comes right after the hero
  const sections = page.locator('main > section')
  await expect(sections.nth(0)).toHaveAttribute('aria-labelledby', 'landing-title')
  await expect(sections.nth(1)).toHaveAttribute('id', 'try')
  await page.getByRole('link', { name: 'Try it free' }).click()
  await expect(page).toHaveURL(/#try$/)
  await expect(page.getByText(/^Free try: 1 run, no account needed\./)).toBeInViewport()
  await expectNoA11yViolations(page)

  await page.getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/signin$/)
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()

  await page.goto('/')
  await page.getByRole('link', { name: 'Sign up free' }).first().click()
  await expect(page).toHaveURL(/\/signin\?mode=signup$/)
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()

  await page.goto('/tracker') // deep links still ask to sign in
  await expect(page).toHaveURL(/\/signin$/)
})

test('the legal pages are public and linked from each other', async ({ page }) => {
  await page.goto('/')
  await page
    .getByRole('navigation', { name: 'Legal' })
    .getByRole('link', { name: 'Terms of use' })
    .click()
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of use' })).toBeVisible()
  await expectNoA11yViolations(page)
  await page
    .getByRole('navigation', { name: 'Legal' })
    .getByRole('link', { name: 'Legal notice' })
    .click()
  await expect(page.getByText(/Google Ireland Limited/)).toBeVisible()
  await expectNoA11yViolations(page)
})
