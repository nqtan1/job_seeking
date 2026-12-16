import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AdminAiPage } from '@/features/admin/AdminAiPage'
import { AdminUsersPage } from '@/features/admin/AdminUsersPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
const stepup = vi.hoisted(() => ({ run: vi.fn((call: () => Promise<unknown>) => call()) }))
vi.mock('@/lib/stepup', () => ({ useStepUp: () => stepup })) // admin writes ask for a recent sign-in first

const feature = (over: object) => ({
  feature: 'fit',
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  default: 'gemini/gemini-2.5-flash',
  overridden: false,
  prompt_version: 'fit@1',
  calls: 12,
  errors: 1,
  avg_latency_ms: 800,
  p95_latency_ms: 2100,
  input_tokens: 1000,
  output_tokens: 200,
  ...over,
})

let overridden = false
beforeEach(() => {
  vi.clearAllMocks()
  overridden = false
  mocks.GET.mockImplementation(async () => ({
    data: {
      features: [feature(overridden ? { model: 'gemini-2.5-pro', overridden: true } : {})],
      allowed_models: { gemini: ['gemini-2.5-flash-lite', 'gemini-2.5-flash', 'gemini-2.5-pro'] },
      changes: [],
    },
  }))
})

const renderPage = () => renderWithApp(<AdminAiPage />, { at: '/admin/ai', path: '/admin/ai' })

test('shows usage per feature and changes the model with one PUT', async () => {
  const user = userEvent.setup()
  mocks.PUT.mockResolvedValue({ data: undefined })
  renderPage()

  expect(await screen.findByText('fit@1')).toBeInTheDocument()
  expect(screen.getByText('2,100')).toBeInTheDocument()
  await user.selectOptions(screen.getByLabelText('Model for fit'), 'gemini/gemini-2.5-pro')

  await waitFor(() =>
    expect(mocks.PUT).toHaveBeenCalledWith('/api/v1/admin/ai/{feature}', {
      params: { path: { feature: 'fit' } },
      body: { provider: 'gemini', model: 'gemini-2.5-pro' },
    }),
  )
  expect(stepup.run).toHaveBeenCalled()
})

test('an overridden feature shows its default and can be reset', async () => {
  const user = userEvent.setup()
  overridden = true
  mocks.DELETE.mockResolvedValue({ data: undefined })
  renderPage()

  expect(
    await screen.findByText(/Overridden · default gemini\/gemini-2.5-flash/),
  ).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Reset fit to default' }))

  await waitFor(() =>
    expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/admin/ai/{feature}', {
      params: { path: { feature: 'fit' } },
    }),
  )
})

test('users: counts, then block an account in two clicks after a recent sign-in', async () => {
  const user = userEvent.setup()
  const users = { total: 1, new_7d: 1, new_30d: 1, active_7d: 1, active_30d: 1 }
  const content = { profiles: 1, jobs: 2, letters: 3, applications: 4 }
  mocks.GET.mockImplementation(async (path: string) => ({
    data: path.endsWith('/stats')
      ? {
          users,
          content,
          signups_by_day: [],
          applications_by_status: { applied: 4 },
          ai_last_30d: [],
          ai_calls_unverified_30d: 0,
        }
      : {
          total: 1,
          items: [
            {
              id: 'u1',
              email: 'ada@example.test',
              display_name: 'Ada',
              created_at: new Date().toISOString(),
              last_active_at: null,
              blocked: false,
            },
          ],
        },
  }))
  mocks.POST.mockResolvedValue({ data: undefined })
  renderWithApp(<AdminUsersPage />, { at: '/admin', path: '/admin' })

  expect(await screen.findByText('ada@example.test')).toBeInTheDocument()
  expect(screen.getByText('Letters')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Block ada@example.test' }))
  await user.click(screen.getByRole('button', { name: 'Confirm block ada@example.test' }))

  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/admin/users/{user_id}/block', {
      params: { path: { user_id: 'u1' } },
    }),
  )
  expect(stepup.run).toHaveBeenCalled()
})
