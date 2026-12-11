import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router'
import { StudioPage } from '@/features/helpers/StudioPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({
  useMe: () => ({ data: { helpers_enabled: true, is_admin: false } }),
}))

const at = { x: 0, y: 0 }
const graph = {
  schema_version: 1,
  nodes: [
    { type: 'output', id: 'out', position: at },
    { type: 'tool', id: 't1', tool: 'job_search', fixed: {}, position: at },
    { type: 'input', id: 'in', fields: [], position: at },
    { type: 'agent', id: 'a1', agent_id: 'ag1', agent_version_id: 'v1', position: at },
  ],
  edges: [
    { id: 'e1', from: { node: 'in', port: 'out' }, to: 't1', map: [] },
    { id: 'e2', from: { node: 't1', port: 'out' }, to: 'a1', map: [] },
    { id: 'e3', from: { node: 'a1', port: 'out' }, to: 'out', map: [] },
  ],
}
const tool = (id: string) => ({ id, inputs: [], outputs: [], effect: 'read', mcp: true })

const DATA: Record<string, unknown> = {
  '/api/v1/flows': [{ id: 'f1', name: 'Morning job hunt' }],
  '/api/v1/flows/{flow_id}': { id: 'f1', name: 'Morning job hunt', graph },
  '/api/v1/flow-runs': [
    { id: 'r1', flow_id: 'f1', status: 'running', created_at: new Date().toISOString() },
  ],
  '/api/v1/flows/{flow_id}/schedules': [],
  '/api/v1/agents': [
    {
      id: 'ag1',
      name: 'Red-flag checker',
      description: 'Spots risks.',
      avatar: { palette: 0 },
      tools: [],
    },
  ],
  '/api/v1/tools': [tool('job_search'), tool('web_search')],
  '/api/v1/tools/status': {
    remote: false,
    ok: true,
    served: null,
    latency_ms: 0,
    tools: {
      job_search: { state: 'working', reason: null, last_ok: null, last_fail: null },
      web_search: { state: 'unavailable', reason: 'failing', last_ok: null, last_fail: null },
    },
  },
  '/api/v1/connections': {
    items: [{ provider: 'telegram', status: 'active' }],
    telegram_available: true,
  },
  '/api/v1/email-recipients': [{ id: 'c1' }, { id: 'c2' }],
}

test('Studio overview: flows with last-run status and step chain, tool health, accounts, build box', async () => {
  mocks.GET.mockImplementation(async (url: string) => ({ data: DATA[url] }))
  mocks.POST.mockResolvedValue({ data: { id: 'f9' } })
  const user = userEvent.setup()
  renderWithApp(
    <Routes>
      <Route path="/studio" element={<StudioPage />} />
      <Route path="/automations/:id" element={<p>flow editor</p>} />
    </Routes>,
    { at: '/studio', path: '*' },
  )

  // a flow card: its last run's status and its working steps in run order
  const card = (await screen.findByRole('heading', { name: 'Morning job hunt' })).closest('li')!
  expect(within(card).getByText('Running')).toBeInTheDocument()
  expect(within(card).getByText('Not scheduled')).toBeInTheDocument()
  const chain = await within(card).findAllByRole('listitem')
  expect(chain.map((li) => li.textContent)).toEqual(['Search jobs', 'Red-flag checker'])
  expect(within(card).getByRole('link', { name: 'Open Morning job hunt' })).toHaveAttribute(
    'href',
    '/automations/f1',
  )

  // side panel: plain tool health and where flows can send
  const tools = screen.getByRole('region', { name: 'Tools' })
  expect(await within(tools).findByText('1 of 2 working')).toBeInTheDocument()
  expect(within(tools).getByText('Not available right now')).toBeInTheDocument()
  expect(screen.getByText('Telegram · connected')).toBeInTheDocument()
  expect(screen.getByText('Email · 2 contacts')).toBeInTheDocument()

  // build box: empty does nothing; a sentence builds a draft flow and opens it
  const build = screen.getByRole('button', { name: 'Build it' })
  expect(build).toBeDisabled()
  await user.type(screen.getByLabelText('What should run for you?'), 'Data jobs in Lyon daily')
  await user.click(build)
  await waitFor(() => expect(screen.getByText('flow editor')).toBeInTheDocument())
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/flows/starters/job-hunter')
})
