import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { ActionCard, InboxRow } from '@/features/coach/ActionCard'
import type { ActionCardData } from '@/features/coach/actions'
import { TelegramPanel } from '@/features/tools/Connections'
import { describeError } from '@/lib/problem'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({
  useMe: () => ({ data: { chief_enabled: true, helpers_enabled: true } }),
}))
vi.mock('@/features/helpers/api', () => ({ useFlow: () => ({ data: undefined }) }))

const plan: ActionCardData = {
  action_id: 'p1',
  tool: 'make_plan',
  summary: 'Set up: Job watch',
  untrusted: false,
  status: 'pending',
  args: {
    name: 'Job watch',
    goal: 'Find AI jobs',
    steps: JSON.stringify([
      { title: 'Search offers', who: 'job_search' },
      { title: 'Write the report', who: 'Mira' },
    ]),
    cadence: 'weekly',
    at_time: '07:00',
    weekday: '0',
    timezone: 'Europe/Paris',
    ai_per_run: '3',
    ai_per_day: '6',
    inputs: '{}',
    graph: '{"nodes":[]}',
  },
}

const show = (card: ActionCardData) =>
  renderWithApp(
    <MemoryRouter>
      <ActionCard card={card} conversationId="c1" messageId="m1" />
    </MemoryRouter>,
  )

test('a plan card says who does what, when and at what cost, and starts; the graph is never shown', async () => {
  const user = userEvent.setup()
  mocks.POST.mockResolvedValue({ data: { status: 'done', result: { flow_id: 'f1' } } })
  show(plan)
  expect(screen.getByText('Find AI jobs')).toBeInTheDocument()
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
  expect(screen.getByText(/· Mira/)).toBeInTheDocument()
  expect(screen.getByText(/Every Monday at 07:00.*Europe\/Paris/)).toBeInTheDocument()
  expect(screen.getByText('About 3 AI uses per run, at most 6 a day.')).toBeInTheDocument()
  expect(screen.queryByText(/nodes/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Start' }))
  await waitFor(() => expect(mocks.POST).toHaveBeenCalled())
})

test('a change says Apply; steps that cannot be read fall back to the plain list, without the graph', () => {
  show({ ...plan, args: { ...plan.args, flow_id: 'f1', steps: 'not json' } })
  expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument()
  expect(screen.getByText('not json')).toBeInTheDocument()
  expect(screen.queryByText(/nodes/)).not.toBeInTheDocument()
})

test('a done plan with no run says it is saved and links to the flow', () => {
  show({ ...plan, status: 'done', result: { flow_id: 'f1' } })
  expect(screen.getByText(/^Saved\./)).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open the flow' })).toHaveAttribute(
    'href',
    '/automations/f1',
  )
  expect(screen.queryByRole('link', { name: 'See the run' })).not.toBeInTheDocument()
})

test('managing a flow links to the run it started and shows no id', () => {
  show({
    ...plan,
    tool: 'manage_flow',
    summary: 'Run Job watch',
    args: { name: 'Job watch', action: 'run', flow_id: 'f1', input_city: 'Lyon' },
    status: 'done',
    result: { run_id: 'r1' },
  })
  expect(screen.getByText('Lyon')).toBeInTheDocument()
  expect(screen.queryByText('f1')).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'See the run' })).toHaveAttribute(
    'href',
    '/automations/runs/r1',
  )
})

test('a big request shows what it will do and use, and once confirmed links to its work', async () => {
  const user = userEvent.setup()
  const card: ActionCardData = {
    ...plan,
    tool: 'start_work',
    summary: 'Work on “Lyon or Porto” in the background',
    args: {
      title: 'Lyon or Porto',
      request: 'Compare the rents.',
      ai_max: '45',
      minutes: '20',
    },
  }
  mocks.POST.mockResolvedValue({ data: { status: 'done', result: { work_id: 'w1' } } })
  const { unmount } = show(card)
  expect(screen.getByText('Compare the rents.')).toBeVisible()
  expect(screen.getByText('AI uses, at most')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(mocks.POST).toHaveBeenCalled())
  unmount()
  show({ ...card, status: 'done', result: { work_id: 'w1' } })
  expect(screen.getByRole('link', { name: 'Open the work' })).toHaveAttribute('href', '/work/w1')
})

test('a busy Assistant has its own words, and a report is shown whole with its lines', () => {
  expect(describeError({ code: 'chat_busy', detail: 'server words' })).toMatch(/maybe on Telegram/)
  renderWithApp(
    <MemoryRouter>
      <InboxRow
        inbox={{ kind: 'report', link: '/automations/runs/r1' }}
        text={'Job watch\n\n2 new offers\nAcme is the best'}
      />
    </MemoryRouter>,
  )
  expect(screen.getByText('Job watch')).toBeInTheDocument()
  expect(screen.getByText(/2 new offers\s+Acme is the best/)).toBeInTheDocument()
})

test('a linked Telegram is set up in place, saved at once', async () => {
  const user = userEvent.setup()
  const telegram = { provider: 'telegram', status: 'active', chat_enabled: true, reports: 'all' }
  const data = { telegram_available: true, google_available: false, items: [telegram] }
  mocks.GET.mockResolvedValue({ data })
  mocks.PATCH.mockResolvedValue({ data })
  renderWithApp(
    <MemoryRouter>
      <TelegramPanel />
    </MemoryRouter>,
  )
  await user.click(await screen.findByRole('switch', { name: /from Telegram/ }))
  await user.selectOptions(screen.getByRole('combobox'), 'problems')
  expect(mocks.PATCH.mock.calls.map((c) => c[1].body)).toEqual([
    { chat_enabled: false },
    { reports: 'problems' },
  ])
})

test('a job search plan words its own steps', () => {
  show({
    ...plan,
    args: { ...plan.args, kind: 'job_search', steps: '[]', query: 'data Lyon', min_fit: '70' },
  })
  expect(screen.getAllByRole('listitem')).toHaveLength(3)
  expect(screen.getByText(/From 70\/100/)).toBeInTheDocument()
})
