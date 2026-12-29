import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { useChatTurn } from '@/features/coach/turn'
import userEvent from '@testing-library/user-event'
import { ChatPage } from '@/features/coach/ChatPage'
import {
  createConversation,
  decideAction,
  fetchMessages,
  stopTurn,
  streamMessage,
} from '@/features/coach/api'
import { saveLiveActions } from '@/features/coach/actions'
import { ActionCards } from '@/features/coach/ActionCard'
import { replyTo } from '@/features/coach/lib'
import { MAX_FILES, MAX_FILE_BYTES } from '@/features/coach/files'
import { askCoachUrl, askLibraryUrl } from '@/features/coach/link'
import { renderWithApp } from './utils'

const files = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: files }))
vi.mock('@/components/reader/PdfPages', () => ({
  PdfView: (p: { url: string; title: string }) => <p>{`${p.title} drawn from ${p.url}`}</p>,
}))
const mocks = vi.hoisted(() => ({
  profile: { data: { id: 'p' } as unknown, isPending: false },
  finish: () => {},
  messages: undefined as unknown,
}))
vi.mock('@/features/candidate/api', () => ({ useProfile: () => mocks.profile }))
vi.mock('@/features/job-search/api', () => ({
  useJobs: () => ({
    data: [{ id: 'j1', data: { title: 'AI Engineer', company: { name: 'Acme' } } }],
  }),
}))
vi.mock('@/features/helpers/api', () => ({
  useAgents: () => ({
    data: [
      {
        id: 'a1',
        name: 'Mira',
        avatar: { seed: 'a1', body: 0, palette: 0, eyes: 0, accessory: 0 },
      },
    ],
  }),
  useFlows: () => ({ data: [{ id: 'f1', name: 'City desk', archived: false }] }),
  useFlow: (id?: string) => ({
    data: id && {
      name: 'City desk',
      description: 'Facts about cities',
      graph: { nodes: [{ type: 'agent', agent_id: 'a1', reviewer_id: null }] },
    },
  }),
  useAgent: (id?: string) => ({
    data: id && {
      name: 'Mira',
      avatar: { seed: 'a1', body: 0, palette: 0, eyes: 0, accessory: 0 },
      spec: { tools: ['web_search'] },
    },
  }),
}))
vi.mock('@/features/coach/api', () => ({
  useChats: () => ({
    data: [{ id: 'c9', title: 'Older chat', job_id: null, updated_at: '2026-01-01T00:00:00Z' }],
  }),
  useConversation: () => ({ data: undefined }),
  useDeleteConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useSetFocus: () => ({ mutate: vi.fn(), isPending: false }),
  useMessages: () => ({ data: mocks.messages, isLoading: false, isPending: true }),
  fetchMessages: vi.fn(),
  stopTurn: vi.fn(async () => false),
  createConversation: vi.fn(async () => ({ id: 'c1' })),
  regenerateReply: vi.fn(),
  useRateAnswer: () => ({ mutate: vi.fn(), isPending: false }),
  decideAction: vi.fn(async (_c: string, _a: string, d: string) => ({
    status: d === 'confirm' ? 'done' : 'cancelled',
    code: null,
  })),
  streamMessage: vi.fn(
    async (
      _id: string,
      _text: string,
      onEvent: (n: string, d: Record<string, unknown>) => void,
    ) => {
      onEvent('context', { job: { title: 'AI Engineer', chars: 1134, truncated: false } })
      onEvent('step', { id: '1.0', tool: 'get_job', label: 'Reading the job', status: 'done' })
      onEvent('thought', { text: 'They want a CV review; ' })
      onEvent('thought', { text: 'I read the job first.' })
      onEvent('usage', { input: 1200, output: 340, thinking: 210 })
      onEvent('token', { text: 'Hello **' })
      onEvent('token', { text: 'there**' })
      onEvent('notice', { code: 'web_unavailable' })
      await new Promise<void>((resolve) => (mocks.finish = resolve))
    },
  ),
}))

test('without a CV the chat still works, with a hint to add one', () => {
  mocks.profile = { data: null, isPending: false }
  renderWithApp(<ChatPage />, { at: '/', path: '/' })
  expect(screen.getByRole('textbox', { name: /message/i })).toBeEnabled()
  expect(screen.getByRole('link', { name: 'Upload your CV' })).toHaveAttribute('href', '/profile')
})

test('a suggestion starts a conversation and streams the reply', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  renderWithApp(<ChatPage />, { at: '/', path: '/' })
  await userEvent.click(screen.getByRole('button', { name: 'Review my CV' }))
  expect(await screen.findByText('there', { selector: 'strong' })).toBeInTheDocument()
  expect(streamMessage).toHaveBeenCalledWith(
    'c1',
    expect.stringContaining('Review my CV'),
    expect.any(Function),
    expect.any(AbortSignal),
    [],
    undefined, // no model picked: the app chooses
    false,
    expect.any(String), // the turn's name
  )
  // what the coach did and what it had in context are visible, and degraded modes are said
  expect(screen.getByText('Reading the job')).toBeInTheDocument()
  // its reasoning and what the provider counted are shown, as in a "thinking" row
  expect(screen.getByText('They want a CV review; I read the job first.')).toBeInTheDocument()
  expect(screen.getByText(/1,200 read · 340 written \(210 of them thinking\)/)).toBeInTheDocument()
  expect(screen.getByText(/1,134 characters/)).toBeInTheDocument()
  expect(screen.getByText('Web research is unavailable with this model.')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument()
  mocks.finish()
})

test('the layout has a top bar, a conversation, a pinned message box; chats open in a drawer', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  renderWithApp(<ChatPage />, { at: '/', path: '/' })
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Assistant')
  expect(screen.getByRole('region', { name: 'Conversation' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'New chat' })).toHaveAttribute('href', '/chat')
  expect(
    screen.getAllByRole('button', { name: /^(Review my CV|Prepare|Which job|Write a)/ }),
  ).toHaveLength(4)
  await userEvent.click(screen.getByRole('button', { name: 'Chats' }))
  const drawer = await screen.findByRole('dialog', { name: 'Chats' })
  expect(within(drawer).getByRole('link', { name: /Older chat/ })).toHaveAttribute(
    'href',
    '/chat/c9',
  )
})

test('"Discuss this job" opens a chat focused on that job, the draft in the box', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  renderWithApp(<ChatPage />, { at: askCoachUrl('j1', 'Help me prepare'), path: '/chat' })
  expect(await screen.findByRole('button', { name: 'Job: AI Engineer · Acme' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: /message/i })).toHaveValue('Help me prepare')
  await userEvent.click(screen.getByRole('button', { name: 'Review my CV' }))
  expect(createConversation).toHaveBeenCalledWith({ job_id: 'j1', agent_id: null })
  mocks.finish()
})

test('"Ask" in the Library opens a chat that searches only what was chosen', async () => {
  renderWithApp(<ChatPage />, { at: askLibraryUrl(['c1', 'd5']), path: '/chat' })
  await userEvent.click(screen.getByRole('button', { name: 'Review my CV' }))
  expect(createConversation).toHaveBeenCalledWith({
    job_id: null,
    agent_id: null,
    scope: ['c1', 'd5'],
  })
  mocks.finish()
})

test('"Chat" on an agent card opens a chat with that agent', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  renderWithApp(<ChatPage />, { at: '/chat?agent=a1', path: '/chat' })
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Mira')
  await userEvent.click(screen.getByRole('button', { name: 'Review my CV' }))
  expect(createConversation).toHaveBeenLastCalledWith({ job_id: null, agent_id: 'a1' })
  mocks.finish()
})

test('the agent picker starts a chat with the chosen agent', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  renderWithApp(<ChatPage />, { at: '/chat', path: '/chat' })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agent' }), 'a1')
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Mira')
  await userEvent.click(screen.getByRole('button', { name: 'Review my CV' }))
  expect(createConversation).toHaveBeenLastCalledWith({ job_id: null, agent_id: 'a1' })
  mocks.finish()
})

test('a suggested action runs only on "Confirm", and "Cancel" drops it', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  const proposal = (id: string, summary: string, untrusted: boolean) => ({
    action_id: id,
    tool: 'add_to_tracker',
    summary,
    args: {},
    untrusted,
  })
  vi.mocked(streamMessage).mockImplementationOnce(async (_id, _text, onEvent) => {
    onEvent('proposal', proposal('a1', 'Add AI Engineer at Acme to your tracker', true))
    onEvent('proposal', proposal('a2', 'Add Data Analyst at Beta to your tracker', false))
    mocks.messages = [
      { id: 'u1', role: 'user', content: 'Save both jobs', meta: null },
      { id: 'm1', role: 'assistant', content: 'Confirm below.', meta: null },
    ]
    onEvent('done', { message_id: 'm1' })
  })
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  await userEvent.type(screen.getByRole('textbox', { name: /message/i }), 'Save both jobs{Enter}')

  const [first, second] = await screen.findAllByRole('region', { name: /^Suggested action/ })
  expect(first).toHaveAccessibleName('Suggested action Add AI Engineer at Acme to your tracker')
  expect(within(first).getByRole('note')).toHaveTextContent('Suggested from outside content')
  expect(within(second).queryByRole('note')).toBeNull()
  expect(decideAction).not.toHaveBeenCalled()

  await userEvent.click(within(first).getByRole('button', { name: 'Confirm' }))
  expect(await within(first).findByRole('status')).toHaveTextContent('Done')
  expect(within(first).queryByRole('button')).toBeNull()
  await userEvent.click(within(second).getByRole('button', { name: 'Cancel' }))
  expect(await within(second).findByText(/Cancelled/)).toBeInTheDocument()
  expect(decideAction).toHaveBeenCalledWith('c1', 'a1', 'confirm')
  expect(decideAction).toHaveBeenCalledWith('c1', 'a2', 'cancel')
  mocks.messages = undefined
})

test('after a reload the cards come back from meta.actions with their stored status', () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  const card = (id: string, status: string, tool: string, args = {}) => ({
    action_id: id,
    tool,
    summary: `Summary ${id}`,
    args,
    untrusted: false,
    status,
    code: status === 'failed' ? 'routine_not_found' : null,
  })
  mocks.messages = [
    {
      id: 'm1',
      role: 'assistant',
      content: 'Confirm below.',
      meta: {
        actions: [
          card('a1', 'pending', 'set_up_job_hunter', { query: 'data engineer', hour: '7' }),
          card('a2', 'failed', 'run_routine', { name: 'Morning' }),
          {
            ...card('a3', 'done', 'fit_check'),
            result: { score: '72', gaps: '- Kubernetes', analysis_id: 'x1' },
          },
          card('a4', 'pending', 'calendar_update_event', {
            colors: 'tomato | ev1',
            events:
              'blueberry | 2030-01-02 09:00–10:00 ↻ | Maths\ntomato | 2030-01-03 09:00–10:00 | Call | Acme',
          }),
        ],
      },
    },
  ]
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  const [hunter, run, fit, colors] = screen.getAllByRole('region', { name: /^Suggested action/ })
  // what a confirmed action gave back stays on its card; ids are not shown
  expect(fit).toHaveTextContent('Score72Gaps- Kubernetes')
  expect(fit).not.toHaveTextContent('x1')
  // every event under its new color, and no ids
  expect(colors).toHaveTextContent(
    'Blueberry (dark blue) (1)Maths 2030-01-02 09:00–10:00 · every time it repeats',
  )
  expect(colors).toHaveTextContent('Tomato (red) (1)Call | Acme')
  expect(colors).not.toHaveTextContent('ev1')
  expect(hunter).toHaveTextContent('Every day at 07:00 · fit ≥ 60/100')
  expect(hunter).toHaveTextContent('Searchdata engineer') // the details list, hour left to the line above
  expect(within(hunter).getByRole('button', { name: 'Confirm' })).toBeInTheDocument()
  expect(run).toHaveTextContent('No flow has that name.')
  expect(within(run).queryByRole('button')).toBeNull()
  mocks.messages = undefined
})

test('what the guardrail blocked or hid is said in its own box, the message still there', () => {
  const meta = { steps: [], citations: [], actions: [], degraded: ['blocked'], model: '' }
  mocks.messages = [
    { id: 'm1', role: 'user', content: 'Something awful', meta: null, created_at: '' },
    { id: 'm2', role: 'assistant', content: 'Nobody answered it.', meta, created_at: '' },
    { id: 'm3', role: 'user', content: 'My password is [PASSWORD]', meta: null, created_at: '' },
    {
      id: 'm4',
      role: 'assistant',
      content: 'How can I help?',
      meta: { ...meta, degraded: ['sensitive_hidden'], model: 'x' },
      created_at: '',
    },
  ] as never
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:id' })
  expect(screen.getByText('Something awful')).toBeVisible()
  const [blocked, hidden] = screen.getAllByText('Guardrail').map((e) => e.closest('[role=note]')!)
  expect(blocked).toHaveTextContent('Nobody answered it.')
  expect(hidden).toHaveTextContent('Sensitive data')
  expect(hidden).not.toHaveTextContent('How can I help?')
})

test('an inbox message renders as a row with its link, not a reply', () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  mocks.messages = [
    {
      id: 'm1',
      role: 'assistant',
      content: 'Morning hunt finished: 3 new matches.',
      meta: { inbox: { kind: 'run_done', link: '/automations/runs/r1' } },
    },
  ]
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  expect(screen.getByText('Morning hunt finished: 3 new matches.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/automations/runs/r1')
  expect(screen.queryByRole('button', { name: 'Copy answer' })).toBeNull()
  mocks.messages = undefined
})

const answer = {
  id: 'm1',
  role: 'assistant',
  content: 'Solar grew fast [1].',
  meta: {
    citations: [{ title: 'Solar report', uri: 'https://example.org/solar', domain: 'example.org' }],
    queries: ['solar capacity 2025'],
    steps: [{ tool: 'web_research', status: 'done' }],
    context: { profile: { chars: 900 } },
    degraded: [],
  },
}

test('a citation marker opens its source in the side pane, which closes again', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  mocks.messages = [answer]
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  await userEvent.click(screen.getByRole('button', { name: 'Solar report' }))
  const pane = await screen.findByRole('dialog', { name: /^Pane/ })
  expect(within(pane).getAllByText('example.org')).toHaveLength(2) // the list and the chosen source
  expect(within(pane).getByRole('link', { name: /Open the page/ })).toHaveAttribute(
    'href',
    'https://example.org/solar',
  )
  await userEvent.click(within(pane).getByRole('button', { name: 'Close' }))
  expect(screen.queryByRole('dialog', { name: /^Pane/ })).toBeNull()
  // the composer was never hidden
  expect(screen.getByRole('textbox', { name: /message/i })).toBeInTheDocument()
  mocks.messages = undefined
})

test('from xl the pane sits beside the chat, and the URL brings back what it showed', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  mocks.messages = [answer]
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  renderWithApp(<ChatPage />, {
    at: '/chat/c1?pane=steps&msg=m1',
    path: '/chat/:conversationId',
  })
  const pane = screen.getByRole('complementary', { name: /^Pane/ })
  expect(within(pane).getByText('solar capacity 2025')).toBeInTheDocument()
  expect(
    within(pane).getByText('Read your profile'.replace('Read your profile', 'Searched the web')),
  ).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
  vi.unstubAllGlobals()
  mocks.messages = undefined
})

const pair = [
  { id: 'm1', role: 'user', content: 'Save it' },
  { id: 'm2', role: 'assistant', content: 'Done.' },
] as Awaited<ReturnType<typeof fetchMessages>>

function brokenTurn(qc: QueryClient, chat: string | null = 'c1') {
  vi.mocked(fetchMessages).mockResolvedValue(pair)
  vi.mocked(streamMessage).mockImplementationOnce(async () => {
    throw new Error('network')
  })
  const wrap = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return renderHook(() => useChatTurn(chat ?? undefined, null, null, '', undefined), {
    wrapper: wrap,
  })
}

test('a broken stream shows the reply the server stored, not an error', async () => {
  // also the first message of a new chat, which has no message list on the page yet
  for (const chat of ['c1', null]) {
    const { result } = brokenTurn(new QueryClient(), chat)
    await result.current.send('Save it')
    await waitFor(() => expect(result.current.pending).toBeUndefined())
    expect(result.current.error).toBeUndefined()
    expect(result.current.text).toBe('')
  }
})

test('an older identical pair is not taken for this turn: the error stays', async () => {
  const qc = new QueryClient()
  qc.setQueryData(['messages', 'c1'], pair) // the same text was sent and answered before
  const { result } = brokenTurn(qc)
  await result.current.send('Save it')
  await waitFor(() => expect(result.current.error).toBeDefined())
})

test('a flow is chatted with as a team: who was asked and why, and where each point comes from', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  mocks.messages = undefined
  const { unmount } = renderWithApp(<ChatPage />, { at: '/chat', path: '/chat' })
  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agent' }), 'flow=f1')
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('City desk')
  expect(screen.getByRole('list', { name: 'Agents of this flow' })).toHaveTextContent('Mira')
  await userEvent.click(screen.getByRole('button', { name: 'What can you do for me?' }))
  expect(createConversation).toHaveBeenLastCalledWith({
    job_id: null,
    agent_id: null,
    flow_id: 'f1',
  })
  mocks.finish()
  unmount()

  const step = { ms: 1, status: 'done', untrusted: false }
  mocks.messages = [
    { id: 'u', role: 'user', content: 'Hi', meta: null },
    {
      id: 'm',
      role: 'assistant',
      content: 'Hello!',
      meta: { steps: [{ ...step, tool: 'answer_directly' }] },
    },
  ]
  const direct = renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  expect(screen.getAllByText('No agent was needed for this reply').length).toBeGreaterThan(0)
  direct.unmount()
  mocks.messages = [
    { id: 'u', role: 'user', content: 'Lyon?', meta: null },
    {
      id: 'm',
      role: 'assistant',
      content: 'Lyon has 520,000 people.',
      meta: {
        steps: [
          { ...step, tool: 'ask_agent', agent: 'Mira', agent_id: 'a1', why: 'Knows cities.' },
          { ...step, tool: 'team_check' },
        ],
        check: {
          points: [
            { text: 'Its size', backed: 'source', who: 'Mira', quote: '520,000 inhabitants' },
            { text: 'Its mood', backed: 'agent', who: 'Mira', quote: '' },
            { text: 'Its mayor', backed: 'none', who: '', quote: '' },
          ],
          missing: '',
        },
      },
    },
  ]
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  expect(screen.getByRole('list', { name: 'Agents asked' })).toHaveTextContent(
    'Mira: Knows cities.',
  )
  expect(screen.getByText('1 of 3 key points found in a source')).toBeInTheDocument()
  expect(screen.getByText('In a source Mira read')).toBeInTheDocument()
  expect(screen.getByText('Only in what Mira reported, no source')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Ask to fix these points' }))
  // only the point nobody could back is sent back to the flow
  const sent = vi.mocked(streamMessage).mock.lastCall![1]
  expect(sent).toContain('- Its mayor')
  expect(sent).not.toContain('Its size')
  mocks.finish()
  mocks.messages = undefined
})

const file = (name: string, size = 4) => new File([new Uint8Array(size)], name)

test('files are picked, dropped or pasted, checked at once, and uploaded with the message', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  mocks.messages = undefined
  vi.mocked(createConversation).mockClear()
  renderWithApp(<ChatPage />, { at: '/chat', path: '/chat' })
  const box = screen.getByRole('textbox', { name: /message/i })
  const picker = screen.getByLabelText('Files to send')
  const send = screen.getByRole('button', { name: 'Send' })
  expect(send).toBeDisabled()
  fireEvent.change(picker, {
    target: { files: [file('lease.pdf'), file('sheet.xlsx'), file('big.pdf', MAX_FILE_BYTES + 1)] },
  })
  const kept = () => screen.getByRole('list', { name: 'Files to send with this message' })
  expect(within(kept()).getAllByRole('listitem')).toHaveLength(1)
  expect(screen.getByText(/sheet.xlsx: This file type cannot be read/)).toBeInTheDocument()
  expect(screen.getByText(/big.pdf: The file is too large/)).toBeInTheDocument()

  fireEvent.paste(box, { clipboardData: { files: [file('shot.png')] } })
  fireEvent.drop(box, {
    dataTransfer: { files: Array.from({ length: MAX_FILES }, (_, i) => file(`n${i}.md`)) },
  })
  expect(within(kept()).getAllByRole('listitem')).toHaveLength(MAX_FILES)
  expect(screen.getAllByText(/not added, 5 files at most/)).toHaveLength(2)
  for (const n of [0, 1, 2])
    await userEvent.click(screen.getByRole('button', { name: `Remove n${n}.md` }))

  // the upload fails: nothing is lost, and the second try uses the chat already opened
  files.POST.mockResolvedValueOnce({ data: { id: 'x1' } })
  files.POST.mockResolvedValueOnce({ error: { code: 'documents_limit' } })
  vi.mocked(streamMessage).mockClear()
  await userEvent.click(send)
  expect(await screen.findByText(/upload limit/)).toBeInTheDocument()
  expect(within(kept()).getAllByRole('listitem')).toHaveLength(2)
  expect(streamMessage).not.toHaveBeenCalled()

  files.POST.mockImplementation(async (_: string, o: { body: { file: File } }) => ({
    data: { id: `id-${o.body.file.name}` },
  }))
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(streamMessage).toHaveBeenCalled())
  expect(vi.mocked(streamMessage).mock.lastCall![4]).toEqual(['id-lease.pdf', 'id-shot.png'])
  expect(createConversation).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('list', { name: 'Files sent' })).toHaveTextContent('lease.pdf')
  mocks.finish()
})

test('a sent file opens beside the chat, says it stays there, and can be removed', async () => {
  const sent = { id: 'f1', name: 'todo.md', mime: 'text/plain', size: 2048, pages: 1 }
  mocks.messages = [
    { id: 'u', role: 'user', content: '', meta: null, files: [{ ...sent, truncated: false }] },
    { id: 'm', role: 'assistant', content: 'Read.', meta: { steps: [] } },
  ]
  files.GET.mockResolvedValue({ data: { ...sent, truncated: false, url: '/f', text: 'Buy milk' } })
  files.DELETE.mockResolvedValue({ data: undefined, response: { status: 204 } })
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  await userEvent.click(screen.getByRole('button', { name: 'Show todo.md' }))
  const pane = await screen.findByRole('dialog')
  expect(await within(pane).findByText('Buy milk')).toBeInTheDocument()
  expect(within(pane).getByText(/Only this chat can read these files/)).toBeInTheDocument()
  // no link to copy: the file opens only for the person signed in
  expect(within(pane).getByRole('button', { name: 'Open the file' })).toBeVisible()
  await userEvent.click(within(pane).getByRole('button', { name: 'Remove' }))
  await userEvent.click(within(pane).getByRole('button', { name: 'Confirm remove' }))
  await waitFor(() =>
    expect(files.DELETE.mock.lastCall![1].params.path).toEqual({
      conversation_id: 'c1',
      file_id: 'f1',
    }),
  )
  mocks.messages = undefined
})

test('a file the assistant made is a card under its reply that opens it', async () => {
  const made = { id: 'f2', name: 'Plan.pdf', mime: 'application/pdf', size: 4096, pages: 1 }
  mocks.messages = [
    { id: 'u', role: 'user', content: 'As a PDF', meta: null, files: [] },
    {
      id: 'm',
      role: 'assistant',
      content: 'Here it is.',
      meta: { steps: [] },
      files: [{ ...made, truncated: false }],
    },
  ]
  files.GET.mockResolvedValue({ data: { ...made, truncated: false, url: '/f', text: '# Plan' } })
  renderWithApp(<ChatPage />, { at: '/chat/c1', path: '/chat/:conversationId' })
  const card = within(screen.getByRole('list', { name: 'Files made' })).getByRole('button')
  expect(card).toHaveTextContent('Plan.pdf')
  expect(card).toHaveTextContent('PDF · 4 KB')
  await userEvent.click(card)
  const pane = await screen.findByRole('dialog')
  expect(await within(pane).findByText('Plan.pdf drawn from /f')).toBeInTheDocument()
  mocks.messages = undefined
})

test('a dropped line is said, then the answer the server finished appears without a reload', async () => {
  const { fetchMessages } = await import('@/features/coach/api')
  const { StreamCut } = await import('@/features/coach/lib')
  mocks.profile = { data: { id: 'p' }, isPending: false }
  vi.mocked(streamMessage).mockRejectedValueOnce(new StreamCut())
  const row = (id: string, role: string, content: string) => ({ id, role, content })
  // not there at the first look; stored with what the server hid in the message at the second
  vi.mocked(fetchMessages)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      row('m1', 'user', 'Card [hidden]'),
      row('m2', 'assistant', 'The finished answer.'),
    ] as never)
  renderWithApp(<ChatPage />, { at: '/', path: '*' })
  await userEvent.type(screen.getByRole('textbox', { name: /message/i }), 'Card 4111{Enter}')
  expect(
    await screen.findByText('The connection dropped. Getting the answer back…'),
  ).toBeInTheDocument()
  await waitFor(() => expect(fetchMessages).toHaveBeenCalledTimes(2), { timeout: 5000 })
  expect(fetchMessages).toHaveBeenCalledWith('c1', '')
  // the text is not put back in the box: it was answered
  await waitFor(() => expect(screen.queryByText(/connection dropped/)).not.toBeInTheDocument())
  expect(screen.getByRole('textbox', { name: /message/i })).toHaveValue('')
})

test('Stop tells the server, and the next message goes to the same chat', async () => {
  mocks.profile = { data: { id: 'p' }, isPending: false }
  vi.mocked(createConversation).mockClear()
  vi.mocked(streamMessage).mockClear()
  vi.mocked(streamMessage).mockImplementationOnce(
    (_id, _text, _on, signal) =>
      new Promise((_, reject) =>
        signal!.addEventListener('abort', () => reject(new Error('stop'))),
      ),
  )
  const qc = new QueryClient()
  const { result } = renderHook(() => useChatTurn(undefined, null, null, '', undefined), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={qc}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    ),
  })
  let sending!: Promise<void>
  act(() => void (sending = result.current.send('Find a job')))
  await waitFor(() => expect(streamMessage).toHaveBeenCalled())
  act(() => result.current.setText('and a flat'))
  await act(async () => {
    result.current.stop()
    await sending
  })
  const turn = vi.mocked(streamMessage).mock.lastCall![7]
  expect(stopTurn).toHaveBeenCalledWith('c1', turn, undefined)
  // what was typed while it was answering stays, after the message that came back
  expect(result.current.text).toBe('Find a job\nand a flat')
  vi.mocked(streamMessage).mockImplementationOnce(async () => {})
  await act(() => result.current.send('Find a job in Paris'))
  expect(createConversation).toHaveBeenCalledTimes(1)
})

test('a card decided elsewhere shows so, whatever this session still holds', () => {
  const card = { action_id: 'a1', tool: 'remember', summary: 'Remember tea', args: {} }
  const qc = new QueryClient()
  saveLiveActions(qc, 'c1', 'm1', [{ ...card, untrusted: false, status: 'pending' }])
  const meta = { actions: [{ ...card, untrusted: false, status: 'done' as const }] }
  render(
    <QueryClientProvider client={qc}>
      <ActionCards conversationId="c1" message={{ id: 'm1', meta }} />
    </QueryClientProvider>,
  )
  expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument()
})

test('a stored reply is known again when the server trimmed or masked the message', () => {
  const turn = (content: string) => [
    { id: 'old', role: 'assistant', content: 'Hi' },
    { id: 'u', role: 'user', content },
    { id: 'm', role: 'assistant', content: 'Done.' },
  ]
  expect(replyTo(turn('Pay it'), '  Pay it\n', 'old')?.id).toBe('m')
  expect(replyTo(turn('Card [CARD_NUMBER], ok?'), 'Card 4111 1111 1111 1111, ok?', 'old')?.id).toBe(
    'm',
  )
  expect(replyTo(turn('Pay it'), 'Other words', 'old')).toBeUndefined()
  expect(replyTo(turn('Pay it'), 'Pay it', 'm')).toBeUndefined()
})
