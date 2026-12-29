import { act, fireEvent, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { WorkPage } from '@/features/work/WorkPage'
import { WorksPage } from '@/features/work/WorksPage'
import { type RunEvent, useRunEvents } from '@/lib/useRunEvents'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }))
vi.mock('@/lib/me', () => ({
  useMe: () => ({ isPending: false, data: { chief_enabled: true } }),
}))
vi.mock('@/components/reader/Reader', () => ({
  Reader: (p: { docId: string; cite?: { page: number } }) => (
    <p>{`reader ${p.docId} page ${p.cite?.page ?? '-'}`}</p>
  ),
}))

const AT = '2026-12-16T09:00:00Z'
const step = (id: string, n: number, title: string, state: string, more: object = {}) => ({
  id,
  n,
  title,
  state,
  tool_id: title === 'plan' || title === 'answer' ? null : title,
  reason: null,
  thought: '',
  inputs: {},
  result: null,
  ...more,
})
const source = {
  id: 'e1',
  kind: 'library',
  quote: 'cuts cache memory by 41%',
  url: null,
  title: 'Paper A',
  document_id: 'd1',
  cite: { page: 7, boxes: [] },
  session_id: 's1',
  created_at: AT,
}
const session = (status: string) => ({
  id: 's1',
  agent_id: null,
  status,
  reason: null,
  stopped_by: null,
  ai_uses: 1,
  created_at: AT,
  ended_at: null,
})
const msg = (id: string, role: string, text: string) => ({
  id,
  role,
  text,
  session_id: 's1',
  created_at: AT,
})

let db: {
  messages: object[]
  sessions: object[]
  sources: object[]
  claims: object[]
  steps: object[]
  scope: object[]
  trace: object[]
}
beforeEach(() => {
  vi.clearAllMocks()
  db = { messages: [], sessions: [], sources: [], claims: [], steps: [], scope: [], trace: [] }
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/works/{work_id}')
      return {
        data: {
          id: 'w1',
          title: 'Long-context methods',
          group: null,
          status: 'open',
          created_at: AT,
          ...db,
        },
      }
    if (url === '/api/v1/works/{work_id}/sources')
      return { data: { items: db.sources, next: null } }
    if (url === '/api/v1/works/{work_id}/claims') return { data: { items: db.claims, next: null } }
    if (url === '/api/v1/works/{work_id}/sessions/{session_id}/trace')
      return { data: { session_id: 's1', steps: db.trace } }
    if (url === '/api/v1/sessions/{session_id}/steps') return { data: db.steps }
    return { data: null }
  })
})
afterEach(() => vi.unstubAllGlobals())

const sse = (...events: RunEvent[]) =>
  events.map((e) => `id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`).join('')
const ev = (
  seq: number,
  type: RunEvent['type'],
  id: string,
  title: string,
  state: RunEvent['step']['state'],
): RunEvent => ({
  seq,
  at: AT,
  type,
  step: { id, node_id: null, title, state, tool_id: title === 'plan' ? null : title, reason: 'ok' },
})

function Where() {
  return <output aria-label="url">{useLocation().search}</output>
}

test('ask, watch the steps live, approve the review, then the answer opens its cited source', async () => {
  const user = userEvent.setup()
  let push: (s: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))),
  })
  const fetchMock = vi.fn().mockResolvedValue(new Response(body))
  vi.stubGlobal('fetch', fetchMock)
  mocks.POST.mockImplementation(async (url: string) => {
    if (url === '/api/v1/works/{work_id}/messages') {
      db.messages = [msg('m1', 'person', 'Does paper A run on one GPU?')]
      db.sessions = [session('running')]
      return { data: { session_id: 's1', task_id: 't1' } }
    }
    return { data: { session_id: 's1', status: 'running' } }
  })
  renderWithApp(
    <>
      <WorkPage />
      <Where />
    </>,
    { at: '/work/w1', path: '/work/:id' },
  )
  await user.type(await screen.findByLabelText('Message'), 'Does paper A run on one GPU?')
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/works/{work_id}/messages', {
    params: { path: { work_id: 'w1' } },
    body: { message: 'Does paper A run on one GPU?' },
  })
  const live = await screen.findByRole('region', { name: 'Live steps' })
  await waitFor(() => expect(fetchMock).toHaveBeenCalled())
  expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/runs/session/s1/events')

  act(() => push(sse(ev(1, 'step', 'a', 'plan', 'running'))))
  expect(await within(live).findByText('Deciding the next step')).toBeInTheDocument()
  db.steps = [step('a', 1, 'send_email', 'waiting', { inputs: { to: 'me@example.com' } })]
  act(() =>
    push(
      sse(
        ev(2, 'step', 'a', 'send_email', 'running'),
        ev(3, 'review', 'a', 'send_email', 'waiting'),
      ),
    ),
  )
  expect(await within(live).findByText('waiting for you')).toBeInTheDocument()
  const review = await screen.findByRole('region', { name: 'Review this step' })
  expect(review).toHaveTextContent('to: me@example.com')
  await user.click(within(review).getByRole('button', { name: 'Approve' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/sessions/{session_id}/approve', {
    params: { path: { session_id: 's1' } },
  })

  db.messages.push(msg('m2', 'agent', 'Paper A runs on one GPU; B was not tested that far.'))
  db.sessions = [session('done')]
  db.sources = [source]
  const claim = (id: string, text: string, verified: boolean, evidence_ids: string[]) => ({
    id,
    text,
    verified,
    evidence_ids,
    session_id: 's1',
    created_at: AT,
  })
  db.claims = [
    claim('c1', 'Paper A cuts cache memory by 41%.', true, ['e1']),
    claim('c2', 'Paper B stops at 64k.', false, []),
  ]
  act(() => push(sse(ev(4, 'step', 'a', 'send_email', 'ok'), ev(5, 'done', 'b', 'answer', 'ok'))))
  const found = await screen.findByRole('list', { name: 'What it found' })
  const cite = within(found).getByRole('button', { name: 'Paper A cuts cache memory by 41%.' })
  expect(within(found).getAllByRole('listitem')[1]).toHaveTextContent(
    'Paper B stops at 64k.not checked',
  )
  expect(within(found).getAllByRole('listitem')[0]).not.toHaveTextContent('not checked')
  await user.click(cite)
  expect(screen.getByRole('status', { name: 'url' })).toHaveTextContent('?doc=d1&cite=e1')
  expect(await screen.findByText('reader d1 page 7')).toBeInTheDocument()
})

test('a failed session says why, with a way to its steps; a finished one adds nothing', async () => {
  const user = userEvent.setup()
  db.messages = [msg('m1', 'person', 'Does paper A run on one GPU?')]
  db.sessions = [{ ...session('failed'), reason: 'timeout' }]
  const view = renderWithApp(
    <>
      <WorkPage />
      <Where />
    </>,
    { at: '/work/w1', path: '/work/:id' },
  )
  const note = await screen.findByText(/The session stopped/)
  expect(note).toHaveAttribute('role', 'status')
  expect(note).toHaveTextContent('The session stopped. It took too long.')
  await user.click(within(note).getByRole('button', { name: 'How I got this' }))
  expect(screen.getByLabelText('url')).toHaveTextContent('pane=steps&session=s1')
  view.unmount()

  db.sessions = [{ ...session('failed'), stopped_by: 'steps' }]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  expect(await screen.findByText(/reached its limit of steps/)).toHaveAttribute('role', 'status')
})

test('a finished session shows no stopped notice', async () => {
  db.messages = [msg('m1', 'person', 'Q?'), msg('m2', 'agent', 'A.')]
  db.sessions = [session('done')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await screen.findByText('A.')
  expect(screen.queryByText(/The session stopped/)).not.toBeInTheDocument()
})

test('the whole conversation is one thread, oldest first; Enter sends, Shift+Enter adds a line', async () => {
  const user = userEvent.setup()
  mocks.POST.mockResolvedValue({ data: { session_id: 's1', task_id: 't1' } })
  db.messages = [
    msg('m1', 'person', 'First question'),
    msg('m2', 'agent', 'First answer'),
    msg('m3', 'person', 'Second question'),
    msg('m4', 'agent', 'Second answer'),
  ]
  db.sessions = [session('done')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  expect(await screen.findByText('Second answer')).toBeInTheDocument()
  expect(screen.getByText('First question')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /earlier messages/ })).not.toBeInTheDocument()
  const box = screen.getByLabelText('Message')
  await user.type(box, 'And B?{Shift>}{Enter}{/Shift}more')
  expect(mocks.POST).not.toHaveBeenCalled()
  expect(box).toHaveValue('And B?\nmore')
  await user.type(box, '{Enter}')
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(1))
  expect(mocks.POST).toHaveBeenCalledWith(
    '/api/v1/works/{work_id}/messages',
    expect.objectContaining({ body: { message: 'And B?\nmore' } }),
  )
  await waitFor(() => expect(box).toHaveValue(''))
})

test('the sources open the first paper by themselves, and a chosen paper opens on a click', async () => {
  const user = userEvent.setup()
  db.sources = [source]
  db.scope = [{ id: 'd2', title: 'Paper B', kind: 'paper' }]
  renderWithApp(
    <>
      <WorkPage />
      <Where />
    </>,
    { at: '/work/w1', path: '/work/:id' },
  )
  expect(await screen.findByText('reader d1 page 7')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Paper B' }))
  expect(await screen.findByText('reader d2 page -')).toBeInTheDocument()
  expect(screen.getByLabelText('url')).toHaveTextContent('doc=d2')
})

test('no quote kept: the paper the work chose is open, then the library page the agent read', async () => {
  db.scope = [{ id: 'd2', title: 'Paper B', kind: 'paper' }]
  const view = renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  expect(await screen.findByText('reader d2 page -')).toBeInTheDocument()
  view.unmount()

  const passage = (page: number, more: object = {}) => ({
    document_id: 'd3',
    url: null,
    title: 'Paper C',
    page,
    quote: `read on page ${page}`,
    evidence_id: null,
    ...more,
  })
  db.sessions = [session('done')]
  db.trace = [
    // the same page twice is one source; a web page is not a library paper
    { n: 1, claims: [], passages: [passage(4), passage(4), passage(9)] },
    { n: 2, claims: [], passages: [passage(1, { document_id: null, url: 'https://x.test' })] },
  ]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  expect(await screen.findByText('reader d3 page 4')).toBeInTheDocument()
  const list = screen.getByRole('list', { name: 'Sources' })
  expect(within(list).getAllByRole('button')).toHaveLength(2)
  await userEvent.click(within(list).getByRole('button', { name: /read on page 9/ }))
  expect(await screen.findByText('reader d3 page 9')).toBeInTheDocument()
})

test('a 409 while the agent works or waits is said in words, not as an error', async () => {
  const user = userEvent.setup()
  mocks.POST.mockResolvedValue({ error: { status: 409, code: 'review_pending', detail: 'x' } })
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await user.type(await screen.findByLabelText('Message'), 'And B?')
  await user.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByText('A step waits for your review. Answer it first, then write again.'),
  ).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
})

test('while it works you can write or stop it; several steps run at once', async () => {
  const user = userEvent.setup()
  let push: (s: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))),
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  mocks.POST.mockResolvedValue({ data: { session_id: 's1', task_id: null } })
  db.sessions = [session('running')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  const live = await screen.findByRole('region', { name: 'Live steps' })
  expect(screen.getByLabelText('Message')).toHaveAttribute(
    'placeholder',
    'Add or correct something…',
  )
  await waitFor(() => expect(fetch).toHaveBeenCalled())
  act(() =>
    push(
      sse(ev(1, 'step', 'a', 'read_skill', 'running'), ev(2, 'step', 'b', 'split_work', 'running')),
    ),
  )
  expect(await within(live).findByText('Agents worked at the same time')).toBeInTheDocument()
  expect(within(live).getByText('Reading one of your skills')).toBeInTheDocument()
  expect(within(live).getAllByText('running')).toHaveLength(2)
  db.sessions = [{ ...session('failed'), reason: 'stopped', can_resume: true }]
  await user.click(within(live).getByRole('button', { name: 'Stop' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/sessions/{session_id}/stop', {
    params: { path: { session_id: 's1' } },
  })
  const note = await screen.findByText(/You stopped it/)
  expect(note).not.toHaveClass('text-vermilion')
  expect(note).not.toHaveTextContent('The session stopped')
  expect(document.activeElement).not.toBe(document.body)
  await user.click(screen.getByRole('button', { name: 'Continue' }))
  expect(mocks.POST).toHaveBeenLastCalledWith('/api/v1/sessions/{session_id}/resume', {
    params: { path: { session_id: 's1' } },
  })
})

test('a partial answer offers to go further; the steps show the agent’s notes', async () => {
  const user = userEvent.setup()
  mocks.POST.mockResolvedValue({ data: { session_id: 's2', task_id: 't2' } })
  db.messages = [msg('m1', 'person', 'Q?'), msg('m2', 'agent', 'Half.')]
  db.sessions = [{ ...session('done'), stopped_by: 'steps' }]
  db.steps = [step('a', 1, 'read_page', 'ok', { notes: 'Settled: one GPU.' })]
  renderWithApp(<WorkPage />, { at: '/work/w1?pane=steps', path: '/work/:id' })
  expect(await screen.findByText(/Settled: one GPU/)).toHaveTextContent('The agent’s notes')
  expect(screen.getByText('It reached its limit. This is what it has.')).toBeInTheDocument()
  const further = screen.getByRole('button', { name: 'Go further' })
  mocks.GET.mockReturnValue(new Promise(() => {})) // the work is slow to be read again
  await user.click(further)
  await user.click(further)
  expect(further).toBeDisabled()
  expect(mocks.POST).toHaveBeenCalledTimes(1)
  expect(mocks.POST).toHaveBeenCalledWith(
    '/api/v1/works/{work_id}/messages',
    expect.objectContaining({
      body: { message: expect.stringMatching(/^Go further:/) },
    }),
  )
})

test('useRunEvents reads a session’s steps every few seconds once its stream fails twice', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
  db.steps = [
    step('a', 1, 'read_page', 'ok', { thought: 'The paper is the only source I need.' }),
    step('b', 2, 'answer', 'ok'),
  ]
  const { result } = renderHook(() => useRunEvents('session', 's1'))
  await waitFor(() => expect(result.current.state).toBe('done'))
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/sessions/{session_id}/steps', {
    params: { path: { session_id: 's1' } },
    signal: expect.anything(),
  })
  expect(result.current.steps).toEqual([
    expect.objectContaining({
      id: 'a',
      node_id: null,
      title: 'read_page',
      state: 'ok',
      thought: 'The paper is the only source I need.',
    }),
  ])
})

test('read step by step, one failed row does not end the session; following again starts clean', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network')))
  db.steps = [
    step('a', 1, 'read_page', 'acting'),
    step('b', 2, 'read_page', 'failed', { reason: 'tool_failed' }),
  ]
  const { result, rerender } = renderHook(
    ({ id }: { id: string | null }) => useRunEvents('session', id),
    { initialProps: { id: 's1' as string | null } },
  )
  await waitFor(() => expect(result.current.steps).toHaveLength(2))
  expect(result.current.state).toBe('running')
  rerender({ id: null })
  rerender({ id: 's1' })
  expect(result.current).toEqual({ steps: [], state: 'connecting', error: null })
})

test('the codes a session’s step can carry are all said in words', async () => {
  const { isReason } = await import('@/lib/reasons')
  const codes =
    'ai_unavailable ai_busy quota_exceeded model_unavailable repeat tool_failed denied not_configured page_unavailable ask_alone cap_reached'
  expect(codes.split(' ').filter((c) => !isReason(c))).toEqual([])
})

test('a link from the API is only a link when it is http(s)', async () => {
  const { safeLink } = await import('@/lib/links')
  expect(safeLink('https://example.org/a?b=1')).toBe('https://example.org/a?b=1')
  expect(safeLink('HTTP://example.org')).toBe('HTTP://example.org')
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.test', '', null, undefined])
    expect(safeLink(bad)).toBeUndefined()
})

test('the list puts open works first and filters by status; the session bar copies the answer and hides the side pane', async () => {
  const user = userEvent.setup()
  const w = (id: string, title: string, status: string) => ({
    id,
    title,
    group: null,
    status,
    created_at: AT,
  })
  mocks.GET.mockResolvedValueOnce({
    data: { items: [w('1', 'Old', 'done'), w('2', 'Fresh', 'open')], next: null },
  })
  const view = renderWithApp(<WorksPage />, { at: '/work', path: '/work' })
  const list = await screen.findByRole('list', { name: 'Your works' })
  expect(within(list).getAllByRole('link')[0]).toHaveTextContent('Fresh')
  await user.click(screen.getByRole('button', { name: 'done' }))
  expect(within(list).getAllByRole('link')).toHaveLength(1)
  view.unmount()

  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  db.messages = [msg('m1', 'person', 'Q?'), msg('m2', 'agent', 'The answer.')]
  db.sessions = [session('done')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await user.click(await screen.findByRole('button', { name: 'Copy the answer' }))
  expect(writeText).toHaveBeenCalledWith('The answer.')
  await user.type(screen.getByLabelText('Message'), 'half a question')
  expect(screen.getByRole('separator', { name: 'Resize the columns' })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Hide sources' }))
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
  expect(screen.queryByRole('separator')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Message')).toHaveValue('half a question') // closing keeps the draft
})

test('right click on a work deletes it after a second click; one still running says to wait', async () => {
  const user = userEvent.setup()
  mocks.GET.mockResolvedValue({
    data: {
      items: [{ id: 'w1', title: 'Old', group: null, status: 'open', created_at: AT }],
      next: null,
    },
  })
  mocks.DELETE.mockResolvedValueOnce({ error: { code: 'session_running', status: 409 } })
  renderWithApp(<WorksPage />, { at: '/work', path: '/work' })
  const row = (await screen.findByRole('link', { name: /Old/ })).closest('li')!
  const pick = async () => {
    fireEvent.contextMenu(row)
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
    await user.click(screen.getByRole('menuitem', { name: 'Confirm: delete' }))
  }
  fireEvent.contextMenu(row)
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }))
  expect(mocks.DELETE).not.toHaveBeenCalled() // the first click only asks
  await user.keyboard('{Escape}')
  await pick()
  expect(await screen.findByRole('alert')).toHaveTextContent('still working on it')
  mocks.DELETE.mockResolvedValueOnce({})
  await pick()
  expect(mocks.DELETE).toHaveBeenLastCalledWith('/api/v1/works/{work_id}', {
    params: { path: { work_id: 'w1' } },
  })
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
})

test('the to-do list moves on live, then folds above its answer', async () => {
  const item = (n: number, state: string, note = '') => ({ n, text: `Part ${n}`, state, note })
  let push: (s: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))),
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  const listed = (seq: number, id: string, todo: object[]) => {
    const e = ev(seq, 'step', id, 'web_search', 'running')
    return { ...e, step: { ...e.step, todo } } as RunEvent
  }
  db.messages = [msg('m1', 'person', 'Compare them')]
  db.sessions = [session('running')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await screen.findByRole('region', { name: 'Live steps' })
  act(() => push(sse(listed(1, 'a', [item(1, 'doing'), item(2, 'todo')]))))
  const list = await screen.findByRole('list', { name: 'To-do list' })
  expect(
    within(list)
      .getAllByRole('listitem')
      .map((x) => x.textContent),
  ).toEqual(['Part 1 (in progress)', 'Part 2 (to do)'])
  // an event without a list leaves it as it was
  act(() => push(sse(ev(2, 'step', 'a', 'web_search', 'ok'))))
  act(() => push(sse(listed(3, 'b', [item(1, 'done', 'It costs 900 EUR'), item(2, 'doing')]))))
  expect(await screen.findByText('To-do list: 1 of 2 done')).toBeInTheDocument()
  expect(screen.getByText('It costs 900 EUR')).toBeInTheDocument()

  db.messages = [...db.messages, msg('m2', 'agent', 'The first is cheaper.')]
  db.sessions = [{ ...session('done'), todo: [item(1, 'done'), item(2, 'skipped', 'No source')] }]
  act(() => push(sse(ev(4, 'done', 'b', 'answer', 'ok'))))
  expect(await screen.findByText('The first is cheaper.')).toBeInTheDocument()
  const folded = screen.getByText('To-do list: 1 of 2 done')
  expect(folded.closest('details')).not.toHaveAttribute('open')
  await userEvent.setup().click(folded)
  expect(screen.getByText('No source')).toBeVisible()
})

test('a session that stopped shows what its list had left', async () => {
  db.messages = [msg('m1', 'person', 'Compare them')]
  const todo = [{ n: 1, text: 'Rent in Porto', state: 'todo', note: '' }]
  db.sessions = [{ ...session('failed'), stopped_by: 'steps', todo }]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  expect(await screen.findByText('Rent in Porto')).toBeVisible()
})

test('agents that share a step show their part and what each does, then their steps', async () => {
  const agent = (id: string, title: string, state: string, tool: string | null) => ({
    id,
    title,
    state,
    tool_id: tool,
    steps: 1,
  })
  let push: (s: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))),
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  const shared = (seq: number, state: 'running' | 'ok', agents?: object[]) => {
    const e = ev(seq, 'step', 'a', 'split_work', state)
    return { ...e, step: { ...e.step, ...(agents ? { agents } : {}) } } as RunEvent
  }
  db.messages = [msg('m1', 'person', 'Compare them')]
  db.sessions = [session('running')]
  const view = renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await screen.findByRole('region', { name: 'Live steps' })
  const two = [
    agent('p1', 'Rent in Lyon', 'running', 'web_search'),
    agent('p2', 'Porto', 'done', null),
  ]
  act(() => push(sse(shared(1, 'running', two))))
  const list = await screen.findByRole('list', { name: 'The agents at work' })
  const [one, other] = within(list).getAllByRole('listitem')
  expect(one).toHaveTextContent(/Rent in Lyon.*running/)
  expect(one).toHaveTextContent(/web/i)
  expect(other).toHaveTextContent('Portodone')
  // the end of the step comes without them: they stay
  act(() => push(sse(shared(2, 'ok'))))
  expect(screen.getByRole('list', { name: 'The agents at work' })).toBeInTheDocument()
  view.unmount()

  db.sessions = [session('done')]
  db.steps = [step('a', 1, 'split_work', 'ok', { agents: two })]
  renderWithApp(<WorkPage />, { at: '/work/w1?pane=steps&session=s1', path: '/work/:id' })
  const summary = await screen.findByText('Rent in Lyon')
  const details = summary.closest('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  await waitFor(() =>
    expect(mocks.GET).toHaveBeenCalledWith('/api/v1/sessions/{session_id}/steps', {
      params: { path: { session_id: 'p1' } },
    }),
  )
})

test('a finished work can be repeated: the chat opens with the request and its settled parts', async () => {
  function Handed() {
    const at = useLocation()
    return at.pathname === '/chat' ? <pre>{(at.state as { draft: string }).draft}</pre> : null
  }
  const item = (n: number, text: string, state: string) => ({ n, text, state, note: 'found' })
  const todo = [item(1, 'Rent in Lyon', 'done'), item(2, 'Rent in Porto', 'skipped')]
  db.sessions = [{ ...session('done'), todo }]
  db.messages = [msg('m1', 'person', 'Compare the rents'), msg('m2', 'agent', 'Lyon is cheaper.')]
  const ui = (
    <>
      <WorkPage />
      <Handed />
    </>
  )
  renderWithApp(ui, { at: '/work/w1', path: '*' })
  await userEvent.click(await screen.findByRole('link', { name: 'Repeat this' }))
  const draft = screen.getByText(/Every Monday/).textContent
  expect(draft).toContain('Compare the rents')
  expect(draft).toContain('1. Rent in Lyon')
  expect(draft).not.toMatch(/Porto|found|cheaper/)
})

test('a work still running, or one that failed, has nothing to repeat', async () => {
  db.sessions = [session('failed')]
  db.messages = [msg('m1', 'person', 'Compare the rents'), msg('m2', 'agent', 'Not finished.')]
  renderWithApp(<WorkPage />, { at: '/work/w1', path: '/work/:id' })
  await screen.findByRole('button', { name: 'Copy the answer' })
  expect(screen.queryByRole('link', { name: 'Repeat this' })).not.toBeInTheDocument()
})
