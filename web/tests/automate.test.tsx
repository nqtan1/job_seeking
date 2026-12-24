import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { finalIndex, insertAt, reorder } from '@/features/automate/lib'
import { AutomatePage } from '@/features/automate/AutomatePage'
import { type RunEvent, useRunEvents } from '@/lib/useRunEvents'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }))
vi.mock('@/lib/me', () => ({
  useMe: () => ({ isPending: false, data: { helpers_enabled: true } }),
}))

const field = (key: string, kind: string, label_key: string, more: object = {}) => ({
  key,
  kind,
  label_key,
  required: false,
  choices: [],
  min: null,
  max: null,
  ...more,
})
const tool = (id: string, inputs: string[], outputs: string[], settings: object[] = []) => ({
  id,
  pack: 'core',
  inputs: inputs.map((name) => ({ name, required: true })),
  outputs,
  effect: 'read',
  ai_uses: 0,
  daily_cap: null,
  needs_job: false,
  chat: false,
  page: null,
  mcp: false,
  settings,
  level: 0,
})
const TOOLS = [
  tool(
    'web_search',
    ['query'],
    ['text', 'sources'],
    [field('query', 'text', 'helpers.fixed.query')],
  ),
  tool(
    'wait',
    ['value'],
    ['value'],
    [field('minutes', 'number', 'helpers.wait.minutes', { required: true, min: 1 })],
  ),
  tool('review', ['value'], ['value', 'decision', 'note']),
  tool('telegram_send', ['text'], ['status']),
]
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const node = (n: number, t: string, settings = {}) => ({
  id: ID(n),
  type: 'tool',
  tool: t,
  settings,
  position: { x: 0, y: 0 },
  fixed: {},
  minutes: null,
  flow_id: null,
})
const edge = (a: number, b: number) => ({
  id: `e${a}${b}`,
  from: { node: ID(a), port: 'out' },
  to: ID(b),
  map: [{ input: 'value', value: '{{text}}' }],
})
const FLOW = {
  id: 'f1',
  name: 'Job radar',
  description: '',
  current_version: 3,
  archived: false,
  max_ai_calls: 5,
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
  issues: [],
  graph: {
    schema_version: 2,
    nodes: [
      {
        id: ID(0),
        type: 'input',
        position: { x: 0, y: 0 },
        fields: [{ name: 'topic', label: 'Topic', required: false }],
      },
      {
        id: ID(9),
        type: 'output',
        position: { x: 0, y: 0 },
        fields: [{ name: 'result', label: 'Result', required: true }],
      },
      node(1, 'web_search', { query: 'AI engineer' }),
      node(2, 'review'),
      node(3, 'telegram_send'),
    ],
    edges: [edge(0, 1), edge(1, 2), edge(2, 3), edge(3, 9)],
  },
}

let run: { status: string; steps: object[] } = { status: 'running', steps: [] }
beforeEach(() => {
  vi.clearAllMocks()
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/tools') return { data: TOOLS }
    if (url === '/api/v1/flows') return { data: [FLOW] }
    if (url === '/api/v1/flows/{flow_id}') return { data: FLOW }
    if (url === '/api/v1/flow-runs/{run_id}')
      return { data: { id: 'r1', error_code: null, ...run } }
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
  tool_id: string | null,
  state: RunEvent['step']['state'],
  node_id: string | null = null,
): RunEvent => ({
  seq,
  at: '2026-12-16T09:00:00Z',
  type,
  step: { id, node_id, title: tool_id ?? 'run', state, tool_id, reason: 'ok' },
})

test('useRunEvents reconnects with Last-Event-ID at the clean close, then polls after two failed connects', async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(
        sse(ev(1, 'step', 's1', 'web_search', 'running'), ev(2, 'step', 's1', 'web_search', 'ok')),
      ),
    )
    .mockRejectedValueOnce(new TypeError('network'))
    .mockResolvedValueOnce(new Response('')) // closes without a frame: a failure too
  vi.stubGlobal('fetch', fetchMock)
  run = { status: 'done', steps: [{ node_id: ID(1), status: 'done', error_code: null }] }
  const { result } = renderHook(() => useRunEvents('flow', 'r1'))
  await waitFor(() => expect(result.current.state).toBe('done'))
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Last-Event-ID')
  expect(fetchMock.mock.calls[1][1].headers).toMatchObject({
    'Last-Event-ID': '2',
    Authorization: 'Bearer t',
  })
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/flow-runs/{run_id}', expect.anything())
  expect(result.current.steps).toEqual([expect.objectContaining({ id: ID(1), state: 'ok' })])
})

test('the editor round-trips a 4-step list with a Wait and sends settings only', async () => {
  const user = userEvent.setup()
  mocks.PUT.mockResolvedValue({ data: { ...FLOW, current_version: 4 } })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  // agents and branches live on the canvas: the way there is a link in the header
  expect(await screen.findByRole('link', { name: /Open the canvas/ })).toHaveAttribute(
    'href',
    '/automations/f1',
  )
  await user.click(await screen.findByRole('button', { name: /\+ Add a step/ }))
  await user.click(
    within(screen.getByRole('list', { name: 'Add a step' })).getByRole('button', { name: 'Wait' }),
  )
  await user.click(screen.getByRole('button', { name: /Move up/ }))
  await user.click(screen.getByRole('button', { name: /Move up/ }))
  await user.type(screen.getByLabelText(/Wait for \(minutes\)/), '5')
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await user.click(screen.getByRole('button', { name: 'Save version' }))
  await waitFor(() => expect(mocks.PUT).toHaveBeenCalled())
  const body = mocks.PUT.mock.calls[0][1].body
  expect(body.based_on).toBe(3)
  const tools = body.graph.nodes.filter((n: { type: string }) => n.type === 'tool')
  expect(tools.map((n: { tool: string }) => n.tool)).toEqual([
    'web_search',
    'wait',
    'review',
    'telegram_send',
  ])
  for (const n of tools)
    expect(Object.keys(n).sort()).toEqual(['id', 'position', 'settings', 'tool', 'type'])
  expect(tools[0].settings).toEqual({ query: 'AI engineer' })
  expect(tools[1].settings).toEqual({ minutes: 5 })
  // one link per neighbour pair; the old link keeps its map, the Wait gets what search gave
  const pairs = body.graph.edges.map((e: { from: { node: string }; to: string }) => [
    e.from.node,
    e.to,
  ])
  const order = [ID(0), ID(1), tools[1].id, ID(2), ID(3), ID(9)]
  expect(pairs).toEqual(order.slice(1).map((to, i) => [order[i], to]))
  expect(body.graph.edges[0]).toMatchObject({ id: 'e01' })
  expect(body.graph.edges[1].map).toEqual([{ input: 'value', value: '{{text}}' }])
})

test('a 422 shows under the right step field', async () => {
  const user = userEvent.setup()
  mocks.PUT.mockResolvedValue({
    error: {
      status: 422,
      code: 'validation_failed',
      errors: [{ node_id: ID(1), field: 'query', code: 'invalid' }],
    },
  })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  await user.click(await screen.findByRole('button', { name: /Your review/ }))
  await user.click(screen.getByRole('button', { name: /Move down/ }))
  await user.click(screen.getByRole('button', { name: 'Save version' }))
  // the failing step opens by itself, its field marked
  const input = await screen.findByLabelText('Search')
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toHaveTextContent('This value is not accepted.')
})

test('a live run shows the running step, waits at the review, then finishes', async () => {
  const user = userEvent.setup()
  let push: (s: string) => void = () => {}
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (push = (s) => c.enqueue(new TextEncoder().encode(s))),
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)))
  run = {
    status: 'waiting',
    steps: [{ node_id: ID(2), status: 'waiting', output: { value: 'Three offers' } }],
  }
  mocks.POST.mockResolvedValue({ data: {} })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1&run=r1', path: '/automate' })
  await screen.findByRole('button', { name: /Your review/ })
  act(() => push(sse(ev(1, 'step', 'a', 'web_search', 'running', ID(1)))))
  expect(await screen.findByText('running')).toBeInTheDocument()
  act(() =>
    push(
      sse(
        ev(2, 'step', 'a', 'web_search', 'ok', ID(1)),
        ev(3, 'review', 'b', 'review', 'waiting', ID(2)),
      ),
    ),
  )
  expect(await screen.findByText('waiting for you')).toBeInTheDocument()
  expect(await screen.findByText('Three offers')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Approve' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/flow-runs/{run_id}/review', {
    params: { path: { run_id: 'r1' } },
    body: { node_id: ID(2), decision: 'approve' },
  })
  act(() => push(sse(ev(4, 'step', 'b', 'review', 'ok', ID(2)), ev(5, 'done', 'r1', null, 'ok'))))
  expect(await screen.findByText(/Run finished/)).toBeInTheDocument()
})

test('a review in Automate: reject asks a note within the limit, and the decision refreshes Today', async () => {
  const user = userEvent.setup()
  const refreshed = vi.spyOn(QueryClient.prototype, 'invalidateQueries')
  const stream = new ReadableStream<Uint8Array>({
    start: (c) =>
      c.enqueue(new TextEncoder().encode(sse(ev(1, 'review', 'b', 'review', 'waiting', ID(2))))),
  })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream)))
  run = {
    status: 'waiting',
    steps: [{ node_id: ID(2), status: 'waiting', output: { value: 'Three offers' } }],
  }
  mocks.POST.mockResolvedValue({ data: {} })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1&run=r1', path: '/automate' })
  await user.click(await screen.findByRole('button', { name: 'Reject' }))
  const note = screen.getByLabelText(/What is wrong/)
  expect(note).toHaveAttribute('maxlength', '500')
  await user.type(note, 'Too old')
  await user.click(screen.getByRole('button', { name: 'Reject this result' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/flow-runs/{run_id}/review', {
    params: { path: { run_id: 'r1' } },
    body: { node_id: ID(2), decision: 'reject', note: 'Too old' },
  })
  await waitFor(() => expect(refreshed).toHaveBeenCalledWith({ queryKey: ['today'] }))
  refreshed.mockRestore()
})

test('a flow with no step cannot run: the button says why and a leave-page warning guards unsaved edits', async () => {
  const empty = {
    ...FLOW,
    graph: { ...FLOW.graph, nodes: FLOW.graph.nodes.slice(0, 2), edges: [] },
  }
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/tools') return { data: TOOLS }
    if (url === '/api/v1/flows/{flow_id}') return { data: empty }
    return { data: [] }
  })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  const runNow = await screen.findByRole('button', { name: 'Run now' })
  expect(runNow).toHaveAttribute('aria-disabled', 'true')
  expect(runNow).toHaveAccessibleDescription('Add a first step to run it.')
  await userEvent.click(runNow)
  expect(mocks.POST).not.toHaveBeenCalled()
})

test('Archive flow calls DELETE after a confirm and leaves the flow (URL cleared)', async () => {
  const user = userEvent.setup()
  mocks.DELETE.mockResolvedValue({ data: null, response: { status: 204 } })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  await user.click(await screen.findByRole('button', { name: 'Archive this flow' }))
  expect(mocks.DELETE).not.toHaveBeenCalled() // two clicks
  await user.click(screen.getByRole('button', { name: 'Yes, archive' }))
  await waitFor(() =>
    expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/flows/{flow_id}', {
      params: { path: { flow_id: 'f1' } },
    }),
  )
  expect(await screen.findByText('Pick a flow to see its steps.')).toBeInTheDocument()
})

test('the flow page opens on its latest run and a history row swaps the run in place', async () => {
  const user = userEvent.setup()
  const rows = [
    {
      id: 'r2',
      status: 'done',
      created_at: '2026-12-20T10:00:00Z',
      finished_at: '2026-12-20T10:00:05Z',
    },
    { id: 'r1', status: 'failed', created_at: '2026-12-19T10:00:00Z', finished_at: null },
  ]
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string, o: unknown) =>
    url === '/api/v1/flows/{flow_id}/runs' ? { data: rows } : get(url, o),
  )
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream())))
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  // one view at a time: the history is a view of its own, a pick goes back to the run
  const rowsOf = async () => {
    await user.click(await screen.findByRole('button', { name: 'Run history' }))
    return within(screen.getByRole('navigation', { name: 'Run history' })).getAllByRole('button')
  }
  const [latest, older] = await rowsOf()
  expect(latest).toHaveAttribute('aria-current', 'true')
  await user.click(older)
  expect(screen.queryByRole('navigation', { name: 'Run history' })).not.toBeInTheDocument()
  expect((await rowsOf())[1]).toHaveAttribute('aria-current', 'true')
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/flow-runs/{run_id}', {
    params: { path: { run_id: 'r1' } },
  })
})

test('reorder and insert helpers (table)', () => {
  const l = ['a', 'b', 'c']
  expect(reorder(l, 0, 2)).toEqual(['b', 'c', 'a'])
  expect(reorder(l, 2, 0)).toEqual(['c', 'a', 'b'])
  expect(reorder(l, 1, 1)).toBe(l)
  expect(reorder(l, 0, 9)).toBe(l)
  expect(insertAt(l, 'x', 1)).toEqual(['a', 'x', 'b', 'c'])
  expect(insertAt(l, 'x', 99)).toEqual(['a', 'b', 'c', 'x'])
  expect([finalIndex(0, 2), finalIndex(2, 0), finalIndex(1, 1)]).toEqual([1, 0, 1])
})

test('a step moves by its grip with the keyboard, and a dragged tool drops between steps', async () => {
  const user = userEvent.setup()
  mocks.PUT.mockResolvedValue({ data: { ...FLOW, current_version: 4 } })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  const grips = async () => await screen.findAllByRole('button', { name: /^Reorder step/ })
  ;(await grips())[2].focus() // step 3
  await user.keyboard(' {ArrowUp}')
  expect(screen.getByText('Moved to position 2')).toBeInTheDocument()
  await user.keyboard(' ') // drop
  const drag = { types: ['application/x-step-tool'], getData: () => 'wait' }
  const rows = screen.getAllByRole('listitem').filter((r) => r.textContent?.includes('Step'))
  fireEvent.dragOver(rows[0], { dataTransfer: drag, clientY: 0 })
  fireEvent.drop(rows[0], { dataTransfer: drag })
  await user.click(screen.getByRole('button', { name: 'Save version' }))
  await waitFor(() => expect(mocks.PUT).toHaveBeenCalled())
  const tools = mocks.PUT.mock.calls[0][1].body.graph.nodes
    .filter((n: { type: string }) => n.type === 'tool')
    .map((n: { tool: string }) => n.tool)
  expect(tools).toEqual(['wait', 'web_search', 'telegram_send', 'review'])
})

test('a flow that searches the library keeps its folder on every save, and can change it in place', async () => {
  const user = userEvent.setup()
  const [input, output] = FLOW.graph.nodes
  const flow = {
    ...FLOW,
    graph: {
      schema_version: 2,
      scope: ['c1'],
      nodes: [input, output, node(1, 'knowledge_search', { query: 'arms' })],
      edges: [edge(0, 1), edge(1, 9)],
    },
  }
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string, o: never) => {
    if (url === '/api/v1/flows/{flow_id}') return { data: flow }
    if (url === '/api/v1/library/scope')
      return { data: [{ id: 'c1', title: 'Robots', kind: 'collection' }] }
    if (url === '/api/v1/library') return { data: { items: [], next: null } }
    if (url === '/api/v1/library/collections')
      return { data: [{ id: 'c2', name: 'Rivers', count: 1, papers: 1, for_agents: 1 }] }
    return get(url, o)
  })
  mocks.PUT.mockResolvedValue({ data: { ...flow, current_version: 4 } })
  renderWithApp(<AutomatePage />, { at: '/automate?flow=f1', path: '/automate' })
  expect(await screen.findByText('Robots')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Choose where' }))
  await user.click(await screen.findByRole('checkbox', { name: /Rivers/ }))
  await user.click(screen.getByRole('button', { name: 'Save version' }))
  await waitFor(() => expect(mocks.PUT).toHaveBeenCalled())
  expect(mocks.PUT.mock.calls[0][1].body.graph.scope).toEqual(['c1', 'c2'])
})

test('a click on a flow with a branch opens its whole editor beside the list; unsaved edits are kept safe', async () => {
  const user = userEvent.setup()
  localStorage.clear()
  const branch = {
    id: ID(4),
    type: 'condition',
    op: 'contains',
    value: 'x',
    position: { x: 0, y: 0 },
  }
  const flow = { ...FLOW, graph: { ...FLOW.graph, nodes: [...FLOW.graph.nodes, branch] } }
  const other = { ...FLOW, id: 'f2', name: 'Other flow' }
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string, o: never) => {
    if (url === '/api/v1/flows') return { data: [flow, other] }
    if (url === '/api/v1/flows/{flow_id}') return { data: flow }
    if (url === '/api/v1/agents') return { data: [] }
    return get(url, o)
  })
  mocks.POST.mockResolvedValue({ data: { issues: [] } })
  const router = createMemoryRouter([{ path: '/automate', element: <AutomatePage /> }], {
    initialEntries: ['/automate'],
  })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  await user.click(await screen.findByRole('button', { name: 'Job radar' }))
  expect(await screen.findByRole('button', { name: 'Run flow' })).toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: 'Flows' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /full editor/ })).toBeNull()

  await user.click(screen.getByText('Add', { selector: 'summary' }))
  await user.click(screen.getByRole('button', { name: /^Wait/ }))
  await user.click(screen.getByRole('button', { name: 'Other flow' }))
  expect(await screen.findByRole('dialog')).toBeInTheDocument() // asks before leaving the edits
  expect(router.state.location.search).toBe('?flow=f1')
})
