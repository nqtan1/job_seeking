import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LibraryPage } from '@/features/library/LibraryPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  DELETE: vi.fn(),
  PATCH: vi.fn(),
  index: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/components/reader/Reader', () => ({
  Reader: (p: { docId: string; height: number; mode: string }) => (
    <p>{`reader ${p.docId} ${p.mode} ${p.height}`}</p>
  ),
}))

const paper = {
  id: 'd1',
  kind: 'paper',
  title: 'Attention is all you need',
  doi: null,
  group: 'research',
  mime: 'application/pdf',
  size: 10,
  created_at: '2026-12-01T10:00:00Z',
  search_state: 'ready' as string | null,
}
const web = {
  ...paper,
  id: 'd2',
  kind: 'web',
  title: 'A saved article',
  group: null,
  search_state: null,
}
const tidy = {
  id: 's1',
  reason: 'same_title',
  first: { id: 'd1', title: 'Dup A', kind: 'paper' },
  second: { id: 'd2', title: 'Dup B', kind: 'paper' },
}
let state: { open?: string; items: unknown[]; error?: boolean; tidy: unknown[]; graph: object }
const counts = { ready: 1, pending: 1, failed: 1, no_text: 1, off: 0 }

beforeEach(() => {
  vi.clearAllMocks()
  state = { items: [paper, web], tidy: [tidy], graph: { status: 'off', papers: 0, done: [] } }
  mocks.GET.mockImplementation(
    async (path: string, init?: { params?: { path?: { doc_id: string } } }) => {
      if (path === '/api/v1/library')
        return state.error
          ? { error: { title: 'Server down', status: 500 } }
          : { data: { items: state.items, next: null } }
      if (path === '/api/v1/library/collections')
        return { data: [{ id: 'c1', name: 'Reading', count: 3, papers: 2, for_agents: 1 }] }
      if (path === '/api/v1/me') return { data: { index_new_papers: true } }
      if (path === '/api/v1/library/index') return { data: mocks.index() }
      if (path === '/api/v1/library/graph') return { data: state.graph }
      if (path === '/api/v1/library/tidy') return { data: state.tidy }
      if (path === '/api/v1/library/{doc_id}')
        return {
          data: {
            ...paper,
            id: init?.params?.path?.doc_id,
            search_state: state.open ?? 'ready',
            links: [],
            collection_ids: [],
            pages: [],
            file_url: null,
            html: null,
          },
        }
      return { data: null }
    },
  )
  mocks.index.mockReturnValue(counts)
  mocks.POST.mockResolvedValue({ data: {} })
  mocks.PATCH.mockResolvedValue({ data: {} })
})
const open = (at = '/library') => renderWithApp(<LibraryPage />, { at, path: '/library' })
const lastList = () =>
  mocks.GET.mock.calls.filter((c) => c[0] === '/api/v1/library').at(-1)![1].params.query

test('filters go to the URL and the query', async () => {
  open()
  expect(await screen.findByText('Attention is all you need')).toBeInTheDocument()
  await userEvent.selectOptions(screen.getByLabelText('Group'), 'research')
  await userEvent.selectOptions(screen.getByLabelText('Kind'), 'web')
  await userEvent.type(screen.getByLabelText('Search titles'), 'sav')
  await waitFor(() =>
    expect(lastList()).toMatchObject({ group: 'research', kind: 'web', q: 'sav' }),
  )
  expect(screen.getByLabelText('Group')).toHaveValue('research')
})

test('empty, filtered-empty, error and loading states', async () => {
  state.items = []
  const first = open()
  expect(screen.getAllByRole('status').length).toBeGreaterThan(0) // loading skeleton
  expect(await screen.findByText('Nothing in the library yet')).toBeInTheDocument()
  first.unmount()
  open('/library?kind=web')
  expect(await screen.findByText('No item matches these filters')).toBeInTheDocument()
  state.error = true
  open('/library?group=job')
  expect((await screen.findAllByRole('alert')).length).toBeGreaterThan(0)
})

test('a link with ?doc= opens that document, as wide as its column; a row click sets it', async () => {
  open('/library?group=research&doc=d9')
  expect(await screen.findByText('reader d9 preview 576')).toBeInTheDocument()
  await userEvent.click(await screen.findByRole('button', { name: /A saved article/ }))
  expect(await screen.findByText('reader d2 preview 576')).toBeInTheDocument()
})

test('the line between the columns moves with the keys, within limits, and is remembered', async () => {
  localStorage.clear()
  const first = open()
  const line = () => screen.getByRole('separator', { name: 'Resize the columns' })
  expect(line()).toHaveAttribute('aria-valuenow', '46')
  line().focus()
  await userEvent.keyboard('{ArrowLeft}')
  expect(line()).toHaveAttribute('aria-valuenow', '41')
  await userEvent.keyboard('{Home}{ArrowLeft}')
  expect(line()).toHaveAttribute('aria-valuenow', '25')
  first.unmount()
  open()
  expect(line()).toHaveAttribute('aria-valuenow', '25')
  fireEvent.doubleClick(line())
  expect(line()).toHaveAttribute('aria-valuenow', '46')
  localStorage.clear()
})

test('each paper shows its state; a failed one says why and can be retried; the counts filter', async () => {
  state.items = [
    paper,
    { ...paper, id: 'd3', title: 'Lost', search_state: 'failed', search_error: 'quota_exceeded' },
    { ...paper, id: 'd4', title: 'Scan', search_state: 'no_text' },
    { ...paper, id: 'd6', title: 'Next', search_state: 'pending' },
    web,
  ]
  state.graph = { status: 'idle', papers: 2, done: ['d1'] }
  open()
  const row = async (name: RegExp) => within(await screen.findByRole('row', { name }))
  expect((await row(/Attention/)).getByText('Indexed')).toBeInTheDocument()
  expect(await (await row(/Attention/)).findByText('In the graph')).toBeInTheDocument()
  expect((await row(/Next/)).getByText('Waiting')).toBeInTheDocument()
  expect((await row(/Scan/)).getByText(/No readable text/)).toBeInTheDocument()
  expect((await row(/A saved article/)).queryByRole('switch')).toBeNull()
  const lost = await row(/Lost/)
  expect(lost.getByText(/today’s limit for AI/)).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: /^Retry/ })).toHaveLength(1)
  await userEvent.click(lost.getByRole('button', { name: 'Retry: make Lost searchable' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/library/{doc_id}/index', {
    params: { path: { doc_id: 'd3' } },
  })

  const summary = within(screen.getByRole('region', { name: 'What your agents can search' }))
  expect(summary.getByText('Indexed for your agents: 1 of 4')).toBeInTheDocument()
  expect(summary.queryByRole('button', { name: /^Off/ })).toBeNull() // nothing there to show
  await userEvent.click(summary.getByRole('button', { name: 'Build now' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/library/graph')
  await userEvent.click(summary.getByRole('button', { name: 'Failed 1' }))
  await waitFor(() => expect(lastList()).toMatchObject({ state: 'failed' }))
  await userEvent.click(summary.getByRole('button', { name: 'Failed 1' }))
  await waitFor(() => expect(lastList().state).toBeUndefined())
})

test('the person decides what agents read: one paper, ticked papers, a collection, new papers', async () => {
  state.items = [paper, { ...paper, id: 'd5', title: 'Private', search_state: 'off' }, web]
  open('/library?doc=d1')
  const sent = (body: object) =>
    waitFor(() =>
      expect(mocks.POST).toHaveBeenLastCalledWith('/api/v1/library/for-agents', { body }),
    )
  const own = await screen.findByRole('switch', { name: 'Agents can read Private' })
  expect(own).not.toBeChecked()
  expect(screen.queryByRole('button', { name: /Retry/ })).not.toBeInTheDocument()

  const one = await screen.findByRole('checkbox', { name: 'Agents can read this paper' })
  expect(one).toBeChecked()
  expect(screen.getByRole('button', { name: 'Research with this paper' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Ask about this paper' })).toBeInTheDocument()
  state.open = 'off'
  await userEvent.click(one)
  await sent({ document_ids: ['d1'], on: false })
  await waitFor(() => expect(one).not.toBeChecked())
  expect(screen.queryByRole('button', { name: 'Research with this paper' })).toBeNull()

  fireEvent.contextMenu(screen.getByRole('button', { name: /Private/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Let agents read' }))
  await sent({ document_ids: ['d5'], on: true })
  await userEvent.click(screen.getByRole('switch', { name: /read Attention/ }))
  await sent({ document_ids: ['d1'], on: false })

  await userEvent.click(screen.getByRole('checkbox', { name: /^Select Attention/ }))
  await userEvent.click(screen.getByRole('checkbox', { name: 'Select Private' }))
  const goes = (name: string) => screen.getByRole('link', { name }).getAttribute('href')
  expect(goes('Ask your library')).toBe('/chat')
  expect(goes('Ask about these 2 papers')).toBe('/chat?scope=d1,d5')
  expect(goes('Ask about Reading')).toBe('/chat?scope=c1')
  await userEvent.click(screen.getByRole('button', { name: 'Stop agents reading' }))
  await sent({ document_ids: ['d1', 'd5'], on: false })

  const folder = screen.getByRole('checkbox', { name: /papers of Reading \(1 of 2 now\)/ })
  expect(folder).toBePartiallyChecked()
  await userEvent.click(folder)
  await sent({ collection_id: 'c1', on: true })

  await userEvent.click(screen.getByRole('checkbox', { name: 'Let agents read new papers' }))
  expect(mocks.PATCH).toHaveBeenCalledWith('/api/v1/me/preferences', {
    body: { index_new_papers: false },
  })
})

test('a filtered list and the graph follow when a paper changes state', async () => {
  state.items = []
  open('/library?state=failed')
  await screen.findByText('No item matches these filters')
  state.items = [{ ...paper, id: 'd3', title: 'Lost', search_state: 'failed' }]
  const graphs = () => mocks.GET.mock.calls.filter((c) => c[0] === '/api/v1/library/graph').length
  const before = graphs()
  mocks.index.mockReturnValue({ ...counts, pending: 0, failed: 2 })
  expect(await screen.findByText('Lost', {}, { timeout: 8_000 })).toBeInTheDocument()
  expect(graphs()).toBeGreaterThan(before)
}, 12_000)

test('tidy: Merge calls accept, Dismiss calls dismiss; both refresh the list', async () => {
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Merge' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/library/tidy/{suggestion_id}/accept', {
      params: { path: { suggestion_id: 's1' } },
    }),
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Dismiss' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/library/tidy/{suggestion_id}/dismiss', {
      params: { path: { suggestion_id: 's1' } },
    }),
  )
})

test('after an upload the drop zone is fresh and the file shows as added; the Added column hides in a narrow list', async () => {
  open()
  const input = await screen.findByLabelText('Add a paper')
  await userEvent.upload(input, new File(['%PDF'], 'multi.pdf', { type: 'application/pdf' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/documents', expect.anything()),
  )
  expect(await screen.findByText('Drop a PDF here, or choose a file')).toBeInTheDocument()
  expect(screen.getByRole('list', { name: 'Upload progress' })).toHaveTextContent(
    /multi\.pdf\s*Added/,
  )
  expect(screen.getByRole('columnheader', { name: 'Added' })).toHaveClass(
    'hidden',
    '@xl:table-cell',
  )
})

test('several PDFs upload one after another; one failure shows its reason and the rest go on', async () => {
  mocks.POST.mockResolvedValueOnce({ data: { document_id: 'a' } })
    .mockResolvedValueOnce({ error: { code: 'file_too_large', detail: 'File is too large.' } })
    .mockResolvedValueOnce({ data: { document_id: 'c' } })
  open()
  const pdf = (n: string) => new File(['%PDF'], n, { type: 'application/pdf' })
  await userEvent.upload(await screen.findByLabelText('Add a paper'), [
    pdf('a.pdf'),
    pdf('b.pdf'),
    pdf('c.pdf'),
  ])
  expect(await screen.findByText(/File is too large/)).toBeInTheDocument()
  const status = screen.getByRole('list', { name: 'Upload progress' })
  await waitFor(() =>
    expect(status).toHaveTextContent(/a\.pdf\s*Added.*b\.pdf\s*Failed.*c\.pdf\s*Added/s),
  )
  expect(mocks.POST).toHaveBeenCalledTimes(3)
})

test('right click deletes an item after a second click and closes its preview', async () => {
  const user = userEvent.setup()
  mocks.DELETE.mockResolvedValue({})
  open('/library?doc=d1')
  expect(await screen.findByText(/^reader d1/)).toBeInTheDocument()
  const table = await screen.findByRole('table', { name: 'Library items' })
  fireEvent.contextMenu(within(table).getByText('Attention is all you need'))
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
  await user.click(screen.getByRole('menuitem', { name: /its quotes/ }))
  expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/library/{doc_id}', {
    params: { path: { doc_id: 'd1' } },
  })
  await waitFor(() => expect(screen.queryByText(/^reader d1/)).not.toBeInTheDocument())
})

test('a title is changed beside the preview and in its row', async () => {
  const user = userEvent.setup()
  open('/library?doc=d1')
  await user.click(await screen.findByRole('button', { name: 'Rename' }))
  await user.type(screen.getByRole('textbox', { name: 'Title' }), '{Escape}')
  expect(mocks.PATCH).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Rename' }))
  const field = screen.getByRole('textbox', { name: 'Title' })
  expect(field).toHaveValue('Attention is all you need')
  await user.clear(field)
  await user.type(field, ' Transformers {Enter}')
  const sent = (doc_id: string, title: string) =>
    expect(mocks.PATCH).toHaveBeenLastCalledWith('/api/v1/library/{doc_id}', {
      params: { path: { doc_id } },
      body: { title },
    })
  sent('d1', 'Transformers')
  await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull())

  const table = screen.getByRole('table', { name: 'Library items' })
  fireEvent.contextMenu(within(table).getByText('A saved article'))
  await user.click(screen.getByRole('menuitem', { name: 'Rename' }))
  const row = within(table).getByRole('textbox', { name: 'Title' })
  expect(row).toHaveFocus()
  await user.type(row, ' (2){Enter}')
  sent('d2', 'A saved article (2)')
})
