import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { InboxPage } from '@/features/inbox/InboxPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({
  useMe: () => ({ isPending: false, data: { daybook_ui: true, helpers_enabled: false } }),
}))

const at = '2026-12-15T08:00:00Z'
const line = (id: string, kind: string, content: string) => ({
  id,
  role: 'assistant',
  content,
  created_at: at,
  meta: { inbox: { kind, link: '/automations/runs/r1' } },
})
const work = { id: 'w1', title: 'Lease renewal', group: null, status: 'open', created_at: at }
let waiting: boolean

beforeEach(() => {
  vi.clearAllMocks()
  waiting = true
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/coach/assistant') return { data: { id: 'c1' } }
    if (url === '/api/v1/coach/conversations/{conversation_id}/messages')
      return {
        data: [
          line('m1', 'run_done', 'Job radar: done.'),
          line('m2', 'reminder', 'Reminders: 1 follow-up(s) or interview(s) today.'),
        ],
      }
    if (url === '/api/v1/works') return { data: { items: [work], next: null } }
    if (url === '/api/v1/works/{work_id}') {
      const session = { id: 's1', agent_id: null, reason: 'needs_review', stopped_by: null }
      const status = waiting ? 'waiting' : 'running'
      return {
        data: {
          ...work,
          messages: [],
          sessions: [{ ...session, status, ai_uses: 1, created_at: at, ended_at: null }],
        },
      }
    }
    if (url === '/api/v1/sessions/{session_id}/steps')
      return {
        data: [
          {
            id: 'st1',
            n: 1,
            title: 'send_email',
            state: waiting ? 'waiting' : 'ok',
            tool_id: 'send_email',
            reason: 'needs_review',
            inputs: { to: 'leasing@example.org' },
            result: null,
          },
        ],
      }
    return { data: [] }
  })
})

function Where() {
  return <output aria-label="address">{useLocation().search}</output>
}
const open = (search: string) =>
  renderWithApp(
    <>
      <InboxPage />
      <Where />
    </>,
    { at: `/inbox${search}`, path: '/inbox' },
  )

test('approving a session review calls the approve route, then the work goes on and leaves the list', async () => {
  const user = userEvent.setup()
  mocks.POST.mockImplementation(async () => {
    waiting = false
    return { data: { session_id: 's1', status: 'running' } }
  })
  open('?item=session-s1')
  expect(await screen.findByText(/to: leasing@example\.org/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Approve' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/sessions/{session_id}/approve', {
      params: { path: { session_id: 's1' } },
    }),
  )
  expect(await screen.findByText('Done. The work goes on.')).toBeInTheDocument()
  const list = screen.getByRole('region', { name: 'Messages' })
  await waitFor(() => expect(within(list).queryByText('Lease renewal')).not.toBeInTheDocument())
  expect(screen.getByLabelText('address')).toHaveValue('')
})

test('the filter lives in the URL: a link opens on it, a click changes it', async () => {
  const user = userEvent.setup()
  open('?show=reminder')
  const list = screen.getByRole('region', { name: 'Messages' })
  expect(await within(list).findByText(/Reminders: 1 follow-up/)).toBeInTheDocument()
  expect(within(list).queryByText('Job radar: done.')).not.toBeInTheDocument()
  expect(within(list).queryByText('Lease renewal')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Needs you/ }))
  expect(screen.getByLabelText('address')).toHaveValue('?show=review')
  expect(await within(list).findByText('Lease renewal')).toBeInTheDocument()
  expect(within(list).queryByText(/Reminders: 1 follow-up/)).not.toBeInTheDocument()
})
