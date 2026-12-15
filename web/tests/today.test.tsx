import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TodayPage } from '@/features/today/TodayPage'
import { reminders } from '@/features/today/steps'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), me: {} as Record<string, boolean> }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({ useMe: () => ({ data: mocks.me, isPending: false }) }))

const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString()
const msg = (id: string, kind: string, link: string, content: string) => ({
  id,
  role: 'assistant',
  content,
  created_at: new Date().toISOString(),
  meta: { inbox: { kind, link } },
})

/** One synthetic account: a CV, an old application, two inbox messages, a live run, 4 results. */
function serve(data: Record<string, unknown>) {
  mocks.GET.mockImplementation(async (url: string) => ({
    error: undefined,
    // `null` in the data: the server has no such thing (404)
    response: { status: data[url] === null ? 404 : 200 },
    data: data[url] ?? (url.endsWith('/messages') ? data.messages : []),
  }))
}
const BASE = {
  '/api/v1/profile': { id: 'p1', data: { personal_info: { name: 'Ada Lovelace' } } },
  '/api/v1/coach/assistant': { id: 'as1' },
  messages: [
    { id: 'u1', role: 'user', content: 'hi', created_at: '', meta: null }, // not inbox
    msg('m1', 'run_done', '/automations/runs/r1', 'Job hunter finished'),
    msg('m2', 'run_failed', 'https://evil.example', 'Follow-up failed'),
  ],
}

test('reminders: only what has a count, most urgent first', () => {
  expect(reminders({ followUps: 0, matches: 0 })).toEqual([])
  expect(reminders({ followUps: 2, matches: 4 }).map((r) => [r.key, r.to, r.count])).toEqual([
    ['follow_up', '/tracker', 2],
    ['matches', '/radar', 4],
  ])
})

test('Home greets by first name and shows the assistant inbox, newest first', async () => {
  mocks.me = {}
  serve(BASE)
  renderWithApp(<TodayPage />, { at: '/', path: '/' })

  expect(await screen.findByRole('heading', { level: 1, name: /, Ada$/ })).toBeInTheDocument()
  const inbox = within(await screen.findByRole('region', { name: 'Inbox' }))
  const href = (name: RegExp) => inbox.getByRole('link', { name }).getAttribute('href')
  expect(await inbox.findByText('Follow-up failed')).toBeInTheDocument()
  expect(inbox.getAllByRole('link')[0]).toHaveTextContent('See all')
  expect(inbox.getAllByRole('link')[1]).toHaveTextContent('Follow-up failed') // newest first
  expect(href(/Job hunter finished/)).toBe('/automations/runs/r1')
  expect(href(/Follow-up failed/)).toBe('/chat/as1') // not an app path: opens the conversation
  expect(href(/See all/)).toBe('/chat/as1')
  expect(inbox.queryByText('hi')).not.toBeInTheDocument()
  expect(screen.getByRole('form', { name: 'Ask your assistant' })).toBeInTheDocument()
  // flags off: no side panels
  expect(screen.queryByRole('region', { name: 'Running now' })).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Latest results' })).not.toBeInTheDocument()
})

test('Home: a reminder opens its page or closes; running runs and the 3 newest results', async () => {
  mocks.me = { helpers_enabled: true, results_enabled: true }
  const result = (id: string, title: string, days: number, link: string | null) => ({
    kind: 'letters',
    id,
    title,
    subtitle: '',
    created_at: ago(days),
    link,
  })
  serve({
    ...BASE,
    '/api/v1/applications': [{ id: 'a1', status: 'applied', applied_at: ago(10) }],
    '/api/v1/flow-runs': [
      { id: 'r9', flow_name: 'Job hunter', done_steps: 1, total_steps: 4, current_step: 'Search' },
    ],
    '/api/v1/results': [
      result('x1', 'Oldest', 9, null),
      result('x2', 'Newest', 1, '/letters/x2'),
      result('x3', 'Middle', 3, null),
      result('x4', 'Second', 2, null),
    ],
  })
  renderWithApp(<TodayPage />, { at: '/', path: '/' })

  const needs = within(await screen.findByRole('region', { name: 'Needs you' }))
  expect(needs.getByRole('link', { name: 'Open' })).toHaveAttribute('href', '/tracker')
  expect(needs.getByText('Follow up on 1 application')).toBeInTheDocument()
  await userEvent.click(needs.getByRole('button', { name: 'Close reminder' }))
  expect(needs.queryByText('Follow up on 1 application')).not.toBeInTheDocument()

  const running = within(await screen.findByRole('region', { name: 'Running now' }))
  expect(await running.findByRole('link', { name: 'Live view: Job hunter' })).toHaveAttribute(
    'href',
    '/automations/runs/r9',
  )
  expect(running.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25')

  const latest = within(screen.getByRole('region', { name: 'Latest results' }))
  await latest.findByText('Newest')
  const rows = latest.getAllByRole('listitem').map((li) => li.textContent)
  expect(rows.map((r) => r?.match(/Newest|Second|Middle|Oldest/)?.[0])).toEqual([
    'Newest',
    'Second',
    'Middle',
  ])
  expect(latest.getByRole('link', { name: /Newest/ })).toHaveAttribute('href', '/letters/x2')
  expect(latest.getByRole('link', { name: /Middle/ })).toHaveAttribute('href', '/results')
})

test('Home with no CV: a waiting review still needs you, and research can start', async () => {
  mocks.me = { helpers_enabled: true }
  serve({
    messages: [],
    '/api/v1/profile': null,
    '/api/v1/flow-runs': [
      {
        id: 'r7',
        flow_name: 'Research report',
        awaiting_review: true,
        status: 'waiting',
        created_at: ago(1),
        total_steps: 4,
        done_steps: 2,
      },
    ],
  })
  renderWithApp(<TodayPage />, { at: '/', path: '/' })

  const needs = within(await screen.findByRole('region', { name: 'Needs you' }))
  expect(await needs.findByRole('link', { name: 'Review' })).toHaveAttribute(
    'href',
    '/automations/runs/r7',
  )
  expect(screen.getByRole('link', { name: 'Or research a topic' })).toHaveAttribute(
    'href',
    '/automations',
  )
})
