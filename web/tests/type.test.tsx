import { readFileSync } from 'node:fs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { Cite } from '@/components/type/Cite'
import { Kicker } from '@/components/type/Kicker'
import { Leader } from '@/components/type/Leader'
import { Rule } from '@/components/type/Rule'
import { findViolations } from '../scripts/check-tokens.mjs'

const css = readFileSync(join(import.meta.dirname, '../src/styles/tokens.css'), 'utf8')

test('type components render, and Cite is a button only when it can open something', () => {
  const open = vi.fn()
  const { container } = render(
    <>
      <Kicker group="job">Work</Kicker>
      <Rule kind="double" />
      <Leader value="12">Applications</Leader>
      <Cite n={1} label="Source 1" />
      <Cite n={2} label="Source 2: Job ad" onOpen={open} />
    </>,
  )
  expect(screen.getByText('Work')).toHaveClass('text-group-job')
  expect(container.querySelector('hr')).toHaveClass('border-double')
  expect(screen.getByText('Applications').parentElement).toHaveTextContent('12')
  expect(screen.queryByRole('button', { name: 'Source 1' })).toBeNull()
  screen.getByRole('button', { name: 'Source 2: Job ad' }).click()
  expect(open).toHaveBeenCalledOnce()
})

test('tokens.css defines the light paper and overrides it for dark', () => {
  const block = (sel: string) => css.split(sel + ' {')[1].split('}')[0]
  expect(block(':root')).toContain('--paper: #f5f2ea')
  expect(block('.dark')).toContain('--paper: #18171b')
  expect(block('.dark')).toContain('--vermilion: #e8705a')
})

test('a hex colour or a Daybook font outside tokens.css is reported', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tokens-'))
  writeFileSync(join(dir, 'ok.tsx'), 'const a = "bg-paper text-ink"\n')
  writeFileSync(join(dir, 'hex.tsx'), 'const a = "#B8402B"\n')
  writeFileSync(join(dir, 'font.css'), "a { font-family: 'Source Serif 4' }\n")
  expect(findViolations(dir).sort()).toEqual(['font.css:1', 'hex.tsx:1'])
})
