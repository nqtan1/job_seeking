import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { LibraryPage } from '@/features/library/LibraryPage'
import { ReadTrace } from '@/features/work/ReadTrace'
import { useChatScope } from '@/features/coach/about'
import { ScopeBar } from '@/features/library/ScopeBar'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  PATCH: vi.fn(),
  DELETE: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/components/reader/Reader', () => ({ Reader: () => <p>reader</p> }))

const AT = '2026-12-01T10:00:00Z'
const lib = (id: string, title: string) => ({
  id,
  kind: 'paper',
  title,
  doi: null,
  group: null,
  mime: 'application/pdf',
  size: 1,
  created_at: AT,
})
const items = [lib('d1', 'Paper A'), lib('d2', 'Paper B')]

beforeEach(() => {
  vi.clearAllMocks()
  mocks.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/library') return { data: { items, next: null } }
    if (path === '/api/v1/library/collections' || path === '/api/v1/library/tidy')
      return { data: [] }
    return { data: null }
  })
})

function Where() {
  return <output aria-label="url">{useLocation().pathname}</output>
}

test('ticking papers in the Library starts a research work with that scope and opens it', async () => {
  const user = userEvent.setup()
  mocks.POST.mockResolvedValue({ data: { id: 'w9' } })
  renderWithApp(
    <>
      <LibraryPage />
      <Where />
    </>,
    { at: '/library', path: '*' },
  )
  await user.click(await screen.findByRole('checkbox', { name: 'Select Paper A' }))
  await user.click(screen.getByRole('checkbox', { name: 'Select Paper B' }))
  await user.click(screen.getByRole('button', { name: 'Research with 2 papers' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/works', {
    body: expect.objectContaining({ title: 'Paper A', scope: ['d1', 'd2'] }),
  })
  await waitFor(() => expect(screen.getByLabelText('url')).toHaveTextContent('/work/w9'))
})

const PAPER = { id: 'd1', title: 'Paper A', kind: 'paper' as const }
const FOLDER = { id: 'c1', title: 'Robots', kind: 'collection' as const }

test('where agents search: a collection and papers are ticked, a deleted one can only be removed', async () => {
  const user = userEvent.setup()
  const change = vi.fn()
  const open = vi.fn()
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (path: string) =>
    path === '/api/v1/library/collections'
      ? { data: [{ id: 'c1', name: 'Robots', count: 3, papers: 3, for_agents: 2 }] }
      : get(path),
  )
  const gone = { id: 'x', title: null, kind: 'gone' as const }
  renderWithApp(<ScopeBar scope={[PAPER, gone]} onChange={change} onOpen={open} />)
  await user.click(screen.getByRole('button', { name: 'Paper A' }))
  expect(open).toHaveBeenCalledWith('d1')
  await user.click(screen.getByRole('button', { name: 'Remove Deleted from your library' }))
  expect(change).toHaveBeenLastCalledWith([PAPER])
  await user.click(screen.getByRole('button', { name: 'Choose where' }))
  await user.click(await screen.findByRole('checkbox', { name: /Robots ?2 papers/ }))
  expect(change).toHaveBeenLastCalledWith([PAPER, gone, FOLDER])
  await user.click(await screen.findByRole('checkbox', { name: /Paper A/ }))
  expect(change).toHaveBeenLastCalledWith([gone])
})

test('a chat keeps its place on the server, a new one sends it, an agent that cannot search has none', async () => {
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (path: string) =>
    path === '/api/v1/coach/conversations/{conversation_id}'
      ? { data: { id: 'k1', scope: [PAPER] } }
      : path === '/api/v1/agents/{agent_id}'
        ? { data: { id: 'a1', spec: { tools: ['web_search'] } } }
        : get(path),
  )
  mocks.PATCH.mockResolvedValue({ data: { id: 'k1', scope: [FOLDER] } })
  function Probe({ id, agentId }: { id?: string; agentId?: string }) {
    const { bar, draft } = useChatScope(id, { agentId })
    if (!bar) return <p>no search</p>
    return (
      <button onClick={() => bar.onChange([FOLDER])}>
        {bar.scope.map((s) => s.title).join() || 'everywhere'} {draft?.join()}
      </button>
    )
  }
  const user = userEvent.setup()
  const { unmount } = renderWithApp(<Probe id="k1" />)
  await user.click(await screen.findByRole('button', { name: /Paper A/ }))
  expect(await screen.findByRole('button', { name: /Robots/ })).toBeInTheDocument()
  expect(mocks.PATCH).toHaveBeenCalledWith('/api/v1/coach/conversations/{conversation_id}', {
    params: { path: { conversation_id: 'k1' } },
    body: { scope: ['c1'] },
  })
  unmount()
  const fresh = renderWithApp(<Probe />)
  await user.click(screen.getByRole('button', { name: /everywhere/ }))
  expect(screen.getByRole('button', { name: 'Robots c1' })).toBeInTheDocument()
  expect(mocks.PATCH).toHaveBeenCalledTimes(1)
  fresh.unmount()
  renderWithApp(<Probe agentId="a1" />)
  expect(await screen.findByText('no search')).toBeInTheDocument()
})

test('What it read lists the query, the paper, page and quote, and a click opens that paper', async () => {
  const user = userEvent.setup()
  const onOpen = vi.fn()
  mocks.GET.mockResolvedValue({
    data: {
      session_id: 's1',
      steps: [
        {
          n: 1,
          tool_id: 'knowledge_search',
          state: 'ok',
          started_at: AT,
          ended_at: AT,
          ms: 1200,
          query: 'cache memory',
          plan_summary: null,
          passages: [
            {
              document_id: 'd1',
              url: null,
              title: 'Paper A',
              page: 7,
              quote: 'cuts memory by 41%',
              evidence_id: 'e1',
            },
          ],
          claims: [{ id: 'c1', text: 'It saves memory', verified: true, evidence_ids: ['e1'] }],
        },
      ],
    },
  })
  renderWithApp(<ReadTrace workId="w1" sessionId="s1" at="" onOpen={onOpen} />)
  expect(await screen.findByText(/cache memory/)).toBeInTheDocument()
  expect(screen.getByText(/cuts memory by 41%/)).toBeInTheDocument()
  expect(screen.getByText('It saves memory')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /Open Paper A, page 7/ }))
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ document_id: 'd1', page: 7 }))
})
