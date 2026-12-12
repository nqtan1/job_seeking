import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KeepButton } from '@/features/results/KeepButton'
import { ResultsPage } from '@/features/results/ResultsPage'
import { subtitleOf } from '@/features/results/readable'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({ useMe: () => ({ data: { results_enabled: true } }) }))

const item = (kind: string, id: string, title: string, link: string | null) => ({
  kind,
  id,
  title,
  subtitle: `${title} subtitle`,
  created_at: '2026-12-01T10:00:00Z',
  link,
})
const folders = [
  { kind: 'flow_runs', count: 1, flows: [{ flow_id: 'f1', name: 'Morning digest', count: 1 }] },
  { kind: 'notes', count: 1, flows: [] },
  { kind: 'letters', count: 1, flows: [] },
]

test('results: folders, cards, a preview per kind, a server search and a flow subfolder in the URL', async () => {
  // a run's result arrives as the start of its JSON, clipped by the API: shown as words
  const run = {
    ...item('flow_runs', 'r1', 'Morning digest', '/automations/runs/r1'),
    subtitle: '{"message": "Three new offers.", "items": [{"ti',
  }
  const letter = {
    id: 'l1',
    job_id: 'j1',
    pdf_document_id: 'd1',
    content: {
      salutation: 'Madame,',
      opening: 'Analyste depuis trois ans.',
      body: ['P1', 'P2', 'P3'],
    },
  }
  mocks.GET.mockImplementation(async (url: string, opts?: { params: { query: object } }) => ({
    data:
      url === '/api/v1/results/folders'
        ? folders
        : url === '/api/v1/notes/{note_id}'
          ? { id: 'n1', title: 'Lyon', body: 'The whole kept note.' }
          : url === '/api/v1/letters/{letter_id}'
            ? letter
            : url === '/api/v1/letters/{letter_id}/pdf'
              ? { download_url: 'https://storage.example/l1.pdf' }
              : (opts?.params.query as { folder?: string } | undefined)?.folder === 'flow_runs'
                ? [run]
                : (opts?.params.query as { q?: string } | undefined)?.q
                  ? [item('letters', 'l1', 'Data engineer at Acme', '/letters/l1')]
                  : [
                      run,
                      item('letters', 'l1', 'Data engineer at Acme', '/letters/l1'),
                      item('notes', 'n1', 'Lyon', null),
                    ],
  }))
  const user = userEvent.setup()
  renderWithApp(<ResultsPage />, { at: '/results', path: '/results' })

  // the first card is previewed: a run opens on its page
  const preview = () => screen.getByRole('complementary')
  expect(
    await screen.findByRole('heading', { level: 2, name: 'Morning digest' }),
  ).toBeInTheDocument()
  expect(within(preview()).getByText('Three new offers.')).toBeInTheDocument()
  expect(within(preview()).getByRole('link', { name: 'Open' })).toHaveAttribute(
    'href',
    '/automations/runs/r1',
  )
  const tree = screen.getByRole('navigation', { name: 'Folders' })
  expect(within(tree).getByRole('button', { name: /Flow results\s*1/ })).toBeInTheDocument()
  expect(screen.getByText(/kept for 30 days/)).toBeInTheDocument()

  // a letter: its start, the PDF, the offer and the editor
  await user.click(screen.getByRole('button', { name: /Data engineer at Acme/ }))
  expect(await within(preview()).findByText('Analyste depuis trois ans.')).toBeInTheDocument()
  expect(within(preview()).getByText('+ 2 paragraphs')).toBeInTheDocument()
  expect(await within(preview()).findByRole('link', { name: 'Download PDF' })).toHaveAttribute(
    'href',
    'https://storage.example/l1.pdf',
  )
  expect(within(preview()).getByRole('link', { name: 'Open the offer' })).toHaveAttribute(
    'href',
    '/jobs/j1/fit',
  )
  expect(within(preview()).getByRole('link', { name: 'Edit' })).toHaveAttribute(
    'href',
    '/letters/l1',
  )

  // a kept note shows in full; oldest first reverses the cards
  await user.click(screen.getByRole('button', { name: /Lyon/ }))
  expect(await screen.findByText('The whole kept note.')).toBeInTheDocument()
  await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'old')
  const cards = within(screen.getByRole('region', { name: /^All/ })).getAllByRole('button')
  expect(cards[0]).toHaveTextContent('Lyon')

  // the search runs on the server once typing pauses (one request, not one per key)
  await user.type(screen.getByRole('searchbox', { name: 'Search these results' }), 'acme')
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: /Lyon/ })).not.toBeInTheDocument(),
  )
  const searches = mocks.GET.mock.calls.filter(([, o]) => o?.params?.query?.q)
  expect(searches.map(([, o]) => o.params.query.q)).toEqual(['acme'])
  await user.clear(screen.getByRole('searchbox', { name: 'Search these results' }))

  // a flow's folder is kept in the URL
  await user.click(within(tree).getByRole('button', { name: /Morning digest/ }))
  await waitFor(() =>
    expect(mocks.GET).toHaveBeenLastCalledWith('/api/v1/results', {
      params: {
        query: { folder: 'flow_runs', flow_id: 'f1', before: undefined, limit: 20, q: undefined },
      },
    }),
  )
  expect(window.location.search).toBe('?folder=f1')
  window.history.replaceState(null, '', '/')
})

test('results: the folder in the URL opens on load', async () => {
  window.history.replaceState(null, '', '/results?folder=letters')
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url === '/api/v1/results/folders' ? folders : [],
  }))
  renderWithApp(<ResultsPage />, { at: '/results', path: '/results' })
  const tree = await screen.findByRole('navigation', { name: 'Folders' })
  expect(within(tree).getByRole('button', { name: /Letters/ })).toHaveAttribute(
    'aria-current',
    'true',
  )
  window.history.replaceState(null, '', '/')
})

test('results: nothing yet sends the user to Flows', async () => {
  mocks.GET.mockImplementation(async (url: string) => ({
    data:
      url === '/api/v1/results/folders' ? folders.map((f) => ({ ...f, count: 0, flows: [] })) : [],
  }))
  renderWithApp(<ResultsPage />, { at: '/results', path: '/results' })
  expect(await screen.findByText('Nothing yet: run your first flow')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Go to Flows' })).toHaveAttribute('href', '/automations')
})

test('keep: a run result is saved once as a note', async () => {
  mocks.POST.mockResolvedValue({ data: { id: 'n1' } })
  const user = userEvent.setup()
  renderWithApp(<KeepButton result={{ text: 'Three offers found.' }} at="2026-12-01T10:00:00Z" />)

  await user.click(screen.getByRole('button', { name: 'Keep' }))
  expect(await screen.findByRole('button', { name: 'Kept in Results' })).toBeDisabled()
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
