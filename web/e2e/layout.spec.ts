import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { FIXTURES, go, researchFlow, saveProfileFromCv, signUp } from './support.ts'

type Found = Record<string, string[]>
type Sizes = readonly (readonly [number, number])[]
const SHOTS = process.env.E2E_SHOTS

/** Window sizes people really get by dragging a window or zooming, not only a laptop and a phone. */
const SIZES = [
  [1440, 900], [1280, 620], [1180, 760], [1024, 768], [1024, 560], [900, 700], [768, 900], [640, 700], [480, 700], [360, 640],
  [829, 620], [690, 760], [344, 780], // a foldable: open on its side, open, closed
] as const // prettier-ignore

/** Runs in the browser. Three faults: two pieces of content drawn over each other, content wider than
 *  the page, and content cut off where nothing scrolls to it. What floats on purpose is left out. */
const FAULTS = `(() => {
  const main = document.getElementById('daybook-main') ?? document.body
  const out = []
  const name = (e) => (e.tagName.toLowerCase() + ' "' + (e.getAttribute('aria-label') || e.textContent || e.placeholder || '').trim().replace(/\\s+/g, ' ').slice(0, 40) + '"')
  for (const e of [document.documentElement, main]) if (e.scrollWidth > e.clientWidth + 1) out.push('sideways scroll: ' + e.tagName + ' ' + e.scrollWidth + '>' + e.clientWidth)
  for (const ul of document.querySelectorAll('header nav ul')) if (ul.checkVisibility() && ul.scrollWidth > ul.clientWidth + 1) out.push('the top menu hides places')
  for (const hr of main.querySelectorAll('hr')) {
    const next = hr.nextElementSibling
    if (next && hr.checkVisibility() && next.checkVisibility()) { const gap = next.getBoundingClientRect().top - hr.getBoundingClientRect().bottom; if (gap >= 0 && gap < 4 && next.tagName !== 'HR') out.push('touches the line above: ' + name(next)) }
  }
  const floats = (e) => { for (let p = e; p && p !== main; p = p.parentElement) { const c = getComputedStyle(p); if (['absolute', 'fixed', 'sticky'].includes(c.position)) return true; if (p.matches('.react-flow, svg, [aria-hidden=true], .sr-only')) return true } return false }
  const items = []
  for (const e of main.querySelectorAll('h1,h2,h3,h4,p,a,button,input,select,textarea,label,li,dt,dd,td,th,summary,span,time')) {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || e.matches('input,select,textarea')
    if (!own || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || floats(e)) continue
    let r
    if (e.matches('input,select,textarea,button')) r = e.getBoundingClientRect()
    else { const g = document.createRange(); g.selectNodeContents(e); r = g.getBoundingClientRect() }
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom]
    if (rr - l < 3 || b - t < 3) continue
    // its own ellipsis hides the rest: measure what is seen, and say so when too little is left to read
    if (getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) {
      const own = e.getBoundingClientRect(); l = Math.max(l, own.left); rr = Math.min(rr, own.right)
      if (rr - l < 72) out.push('unreadable, ' + Math.round(rr - l) + ' px left: ' + name(e))
    }
    let cut = null
    for (let p = e.parentElement; p; p = p.parentElement) {
      const c = getComputedStyle(p), q = p.getBoundingClientRect()
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        const hides = (o) => o === 'hidden' || o === 'clip'
        if (!cut && hides(c.overflowY) && b > q.bottom + 6 && p.scrollHeight > p.clientHeight + 6) cut = p
        if (!cut && hides(c.overflowX) && rr > q.right + 6 && c.textOverflow !== 'ellipsis' && !(getComputedStyle(e).textOverflow === 'ellipsis')) cut = p
        l = Math.max(l, q.left); rr = Math.min(rr, q.right); t = Math.max(t, q.top); b = Math.min(b, q.bottom)
        if (cut) { if (!e.closest('[class*=line-clamp], [class*=truncate]')) out.push('cut off: ' + name(e) + ' in ' + cut.tagName + '.' + String(cut.className).slice(0, 60)); break }
        if (c.overflowY === 'auto' || c.overflowY === 'scroll') { if (rr <= l || b <= t) break }
      }
    }
    if (rr - l < 3 || b - t < 3) continue
    // a sentence broken into one or two words a line
    if (e.textContent.trim().length > 40 && rr - l < 110 && b - t > 130) out.push('squeezed into a thin column: ' + name(e))
    items.push({ e, l, t, r: rr, b })
  }
  items.sort((a, b) => a.t - b.t)
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length && items[j].t < items[i].b - 4; j++) {
    const a = items[i], b = items[j]
    if (a.e.contains(b.e) || b.e.contains(a.e)) continue
    if (a.e.tagName === 'LABEL' && b.e.closest('label') || b.e.tagName === 'LABEL' && a.e.closest('label')) continue
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l), h = Math.min(a.b, b.b) - Math.max(a.t, b.t)
    if (w > 4 && h > 4) out.push('overlap: ' + name(a.e) + ' x ' + name(b.e))
  }
  return [...new Set(out)].slice(0, 12)
})()`

async function sweep(page: Page, where: string, found: Found, sizes = SIZES as Sizes) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(150)
    const bad = (await page.evaluate(FAULTS)) as string[]
    if (bad.length) found[`${where} ${width}x${height}`] = bad
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${where}-${width}x${height}.png`) })
  }
  await page.setViewportSize({ width: 1280, height: 900 })
}

/** A person who has used the app: a radar with offers, a report to review, agents, a work, a paper. */
async function fill(page: Page) {
  await signUp(page, 'layout')
  await saveProfileFromCv(page)
  await go(page, 'Radar')
  await page.getByRole('button', { name: 'Start this radar' }).click()
  await page.getByRole('button', { name: 'Run now' }).click()
  await expect(page.getByText(/looked at 3 new offers, kept 2/)).toBeVisible({ timeout: 60_000 })
  await page.getByRole('button', { name: /Data Engineer Python/ }).click()
  await page.getByRole('button', { name: 'Keep and write a letter' }).click()
  await expect(page).toHaveURL(/\/letters\?job=/)

  await researchFlow(page)
  const flow = new URL(page.url()).pathname.split('/')[2]
  await page.getByRole('button', { name: 'Run flow' }).click()
  await page.getByRole('dialog').getByLabel('Question').fill('How fast did solar grow in 2025?')
  const started = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/runs'),
  )
  await page.getByRole('dialog').getByRole('button', { name: 'Watch it run' }).click()
  const run = (await (await started).json()).id
  await expect(page.getByText('Waiting', { exact: true }).first()).toBeVisible({ timeout: 60_000 })

  await page.goto('/agents')
  for (let i = 0; i < 3; i++) {
    const made = page.waitForResponse((r) => r.url().endsWith('/agents') && r.status() === 201)
    await page.getByRole('button', { name: 'New agent' }).first().click()
    await made
  }
  await expect(page).toHaveURL(/agent=/)
  const agent = new URL(page.url()).searchParams.get('agent')

  await page.goto('/library')
  await page.getByLabel('Add a paper').setInputFiles(path.join(FIXTURES, 'cv_sample.pdf'))
  await expect(page.getByRole('table', { name: 'Library items' })).toBeVisible()
  await page.goto('/work')
  await page.getByLabel('What is this work about?').fill('Long-context methods for legal documents')
  await page.getByRole('button', { name: 'Start a work' }).click()
  await expect(page).toHaveURL(/\/work\/[0-9a-f-]{36}/)
  const work = new URL(page.url()).pathname

  const at = new Date(Date.now() - 9 * 864e5).toISOString()
  const statuses = ['to_apply', 'applied', 'in_review', 'interview', 'offer', 'rejected']
  const applications = statuses.map((status, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`, job_id: null, status, next_statuses: [], applied_at: null, updated_at: at, created_at: at,
    location: 'Boulogne-Billancourt', source: 'other', notes: null, contact: null,
    company_name: 'Compagnie Internationale des Logiciels', job_title: 'Senior Machine Learning Engineer (F/H)',
    interview_at: status === 'interview' ? new Date(Date.now() + 1.5 * 864e5).toISOString() : null,
  })) // prettier-ignore
  await page.route('**/api/v1/applications', (r) => r.fulfill({ json: applications }))
  return {
    today: '/', diary: '/diary', jobs: '/jobs', radar: '/radar', tracker: '/tracker', profile: '/profile', cvreview: '/cv-review', letters: '/letters',
    agents: '/agents', agent: `/agents?agent=${agent}`, tools: '/tools?tool=web_search', automate: `/automate?flow=${flow}`, ready: '/automate/ready-made',
    canvas: `/automations/${flow}`, run: `/automations/runs/${run}`, works: '/work', work, library: '/library', inbox: '/inbox', settings: '/settings', chat: '/chat', flowchat: `/chat?flow=${flow}`,
  } // prettier-ignore
}

test.use({ actionTimeout: 20_000 }) // a long test: a stuck click must not eat its whole time

test('no block covers another at any window size', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'it sets its own sizes')
  test.setTimeout(480_000)
  const found: Found = {}
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const places = Object.entries(await fill(page))
  const visit = async (name: string, url: string, sizes?: Sizes) => {
    await page.goto(url)
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {}) // a live stream never idles
    await expect(page.getByText('Something went wrong')).toHaveCount(0)
    await sweep(page, name, found, sizes)
  }
  for (const [name, url] of places) await visit(name, url)
  // longer words: French, at the sizes where columns are the narrowest
  await page.goto('/settings')
  await page.getByText('Français', { exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeVisible()
  for (const [name, url] of places) await visit(`fr-${name}`, url, [[1280, 800], [1024, 560], [768, 900]]) // prettier-ignore
  if (SHOTS) fs.writeFileSync(path.join(SHOTS, 'found.json'), JSON.stringify(found, null, 1))
  expect(found).toEqual({})
})
