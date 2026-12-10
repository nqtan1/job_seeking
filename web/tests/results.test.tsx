import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { KeepButton } from '@/features/results/KeepButton'
import { ResultsPage } from '@/features/results/ResultsPage'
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

test('results: folders with counts, items with an open link, a flow subfolder in the URL and a server search', async () => {
  const run = item('flow_runs', 'r1', 'Morning digest', '/automations/runs/r1')
  mocks.GET.mockImplementation(async (url: string, opts?: { params: { query: object } }) => ({
    data:
      url === '/api/v1/results/folders'
        ? folders
        : url === '/api/v1/notes/{note_id}'
          ? { id: 'n1', title: 'Lyon', body: 'The whole kept note.' }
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

  expect(await screen.findByText('Data engineer at Acme')).toBeInTheDocument()
  const tree = screen.getByRole('navigation', { name: 'Folders' })
  expect(within(tree).getByRole('button', { name: /Flow results\s*1/ })).toBeInTheDocument()
  expect(screen.getAllByRole('link', { name: 'Open' }).map((a) => a.getAttribute('href'))).toEqual([
    '/automations/runs/r1',
    '/letters/l1',
  ]) // a note opens in place: no link

  await user.click(screen.getByRole('button', { name: 'Read' })) // a kept note opens in full
  expect(await screen.findByText('The whole kept note.')).toBeInTheDocument()

  // the search runs on the server once typing pauses (one request, not one per key)
  await user.type(screen.getByRole('searchbox', { name: 'Search these results' }), 'acme')
  await waitFor(() => expect(screen.queryByText('Lyon')).not.toBeInTheDocument())
  expect(screen.getByText('Data engineer at Acme')).toBeInTheDocument()
  const searches = mocks.GET.mock.calls.filter(([, o]) => o?.params?.query?.q)
  expect(searches.map(([, o]) => o.params.query.q)).toEqual(['acme'])
  await user.clear(screen.getByRole('searchbox', { name: 'Search these results' }))

  // a flow's folder: kept in the URL, and it says flow results are swept unless kept
  await user.click(within(tree).getByRole('button', { name: /Morning digest/ }))
  await waitFor(() =>
    expect(mocks.GET).toHaveBeenLastCalledWith('/api/v1/results', {
      params: {
        query: { folder: 'flow_runs', flow_id: 'f1', before: undefined, limit: 20, q: undefined },
      },
    }),
  )
  expect(window.location.search).toBe('?folder=f1')
  expect(screen.getByText(/kept for 30 days/)).toBeInTheDocument()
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
