import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { ToolPage } from '@/features/tools/ToolPage'
import { JobsPage } from '@/features/job-search/JobsPage'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({ useMe: () => ({ data: { helpers_enabled: true } }) }))
vi.mock('@/features/settings/api', () => ({ useSetJobViews: () => ({ mutate: vi.fn() }) }))

const tool = (id: string, pack: string, more: object = {}) => ({
  id,
  pack,
  inputs: [{ name: 'query', required: true }],
  outputs: ['items'],
  effect: 'read',
  ai_uses: 0,
  daily_cap: null,
  needs_job: false,
  chat: true,
  page: null,
  ...more,
})

test('/jobs is the job search workspace with the career pages; a tool still opens on its page', async () => {
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url === '/api/v1/tools' ? [tool('send_email', 'messages', { effect: 'outside' })] : [],
  }))
  const router = createMemoryRouter(
    [
      { path: '/jobs', element: <JobsPage /> },
      { path: '/tools/:id', element: <ToolPage /> },
    ],
    { initialEntries: ['/jobs'] },
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  expect(await screen.findByRole('search', { name: 'Search France Travail' })).toBeInTheDocument()
  const career = screen.getByRole('region', { name: 'Career' })
  expect(
    within(career)
      .getAllByRole('link')
      .map((a) => a.getAttribute('href')),
  ).toEqual(['/jobs', '/tracker', '/profile', '/agent-tools'])

  await router.navigate('/tools/send_email')
  expect(await screen.findByRole('heading', { name: 'Send an email' })).toBeInTheDocument()
  expect(screen.getByText('query')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Use in a flow' })).toHaveAttribute(
    'href',
    '/automations',
  )
})
