import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { LibraryPage } from '@/features/library/LibraryPage'
import { ReadTrace } from '@/features/work/ReadTrace'
import { ScopeBar } from '@/features/work/ScopeBar'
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

const work = (scope: { document_id: string; title: string }[]) =>
  ({ id: 'w1', scope }) as Parameters<typeof ScopeBar>[0]['work']

test('the Papers row adds and removes a paper with one PATCH each, and explains a refusal', async () => {
  const user = userEvent.setup()
  mocks.PATCH.mockResolvedValueOnce({ data: work([]) }).mockResolvedValueOnce({
    error: { status: 422, code: 'scope_invalid', title: 'x' },
  })
  renderWithApp(
    <ScopeBar work={work([{ document_id: 'd1', title: 'Paper A' }])} onOpen={() => {}} />,
  )
  await user.click(screen.getByRole('button', { name: 'Remove Paper A' }))
  expect(mocks.PATCH).toHaveBeenLastCalledWith('/api/v1/works/{work_id}', {
    params: { path: { work_id: 'w1' } },
    body: { scope: [] },
  })
  await user.click(screen.getByRole('button', { name: '+ Add papers' }))
  await user.click(await screen.findByRole('checkbox', { name: /Paper B/ }))
  expect(mocks.PATCH).toHaveBeenLastCalledWith('/api/v1/works/{work_id}', {
    params: { path: { work_id: 'w1' } },
    body: { scope: ['d1', 'd2'] },
  })
  expect(await screen.findByRole('alert')).toHaveTextContent(/no longer in your library/)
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
