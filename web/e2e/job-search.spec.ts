import { expect, test } from '@playwright/test'
import path from 'node:path'
import { readFileSync } from 'node:fs'
import { expectNoA11yViolations, FIXTURES, saveProfileFromCv, signUp } from './support.ts'

const JD = readFileSync(path.join(FIXTURES, 'live/jd_python_paris.txt'), 'utf8')

test('Daybook job search: paste an ad → fit → letter (PDF) → tracker', async ({ page }) => {
  await signUp(page, 'jobsearch')
  await saveProfileFromCv(page) // the fit and the letter read the profile
  await page.goto('/jobs')
  const tabs = page.getByRole('navigation', { name: 'Job search' })
  await expect(tabs.getByRole('link', { name: 'Offers' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { level: 1, name: 'Job search' })).toBeVisible()

  // Paste the ad in the side column; once read, the new job is selected.
  await page.getByRole('button', { name: 'Add an offer yourself (text or files)' }).click()
  await expect(page.getByRole('button', { name: 'Paste a job description' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await page.getByLabel('Job description text').fill(JD)
  await page.getByRole('button', { name: 'Add job' }).click()
  await expect(page.getByText(/Job added:/)).toBeVisible({ timeout: 120_000 })

  // Fit, inside the same frame.
  await page.getByRole('article').getByRole('link', { name: 'Check my fit' }).click()
  await expect(tabs.getByRole('link', { name: 'Offers' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('button', { name: 'Analyse my fit' }).click()
  await expect(page.getByRole('img', { name: /^Fit \d+%$/ })).toBeVisible({ timeout: 120_000 })

  // Letter, then its PDF.
  await page.getByRole('link', { name: 'Write a cover letter' }).click()
  await page.getByRole('button', { name: /Write it without my reasons/ }).click()
  await page.getByRole('button', { name: 'Write my letter from my answers' }).click()
  await expect(page.getByLabel('Paragraph 1', { exact: true })).toBeVisible({ timeout: 120_000 })
  await expect(tabs.getByRole('link', { name: 'Letters' })).toHaveAttribute('aria-current', 'page')
  if (process.env.E2E_RENDER) {
    // Needs a `tectonic` binary on the worker's PATH.
    await page.getByRole('button', { name: 'Render PDF' }).click()
    await expect(page.getByRole('button', { name: 'Download PDF' })).toBeVisible({
      timeout: 120_000,
    })
  }

  // Track it, then find it under Applications.
  await page.getByRole('button', { name: 'Add to tracker' }).click()
  await expect(page.getByText('Added to your tracker')).toBeVisible()
  await tabs.getByRole('link', { name: 'Applications' }).click()
  await expect(tabs.getByRole('link', { name: 'Applications' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(page.getByRole('button', { name: /^Open / }).first()).toBeVisible()
  await expectNoA11yViolations(page)
})
