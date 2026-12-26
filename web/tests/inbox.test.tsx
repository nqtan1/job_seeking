import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { InboxPage } from '@/features/inbox/InboxPage'
import { inboxItems } from '@/features/inbox/lib'
import { quietApp, renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({
  useMe: () => ({ isPending: false, data: { helpers_enabled: false } }),
}))

const at = '2026-12-15T08:00:00Z'
const line = (id: string, kind: string, content: string) => ({
  id,
  role: 'assistant',
  content,
  created_at: at,
  meta: { inbox: { kind, link: '/automations/runs/r1' } },
})
let waiting: boolean
let apps: object[]

beforeEach(() => {
  vi.clearAllMocks()
  waiting = true
  apps = []
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/coach/assistant') return { data: { id: 'c1' } }
    if (url === '/api/v1/coach/conversations/{conversation_id}/messages')
      return {
        data: [
          line('m1', 'run_done', 'Job radar: done.'),
          line('m2', 'reminder', 'Your job search today: 1 to do.\n- Acme: no reply after 8 days'),
        ],
      }
    if (url === '/api/v1/applications') return { data: apps }
    if (url === '/api/v1/today') {
      const review = {
        kind: 'session_review',
        title: 'Lease renewal',
        detail: 'send_email',
        at,
        link: { route: 'work', ids: { work_id: 'w1', session_id: 's1', step_id: 'st1' } },
      }
      return {
        data: { needs_you: waiting ? [review] : [], running: [], results: [], calendar: [] },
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
  apps = [quietApp]
  open('?show=reminder')
  const list = screen.getByRole('region', { name: 'Messages' })
  expect(await within(list).findByText(/Acme: no reply after 8 days/)).toBeInTheDocument()
  expect(within(list).queryByText('Job radar: done.')).not.toBeInTheDocument()
  expect(within(list).queryByText('Lease renewal')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: /^Needs you/ }))
  expect(screen.getByLabelText('address')).toHaveValue('?show=review')
  expect(await within(list).findByText('Lease renewal')).toBeInTheDocument()
  expect(within(list).queryByText(/Your job search today/)).not.toBeInTheDocument()
})

test('an opened reminder lists what is still to do with its next step, and is gone once all is done', async () => {
  apps = [quietApp]
  const { unmount } = open('?item=m2')
  const detail = await screen.findByRole('article', { name: 'Your job search today: 1 to do.' })
  expect(await within(detail).findByText('Acme: no reply after 8 days')).toBeInTheDocument()
  expect(within(detail).getByRole('link', { name: 'Draft a follow-up' })).toBeInTheDocument()
  unmount()

  apps = [{ ...quietApp, status: 'in_review' }]
  open('?item=m2')
  expect(await screen.findByText(/no longer here/)).toBeInTheDocument()
  expect(screen.queryByText(/Your job search today/)).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /^Reminders/ })).toHaveTextContent('Reminders0')
})

test('only the newest reminder stays: each would open on the same list', () => {
  const day = (id: string, d: number) => ({
    ...line(id, 'reminder', `Reminder ${id}`),
    created_at: `2026-12-${d}T08:00:00Z`,
  })
  const lines = [day('old', 15), line('m1', 'run_done', 'Done.'), day('new', 18)] as Parameters<
    typeof inboxItems
  >[1]
  expect(inboxItems([], lines).map((i) => i.id)).toEqual(['new', 'm1'])
  expect(inboxItems([], lines, false).map((i) => i.id)).toEqual(['m1'])
})

test('opening a message far down the list brings it into view', async () => {
  const seen = vi.fn()
  Element.prototype.scrollIntoView = seen
  open('')
  await userEvent.setup().click(await screen.findByRole('button', { name: /Job radar: done/ }))
  expect(await screen.findByRole('article', { name: 'Job radar: done.' })).toBeInTheDocument()
  expect(seen.mock.contexts.at(-1)).toBe(screen.getByRole('article', { name: 'Job radar: done.' }))
})
