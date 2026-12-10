import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentToolsPage } from '@/features/helpers/AgentToolsPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({
  useMe: () => ({ data: { helpers_enabled: true, is_admin: false } }),
}))

const tool = (id: string, over: object = {}) => ({
  id,
  pack: 'career',
  inputs: [],
  outputs: ['text'],
  effect: 'read',
  ai_uses: 0,
  daily_cap: null,
  needs_job: false,
  chat: true,
  page: null,
  mcp: true,
  ...over,
})

test('Studio › Tools lists what agents can use, its health, and runs one for real in a side panel', async () => {
  const save = tool('save_note', {
    inputs: [
      { name: 'title', required: true },
      { name: 'body', required: true },
      { name: 'source_url', required: false },
    ],
    outputs: ['note_id'],
    effect: 'write',
    daily_cap: 100,
  })
  mocks.GET.mockImplementation(async (url: string) => ({
    data:
      url === '/api/v1/tools'
        ? [save, tool('profile_read'), tool('job_search'), tool('send_email', { mcp: false })]
        : {
            remote: true,
            ok: true,
            served: ['save_note', 'job_search'],
            latency_ms: 42,
            tools: {
              save_note: {
                state: 'working',
                reason: null,
                last_ok: new Date(Date.now() - 3 * 3600_000).toISOString(),
                last_fail: null,
              },
              job_search: { state: 'unavailable', reason: 'not_configured' },
              profile_read: { state: 'untried', reason: null },
            },
          },
  }))
  mocks.POST.mockResolvedValue({
    data: { outputs: { note_id: 'n1' }, latency_ms: 120, remote: true },
  })
  const user = userEvent.setup()
  renderWithApp(<AgentToolsPage />, { at: '/agent-tools', path: '/agent-tools' })

  // only agent tools; plain names; a tool the running service lacks says so
  expect(await screen.findByText('Save a note')).toBeInTheDocument()
  expect(screen.queryByText(/send an email/i)).not.toBeInTheDocument()
  // plain words for a non-admin: no service, no timings
  expect(await screen.findByText('Ready')).toBeInTheDocument()
  expect(screen.queryByText(/Tools service|ms/)).not.toBeInTheDocument()
  expect(screen.getByText('Not set up yet')).toBeInTheDocument()
  // each served tool says whether it works, in words (no error code for a non-admin)
  expect(screen.getByText('Working')).toBeInTheDocument()
  expect(screen.getByText('Last worked 3 hours ago')).toBeInTheDocument() // and when
  expect(screen.queryByText(/Last failed/)).not.toBeInTheDocument()
  expect(screen.getByText('Not available right now')).toBeInTheDocument()
  expect(screen.getByText('Not set up yet.')).toBeInTheDocument()
  expect(screen.queryByText(/not_configured/)).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Try Save a note' }))
  const panel = screen.getByRole('dialog', { name: 'Save a note' })
  // what it needs, in words, with what it gives back before any run
  expect(within(panel).getByText('Changes your data')).toBeInTheDocument()
  expect(within(panel).getByText(/really runs/)).toBeInTheDocument()
  expect(within(panel).getByText('{{note_id}}')).toBeInTheDocument()
  const run = within(panel).getByRole('button', { name: 'Run' })
  expect(run).toBeDisabled() // a disabled button says why
  expect(within(panel).getByText('Fill in the text above to run it.')).toBeInTheDocument()

  await user.type(within(panel).getByLabelText('Note title'), 'Lyon offers')
  await user.type(within(panel).getByLabelText('Note text'), 'Three to read.')
  await user.click(run)
  await waitFor(() => expect(mocks.POST).toHaveBeenCalled())
  expect(mocks.POST.mock.calls[0]?.[1]).toEqual({
    params: { path: { tool_id: 'save_note' } },
    body: { inputs: { title: 'Lyon offers', body: 'Three to read.' }, job_id: null }, // blanks stay out
  })
  expect(await within(panel).findByText('n1')).toBeInTheDocument()
  expect(within(panel).queryByText(/120 ms/)).not.toBeInTheDocument()
})
