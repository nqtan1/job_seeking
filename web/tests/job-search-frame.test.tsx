import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { Page } from '@/components/Page'
import { JobSearchFrame } from '@/features/job-search/JobSearchFrame'

vi.mock('@/lib/api/client', () => ({ api: { GET: vi.fn(async () => ({ data: [] })) } }))

const renderAt = (at: string) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route element={<JobSearchFrame />}>
            <Route path="/tracker" element={<Page title="Board">cards</Page>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )

test('the job search pages get the group tabs and a Daybook title', async () => {
  renderAt('/tracker')
  const tabs = screen.getByRole('navigation', { name: 'Job search' })
  expect(within(tabs).getByRole('link', { name: 'Applications' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(within(tabs).getByRole('link', { name: 'Offers' })).not.toHaveAttribute('aria-current')
  expect(screen.getByRole('heading', { level: 1, name: 'Board' })).toHaveClass('t-display-m')
  expect(await screen.findAllByText('0')).toHaveLength(2) // offers and applications counts
  expect(screen.getByText('cards')).toBeInTheDocument()
})
