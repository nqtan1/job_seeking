import { readFileSync } from 'node:fs'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LevelBadge } from '@/components/agent/LevelBadge'
import { Pip } from '@/components/agent/Pip'
import { ReviewCard } from '@/components/agent/ReviewCard'
import { LEVEL_NAMES, PALETTES, PREVIEW_AGENTS, type Level } from '@/components/agent/lib'
import { LANGS } from '@/i18n'
import { REASONS, reasonText } from '@/lib/reasons'

describe('agent components', () => {
  it('draws every palette, eyes, accessory and body, and the six preview agents', () => {
    for (let i = 0; i < 12; i++) {
      const spec = { seed: 's', body: i % 8, palette: i, eyes: i % 6, accessory: i % 8 }
      const { container, unmount } = render(<AgentAvatar spec={spec} label="x" />)
      expect(container.querySelector('svg')).not.toBeNull()
      unmount()
    }
    expect(PALETTES).toHaveLength(12)
    render(
      <>
        {PREVIEW_AGENTS.map((a) => (
          <Pip key={a.name} spec={a.spec} name={a.name} />
        ))}
      </>,
    )
    expect(PREVIEW_AGENTS).toHaveLength(6)
    expect(screen.getByText('Paper scout')).toBeInTheDocument()
  })

  it('shows level code and name', () => {
    render(<LevelBadge level={3} />)
    expect(screen.getByText('A3')).toBeInTheDocument()
    expect(screen.getByText(LEVEL_NAMES[3 as Level].en)).toBeInTheDocument()
  })

  it('review card shows the reason and answers by mouse and keyboard', async () => {
    const h = { onApprove: vi.fn(), onEdit: vi.fn(), onReject: vi.fn() }
    const user = userEvent.setup()
    render(<ReviewCard title="Send mail" summary="One mail to Ana" reason="cap_reached" {...h} />)
    expect(screen.getByText(REASONS.cap_reached.en)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Approve' }))
    await user.tab()
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
    await user.keyboard('{Enter}')
    await user.tab()
    await user.keyboard(' ')
    expect([h.onApprove, h.onEdit, h.onReject].map((f) => f.mock.calls.length)).toEqual([1, 1, 1])
  })

  it('every reason code has all three languages; unknown codes fall back to the code', () => {
    expect(Object.keys(REASONS)).toHaveLength(16)
    for (const r of Object.values(REASONS))
      for (const l of LANGS) expect(r[l].length).toBeGreaterThan(0)
    expect(reasonText('new_code', 'fr')).toBe('new_code')
  })
})

// WCAG contrast of the colour pairs the agent components use, read from the tokens themselves.
describe('agent colour contrast', () => {
  const css = readFileSync('src/styles/tokens.css', 'utf8')
  const block = (re: RegExp) => css.match(re)?.[1] ?? ''
  const themes = { light: block(/:root\s*{([^}]*)}/), dark: block(/\.dark\s*{([^}]*)}/) }
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (theme: string, fg: string, bg: string) => {
    const get = (n: string) => theme.match(new RegExp(`--${n}:\\s*(#[0-9a-fA-F]{6})`))![1]
    const [a, b] = [lum(get(fg)), lum(get(bg))].sort((x, y) => y - x)
    return (a + 0.05) / (b + 0.05)
  }
  it.each(['light', 'dark'] as const)('%s theme: every text pair reaches 4.5:1', (name) => {
    const t = themes[name]
    // Approve = paper on ink; Edit/Reject/title = ink on sheet; reason + level name = soft on sheet.
    for (const [fg, bg] of [
      ['paper', 'ink'],
      ['ink', 'sheet'],
      ['soft', 'sheet'],
    ]) {
      expect(ratio(t, fg, bg)).toBeGreaterThanOrEqual(4.5)
    }
  })
})
