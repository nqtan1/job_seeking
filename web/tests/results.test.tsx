import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KeepButton } from '@/features/results/KeepButton'
import { subtitleOf } from '@/features/results/readable'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({ useMe: () => ({ data: { results_enabled: true } }) }))

test('keep: a run result is saved once as a note', async () => {
  mocks.POST.mockResolvedValue({ data: { id: 'n1' } })
  const user = userEvent.setup()
  renderWithApp(<KeepButton result={{ text: 'Three offers found.' }} at="2026-12-01T10:00:00Z" />)

  await user.click(screen.getByRole('button', { name: 'Keep' }))
  expect(await screen.findByRole('button', { name: 'Kept in the Library' })).toBeDisabled()
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/notes', {
    body: { title: expect.stringMatching(/^Run result, /), body: 'Three offers found.' },
  })
})

test('keep: a failed save says why', async () => {
  mocks.POST.mockResolvedValue({ error: { code: 'x', detail: 'Notes are full.' } })
  const user = userEvent.setup()
  renderWithApp(<KeepButton result={{ text: 'r' }} at="2026-12-01T10:00:00Z" />)
  await user.click(screen.getByRole('button', { name: 'Keep' }))
  expect(await screen.findByText('Notes are full.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Keep' })).toBeEnabled()
})

test("results: a run result reads as words, a note stays the user's own text", () => {
  const t = ((k: string) => k) as Parameters<typeof subtitleOf>[1]
  const it = (kind: string, subtitle: string) =>
    ({ kind, subtitle }) as Parameters<typeof subtitleOf>[0]
  expect(subtitleOf(it('flow_runs', '{"message": "Three offers found", "n'), t)).toBe(
    'Three offers found',
  )
  expect(subtitleOf(it('notes', '[Interview] call Bob on Monday'), t)).toBe(
    '[Interview] call Bob on Monday',
  )
})
