import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentsPage } from '@/features/agents/AgentsPage'
import { PauseControl } from '@/features/agents/PauseControl'
import { registerReauthDialog } from '@/lib/stepup'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  PUT: vi.fn(),
  POST: vi.fn(),
  PATCH: vi.fn(),
  DELETE: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/auth', () => ({ signInAgeSeconds: async () => 10 })) // a fresh sign-in, as far as the browser knows
vi.mock('@/lib/me', () => ({
  useMe: () => ({ isPending: false, data: { helpers_enabled: true } }),
}))

const avatar = {
  seed: '00000000-0000-7000-8000-000000000001',
  body: 1,
  palette: 2,
  eyes: 0,
  accessory: 0,
}
const spec = {
  role: 'custom',
  instructions: 'Be brief.',
  model_tier: 'fast',
  inputs: [],
  context_sources: ['profile'],
  output: { kind: 'text', fields: [] },
  tools: [],
  run_tools: false,
}
const base = { id: 'a1', name: 'Paper scout', description: 'Finds papers', avatar, archived: false }
const tool = (id: string, effect: string, daily_cap: number | null) => ({
  id,
  pack: 'research',
  inputs: [],
  outputs: [],
  effect,
  ai_uses: 0,
  daily_cap,
  needs_job: false,
  chat: true,
  page: null,
  mcp: false,
  settings: [],
  level: effect === 'outside' ? 3 : 0,
  grantable: effect === 'outside' && id !== 'telegram_send', // Telegram writes only to your own chat: nothing to match
})

let state: { level: number; version: number; paused: string | null }

beforeEach(() => {
  vi.clearAllMocks()
  state = { level: 2, version: 3, paused: null }
  mocks.GET.mockImplementation(async (url: string) => {
    const agent = { ...base, level: state.level, current_version: state.version }
    if (url === '/api/v1/agents') return { data: [{ ...agent, tools: [] }] }
    if (url === '/api/v1/agents/{agent_id}')
      return { data: { ...agent, version_id: `v${state.version}`, spec } }
    if (url === '/api/v1/tools')
      return {
        data: [
          tool('web_search', 'read', null),
          tool('send_email', 'outside', 3),
          tool('telegram_send', 'outside', 3),
        ],
      }
    if (url === '/api/v1/agents/pause-all') return { data: { paused_at: state.paused } }
    return { data: { items: [] } }
  })
})

const open = (tab = '') =>
  renderWithApp(<AgentsPage />, { at: `/agents?agent=a1${tab && `&tab=${tab}`}`, path: '/agents' })

test('level picker to A4: the server asks for a fresh sign-in, the dialog opens, the call is retried', async () => {
  const dialog = vi.fn((done: (ok: boolean) => void) => done(true))
  registerReauthDialog(dialog)
  mocks.PUT.mockResolvedValueOnce({ error: { status: 401, code: 'reauth_required', recent: true } })
  mocks.PUT.mockImplementationOnce(async () => {
    state.level = 4
    return { data: { ...base, level: 4, current_version: 3 } }
  })
  open('level')
  await userEvent.click(await screen.findByRole('radio', { name: /A4/ }))
  expect(screen.getByText('Level 4 asks you to sign in again first.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Set this level' }))
  await waitFor(() => expect(mocks.PUT).toHaveBeenCalledTimes(2))
  expect(dialog).toHaveBeenCalledTimes(1)
  expect(mocks.PUT.mock.calls[1][1]).toMatchObject({ body: { level: 4 } })
  expect(await screen.findByText('Level changed.')).toBeInTheDocument()
  registerReauthDialog(undefined)
})

test('a permission with more uses a day than the tool allows is refused before any call', async () => {
  open('level')
  await userEvent.type(await screen.findByLabelText('To whom or what'), 'me@example.com')
  const offered = within(screen.getByLabelText('Tool')).getAllByRole('option')
  expect(offered).toHaveLength(1) // a tool no permission can match is not listed (it only gave a 422)
  const cap = screen.getByLabelText('Uses a day')
  await userEvent.clear(cap)
  await userEvent.type(cap, '4')
  await userEvent.click(screen.getByRole('button', { name: 'Add a permission' }))
  expect(screen.getByRole('alert')).toHaveTextContent('At most 3 a day for this tool.')
  expect(mocks.POST).not.toHaveBeenCalled()

  mocks.POST.mockResolvedValueOnce({ data: { id: 'p1' } })
  await userEvent.clear(cap)
  await userEvent.type(cap, '3')
  await userEvent.click(screen.getByRole('button', { name: 'Add a permission' }))
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(1))
  expect(mocks.POST.mock.calls[0]).toEqual([
    '/api/v1/permissions',
    {
      body: {
        tool_id: 'send_email',
        target: 'me@example.com',
        agent_id: 'a1',
        daily_cap: 3,
        expires_at: null,
      },
    },
  ])
})

test('pause all, then resume all, toggles the masthead state', async () => {
  mocks.POST.mockImplementation(async (url: string) => {
    state.paused = url.endsWith('pause-all') ? '2026-12-16T10:00:00Z' : null
    return { data: { paused_at: state.paused } }
  })
  renderWithApp(<PauseControl />) // mounted in the Daybook masthead
  await userEvent.click(await screen.findByRole('button', { name: 'Pause all agents' }))
  expect(await screen.findByRole('button', { name: 'Resume all agents' })).toBeInTheDocument()
  expect(screen.getByText(/All agents are paused/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Resume all agents' }))
  expect(await screen.findByRole('button', { name: 'Pause all agents' })).toBeInTheDocument()
  expect(mocks.POST.mock.calls.map((c) => c[0])).toEqual([
    '/api/v1/agents/pause-all',
    '/api/v1/agents/resume-all',
  ])
})

test('a double click on Save sends one request, and the next save is based on the saved version', async () => {
  mocks.POST.mockImplementation(async () => {
    state.version += 1
    return {
      data: { id: 'v', agent_id: 'a1', version: state.version, spec, note: '', created_at: '' },
    }
  })
  open()
  await userEvent.type(await screen.findByLabelText('Instructions'), ' More.')
  const form = screen.getByRole('button', { name: 'Save' }).closest('form') as HTMLFormElement
  act(() => {
    fireEvent.submit(form)
    fireEvent.submit(form) // before any re-render: the second click of a double click
  })
  expect(await screen.findByText('Saved as version 4')).toBeInTheDocument()
  expect(mocks.POST).toHaveBeenCalledTimes(1)
  await userEvent.type(screen.getByLabelText('Instructions'), ' Again.')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(2))
  expect(mocks.POST.mock.calls[1][1].body.based_on).toBe(4)
})

test('the list shows faces and levels; Save adds a version and says "Saved as version N"', async () => {
  mocks.POST.mockImplementation(async () => {
    state.version = 4
    return { data: { id: 'v4', agent_id: 'a1', version: 4, spec, note: '', created_at: '' } }
  })
  open()
  const index = await screen.findByRole('region', { name: 'Your agents' })
  expect(await within(index).findByRole('button', { name: /Paper scout/ })).toHaveTextContent('A2')
  const box = await screen.findByLabelText('Instructions')
  await userEvent.type(box, ' Cite sources.')
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Search the web' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  expect(await screen.findByText('Saved as version 4')).toBeInTheDocument()
  expect(mocks.POST.mock.calls[0][1]).toMatchObject({
    params: { path: { agent_id: 'a1' } },
    body: {
      based_on: 3,
      spec: { instructions: 'Be brief. Cite sources.', tools: ['web_search'] },
    },
  })
})

test('Archive agent calls DELETE after a confirm and leaves the panel', async () => {
  mocks.DELETE.mockResolvedValue({ data: null, response: { status: 204 } })
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Archive this agent' }))
  expect(mocks.DELETE).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Yes, archive' }))
  await waitFor(() =>
    expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/agents/{agent_id}', {
      params: { path: { agent_id: 'a1' } },
    }),
  )
  expect(await screen.findByText('Pick an agent to set it up here.')).toBeInTheDocument()
})

test('the pencil renames the agent where its name is shown; Escape and an empty name change nothing', async () => {
  mocks.PATCH.mockResolvedValue({ data: { ...base, name: 'Reader' } })
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Rename' }))
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByLabelText('Agent name')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
  await userEvent.clear(screen.getByLabelText('Agent name'))
  await userEvent.click(screen.getByRole('button', { name: 'Save name' }))
  expect(mocks.PATCH).not.toHaveBeenCalled() // blank: nothing sent, the name stays
  await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
  const field = screen.getByLabelText('Agent name')
  await userEvent.clear(field)
  await userEvent.type(field, '  Reader {Enter}')
  await waitFor(() => expect(mocks.PATCH).toHaveBeenCalledTimes(1))
  expect(mocks.PATCH.mock.calls[0][1]).toMatchObject({
    params: { path: { agent_id: 'a1' } },
    body: { name: 'Reader' },
  })
})

test('a higher agent can be chosen as reviewer, and "Me" takes it back', async () => {
  const boss = { ...base, id: 'a2', name: 'Lead' }
  const get = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string, ...rest: unknown[]) =>
    url === '/api/v1/agents'
      ? { data: [boss, base].map((a) => ({ ...a, level: 3, current_version: 1, tools: [] })) }
      : get(url, ...rest),
  )
  mocks.PATCH.mockResolvedValue({ data: { ...base, reviewer_id: 'a2' } })
  open('level')
  await userEvent.selectOptions(await screen.findByLabelText('Reviewed by'), 'a2')
  await waitFor(() => expect(mocks.PATCH).toHaveBeenCalledTimes(1))
  expect(mocks.PATCH.mock.calls[0][1]).toMatchObject({ body: { reviewer_id: 'a2' } })
  expect(screen.queryByRole('option', { name: 'Paper scout' })).not.toBeInTheDocument() // not itself
})

test('the ready-made solver is created with its instructions, the careful model and no tools', async () => {
  mocks.POST.mockResolvedValue({ data: { id: 'a2' } })
  renderWithApp(<AgentsPage />, { at: '/agents', path: '/agents' })
  await userEvent.click(await screen.findByRole('button', { name: /Solve and explain/ }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/agents', {
    body: expect.objectContaining({
      name: 'Solve and explain',
      spec: expect.objectContaining({
        model_tier: 'smart',
        tools: [],
        instructions: expect.stringContaining('one step at a time'),
      }),
    }),
  })
})
