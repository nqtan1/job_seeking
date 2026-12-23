import { createEvent, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { DaybookShell } from '@/app/DaybookShell'
import { DaybookToday } from '@/features/today/Daybook'
import { pathOf, type TodayItem } from '@/features/today/lib'
import { quietApp, renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
const reply = vi.hoisted(() => ({ stream: vi.fn() }))
vi.mock('@/features/coach/api', async (original) => ({
  ...(await original<object>()),
  streamMessage: reply.stream,
}))

const W = '00000000-0000-4000-8000-00000000000'
const item = (kind: TodayItem['kind'], title: string, link: TodayItem['link'], more = {}) => ({
  kind,
  title,
  detail: '',
  at: new Date(Date.now() - 36e5).toISOString(),
  link,
  ...more,
})
const NEEDS = [
  item(
    'flow_review',
    'Weekly digest',
    {
      route: 'flow_run',
      ids: { flow_id: 'f1', run_id: `${W}2`, node_id: 'n7' },
    },
    { expires_at: new Date(Date.now() + 2.5 * 864e5).toISOString() },
  ),
  item('session_review', 'Lease reply', {
    route: 'work',
    ids: { work_id: `${W}1`, session_id: `${W}3`, step_id: `${W}4` },
  }),
]
const BRIEF = {
  needs_you: NEEDS,
  running: [
    item('work_running', 'Long-context methods', { route: 'work', ids: { work_id: `${W}1` } }),
  ],
  results: [item('result', 'EU AI Act summary', { route: 'result', ids: { result_id: `${W}5` } })],
  calendar: [
    item(
      'calendar_block',
      'Deep work',
      { route: 'calendar', ids: { block_id: `${W}6` } },
      {
        ends_at: new Date().toISOString(),
      },
    ),
  ],
}

const EVENTS = [
  {
    id: 'e1',
    title: 'Deep work',
    source: 'google',
    status: 'busy',
    starts_at: new Date().toISOString(),
    ends_at: new Date(Date.now() + 6e4).toISOString(),
  },
]

let today: { data?: unknown; error?: unknown }
let apps: object[]
let todos: object[]
beforeEach(() => {
  vi.clearAllMocks()
  today = { data: BRIEF }
  apps = []
  todos = []
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/applications') return { data: apps }
    if (url === '/api/v1/jobs') return { data: [] }
    if (url === '/api/v1/todos') return { data: todos }
    return url === '/api/v1/calendar' ? { data: { connected: true, items: EVENTS } } : today
  })
})

test('every kind of line opens exactly its thing', () => {
  const cases: [TodayItem['link'], string][] = [
    [NEEDS[1].link, `/work/${W}1?session=${W}3&step=${W}4`],
    [{ route: 'work', ids: { work_id: `${W}1` } }, `/work/${W}1`],
    [NEEDS[0].link, `/automate?flow=f1&run=${W}2&step=n7`],
    [BRIEF.results[0].link, `/automations/runs/${W}5`],
    [BRIEF.calendar[0].link, '/'],
  ]
  for (const [link, path] of cases) expect(pathOf(link)).toBe(path)
})

test('the board: needs you first by expiry, lines are links, the agenda turns to the week in place', async () => {
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  const needs = await screen.findByRole('region', { name: /Needs you/ })
  const links = within(needs).getAllByRole('link')
  expect(links.map((a) => a.getAttribute('href'))).toEqual([
    `/automate?flow=f1&run=${W}2&step=n7`,
    `/work/${W}1?session=${W}3&step=${W}4`,
  ])
  expect(links[0]).toHaveTextContent('expires in 3 days')
  expect(links[1]).not.toHaveTextContent('expires')
  expect(screen.getByRole('link', { name: /EU AI Act summary/ })).toBeInTheDocument()
  const agenda = within(screen.getByRole('region', { name: 'Calendar' }))
  expect(await agenda.findByText('Deep work')).toBeInTheDocument()
  await userEvent.click(agenda.getByRole('button', { name: 'Week' }))
  expect(agenda.getAllByRole('heading', { level: 3 })).toHaveLength(7)
  expect(agenda.getByText('Deep work')).toBeInTheDocument()
  expect(needs).toBeInTheDocument() // still the same page
})

test('right click on a result opens it, or deletes its run after asking; a refusal is said', async () => {
  const open = async () => {
    fireEvent.contextMenu(await screen.findByRole('link', { name: /EU AI Act summary/ }))
    return within(screen.getByRole('menu'))
  }
  renderWithApp(
    <>
      <DaybookToday />
      <WorkPath />
    </>,
    { at: '/', path: '*' },
  )
  mocks.DELETE.mockResolvedValueOnce({ error: { code: 'run_live', detail: 'Still going.' } })
  await userEvent.click((await open()).getByRole('menuitem', { name: 'Delete' }))
  expect(mocks.DELETE).not.toHaveBeenCalled() // the first click only asks
  await userEvent.click(screen.getByRole('menuitem', { name: /Confirm: delete/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Still going.')

  mocks.DELETE.mockResolvedValueOnce({ response: { status: 204 } })
  await userEvent.click((await open()).getByRole('menuitem', { name: 'Delete' }))
  today = { data: { ...BRIEF, results: [] } }
  await userEvent.click(screen.getByRole('menuitem', { name: /Confirm: delete/ }))
  expect(await screen.findByText('No result came in this week.')).toBeInTheDocument()
  expect(mocks.DELETE).toHaveBeenLastCalledWith('/api/v1/flow-runs/{run_id}', {
    params: { path: { run_id: `${W}5` } },
  })
})

test('the "..." button of a result has the same menu, and Open goes to the result', async () => {
  renderWithApp(
    <>
      <DaybookToday />
      <WorkPath />
    </>,
    { at: '/', path: '*' },
  )
  await userEvent.click(await screen.findByRole('button', { name: 'More actions' })) // results only
  await userEvent.click(screen.getByRole('menuitem', { name: 'Open' }))
  expect(await screen.findByText(`at /automations/runs/${W}5`)).toBeInTheDocument()
})

test('the job search block: due things with their next step, saved offers, hidden without a tracker', async () => {
  const soon = new Date(Date.now() + 1.5 * 864e5).toISOString()
  apps = [
    quietApp,
    { ...quietApp, id: 'a2', company_name: 'Soon', status: 'interview', interview_at: soon },
    { ...quietApp, id: 'a3', status: 'to_apply' },
  ]
  const { unmount } = renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  const todo = within(await screen.findByRole('region', { name: /Job search: to do/ }))
  expect(todo.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Interview at Soon in 2 daysPrepare',
    'Acme: no reply after 8 daysDraft a follow-up',
  ])
  expect(todo.getByText(/Saved, not applied yet: 1/)).toBeInTheDocument()
  unmount()

  apps = []
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  await screen.findByRole('region', { name: /Needs you/ })
  expect(screen.queryByRole('region', { name: /Job search/ })).not.toBeInTheDocument()
})

test('the checklist: taken with + or dragged, once; a tick shows at once and a refusal undoes it', async () => {
  apps = [quietApp]
  const row = (id: string, more = {}) => ({
    id,
    title: id,
    link: null,
    source: null,
    done_at: null,
    ...more,
  })
  const yesterday = new Date(Date.now() - 30 * 36e5).toISOString()
  todos = [row('Buy stamps'), row('Old', { done_at: yesterday })]
  mocks.POST.mockImplementation(async (_url: string, { body }: { body: { title: string } }) => {
    todos = [...todos, row(body.title, body)]
    return { data: todos.at(-1) }
  })
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  const list = within(await screen.findByRole('region', { name: /My list/ }))
  await list.findByText('Buy stamps')
  expect(list.queryByText('Old')).not.toBeInTheDocument() // done on another day

  // the + of a review, then a follow-up dropped on the list
  await userEvent.click(screen.getByRole('button', { name: 'Add to my list: Review: Lease reply' }))
  expect(await list.findByRole('link', { name: 'Review: Lease reply' })).toHaveAttribute(
    'href',
    `/work/${W}1?session=${W}3&step=${W}4`,
  )
  expect(
    screen.queryByRole('button', { name: 'Add to my list: Review: Lease reply' }),
  ).not.toBeInTheDocument()
  const data: Record<string, string> = {}
  const dataTransfer = {
    setData: (k: string, v: string) => (data[k] = v),
    getData: (k: string) => data[k] ?? '',
    get types() {
      return Object.keys(data)
    },
  }
  const target = screen.getByRole('region', { name: /My list/ })
  const strange = createEvent.dragOver(target, { dataTransfer })
  fireEvent(target, strange)
  expect(strange.defaultPrevented).toBe(false) // only our own lines may be dropped
  fireEvent.dragStart(screen.getByText(/Acme: no reply/).closest('li')!, { dataTransfer })
  fireEvent.dragOver(target, { dataTransfer })
  fireEvent.drop(target, { dataTransfer })
  expect(await list.findByRole('link', { name: 'Follow up with Acme' })).toBeInTheDocument()

  const box = list.getByRole('checkbox', { name: 'Done: Buy stamps' })
  mocks.PATCH.mockResolvedValueOnce({ error: { code: 'x', detail: 'Not saved.' } })
  await userEvent.click(box)
  expect(await screen.findByRole('alert')).toHaveTextContent('Not saved.') // over the page, not in the block
  await waitFor(() => expect(box).not.toBeChecked())

  mocks.PATCH.mockImplementation(async () => {
    todos = todos.map((r) => ({ ...r, done_at: new Date().toISOString() }))
    return { response: { status: 204 } }
  })
  fireEvent.click(box)
  expect(box).toBeChecked() // in the same moment: never drawn unticked in between
  await waitFor(() => expect(list.getByRole('status')).toHaveTextContent('All done. Well done!'))
})

test('loading, empty and error states', async () => {
  today = { data: { needs_you: [], running: [], results: [], calendar: [] } }
  const { unmount } = renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  expect(screen.getByRole('status', { name: /Loading/ })).toBeInTheDocument() // the skeleton while it loads
  expect(await screen.findByText('Nothing waits for you.')).toBeInTheDocument()
  expect(screen.getByText('Nothing is running.')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Calendar' })).toBeInTheDocument()
  unmount()

  today = { error: { title: 'Server down', status: 500 } }
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  expect(await screen.findByRole('alert')).toHaveTextContent(/Server down|went wrong/i)
})

test('the chat column takes the cursor from ?ask=1, answers in place, and "New chat" empties it', async () => {
  const board = mocks.GET.getMockImplementation()!
  const stored = [
    { id: 'm1', role: 'user', content: 'Plan my week', meta: null },
    { id: 'm2', role: 'assistant', content: 'Start with Acme.', meta: null },
  ]
  mocks.GET.mockImplementation(async (url: string) => {
    if (url.endsWith('/messages')) return { data: stored }
    if (url.endsWith('/{conversation_id}')) return { data: { id: 'c1', job_id: null } }
    return board(url)
  })
  mocks.POST.mockResolvedValue({ data: { id: 'c1' } })
  reply.stream.mockImplementation(async (_id, _text, onEvent) => {
    onEvent('token', { text: 'Start with Acme.' })
    onEvent('done', { message_id: 'm2' })
  })
  renderWithApp(
    <>
      <DaybookToday />
      <WorkPath />
    </>,
    { at: '/?ask=1', path: '*' },
  )
  const chat = within(await screen.findByRole('region', { name: 'Ask the Assistant' }))
  const box = chat.getByRole('textbox')
  expect(box).toHaveFocus()
  await userEvent.type(box, 'Plan my week{Enter}')
  expect(await chat.findByText('Start with Acme.', { selector: 'p:not([role])' })).toBeVisible()
  expect(reply.stream.mock.lastCall?.slice(0, 2)).toEqual(['c1', 'Plan my week'])
  expect(screen.getByText('at /')).toBeInTheDocument() // still on Today
  expect(await chat.findByRole('link', { name: 'Open the full chat' })).toHaveAttribute(
    'href',
    '/chat/c1',
  )
  await userEvent.click(chat.getByRole('button', { name: 'New chat' }))
  expect(chat.queryByText('Plan my week')).not.toBeInTheDocument()
})

function WorkPath() {
  return <p>at {useLocation().pathname}</p>
}

test('the masthead counts every review that needs you, a session one too', async () => {
  const me = { data: { user: { display_name: 'Ada N' }, language: 'en' } }
  const brief = { data: { ...BRIEF, needs_you: [NEEDS[1]] } } // one session review, no flow review
  mocks.GET.mockImplementation(async (url: string) => (url === '/api/v1/today' ? brief : me))
  renderWithApp(<DaybookShell />, { at: '/', path: '/' })
  expect(await screen.findByRole('link', { name: 'Inbox · 1 need you' })).toHaveAttribute(
    'href',
    '/inbox',
  )
})

const FLOW = '00000000-0000-4000-8000-0000000000f1'
const run = (id: string, status: string, more = {}) => ({
  id,
  flow_id: FLOW,
  status,
  created_at: new Date(Date.now() - 72e5).toISOString(),
  finished_at: status === 'done' ? new Date(Date.now() - 72e5).toISOString() : null,
  wake_at: null,
  ...more,
})
/** The app with one flow, "Small models", whose last good run found one paper. */
function withFlow(me: { today_blocks: object[] | null }, runs: object[], schedules: object[]) {
  const board = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/me') return { data: { helpers_enabled: true, ...me } }
    if (url === '/api/v1/flows') return { data: [{ id: FLOW, name: 'Small models' }] }
    if (url === '/api/v1/flows/{flow_id}/runs') return { data: runs }
    if (url === '/api/v1/flows/{flow_id}/schedules') return { data: schedules }
    if (url === '/api/v1/flow-runs/{run_id}')
      return {
        data: {
          ...run('r1', 'done'),
          inputs: {},
          handoffs: [],
          result: { report: '**Tiny but mighty**, 20 December' },
          steps: [{ status: 'done', output: { sources: 'Tiny paper: https://example.org/p' } }],
        },
      }
    return board(url)
  })
}

test('Customize: move, rename, take away and add a flow; Done saves the page to the account', async () => {
  const me: { today_blocks: object[] | null } = { today_blocks: null }
  withFlow(me, [], [])
  mocks.PATCH.mockImplementation(async (_u: string, o: { body: typeof me }) => {
    me.today_blocks = o.body.today_blocks
    return { response: { status: 204 } }
  })
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  await screen.findByRole('region', { name: /Needs you/ })
  await userEvent.click(screen.getByRole('button', { name: 'Customize' }))
  const right = within(await screen.findByRole('region', { name: 'Right column' }))
  expect(right.queryByRole('button', { name: 'Take away: Needs you' })).not.toBeInTheDocument()
  await userEvent.click(right.getByRole('button', { name: 'Take away: Job search: to do' }))
  await userEvent.click(right.getByRole('button', { name: 'Move up: Results' }))
  await userEvent.click(right.getByRole('button', { name: 'Move to the left column: In progress' }))
  await userEvent.type(right.getByRole('textbox', { name: 'Name of the block Results' }), 'News')
  const left = within(screen.getByRole('region', { name: 'Left column' }))
  await userEvent.click(left.getByRole('button', { name: 'Take away: My list' }))
  await userEvent.click(left.getByRole('button', { name: 'Add a block' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Add: Small models' }))
  expect(mocks.PATCH).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Done' }))

  expect(await screen.findByRole('region', { name: /^News/ })).toBeInTheDocument()
  expect(screen.queryByTitle(/list/i)).not.toBeInTheDocument() // no + to a list that is not there
  const saved = me.today_blocks as {
    kind: string
    column: string
    title?: string
    flow_id?: string
  }[]
  expect(saved.map((b) => [b.column, b.kind, b.title ?? b.flow_id ?? ''])).toEqual([
    ['left', 'calendar', ''],
    ['right', 'needs', ''],
    ['right', 'results', 'News'],
    ['left', 'running', ''],
    ['left', 'flow', FLOW],
  ])

  await userEvent.click(screen.getByRole('button', { name: 'Customize' }))
  await userEvent.click(await screen.findByRole('button', { name: 'Back to the standard page' }))
  expect(await screen.findByRole('region', { name: /^Results/ })).toBeInTheDocument()
  expect(me.today_blocks).toBeNull()
  expect(screen.getByRole('region', { name: /^My list/ })).toBeInTheDocument()
  expect(screen.getAllByTitle(/list/i).length).toBeGreaterThan(0)
})

test('a flow block shows the last good answer with its sources, says a failure, and runs again', async () => {
  const blocks = [
    { kind: 'needs', column: 'right' },
    { kind: 'flow', column: 'left', flow_id: FLOW, title: 'Papers' },
    { kind: 'flow', column: 'left', flow_id: `${W}9` },
  ]
  const schedule = {
    enabled: true,
    inputs: { topic: 'small models' },
    job_id: null,
    next_run_at: new Date(Date.now() + 864e5).toISOString(),
  }
  withFlow({ today_blocks: blocks }, [run('r2', 'failed'), run('r1', 'done')], [schedule])
  mocks.POST.mockResolvedValue({ data: run('r3', 'queued') })
  renderWithApp(<DaybookToday />, { at: '/', path: '/' })
  const block = within(await screen.findByRole('region', { name: 'Papers' }))
  expect(await block.findByText('Tiny but mighty')).toBeInTheDocument()
  expect(block.getByRole('link', { name: 'Tiny paper' })).toHaveAttribute(
    'href',
    'https://example.org/p',
  )
  expect(block.getByRole('link', { name: /last run failed/ })).toHaveAttribute(
    'href',
    '/automations/runs/r2',
  )
  expect(block.getByRole('link', { name: /^next: / })).toBeInTheDocument()
  expect(screen.getByText('This flow is no longer there.')).toBeInTheDocument()
  expect(mocks.POST).not.toHaveBeenCalled() // opening Today runs nothing
  await userEvent.click(block.getByRole('button', { name: 'Run now: Papers' }))
  expect(mocks.POST).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/flows/{flow_id}/runs',
    expect.objectContaining({ body: { inputs: schedule.inputs, job_id: null } }),
  )
})
