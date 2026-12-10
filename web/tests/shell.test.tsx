import { screen } from '@testing-library/react'
import { RunningNow } from '@/app/RunningNow'
import { FitRing } from '@/components/FitRing'
import { FlowChain } from '@/components/FlowChain'
import { ProgressBar } from '@/components/ProgressBar'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const answer = (runs: object[]) =>
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url.endsWith('/me') ? { helpers_enabled: true } : runs,
  }))

test('Running now lists live runs with a link to their Live view, and hides when none run', async () => {
  answer([{ id: 'r1', flow_name: 'Morning job hunt', status: 'running' }])
  const { unmount } = renderWithApp(<RunningNow collapsed={false} />, { at: '/', path: '/' })
  const link = await screen.findByRole('link', { name: /Morning job hunt/ })
  expect(link).toHaveAttribute('href', '/automations/runs/r1')
  expect(
    screen.getByRole('progressbar', { name: 'Morning job hunt progress' }),
  ).not.toHaveAttribute('aria-valuenow')
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/flow-runs', {
    params: { query: { status: 'running', limit: 3 } },
  })
  unmount()

  answer([])
  renderWithApp(<RunningNow collapsed={false} />, { at: '/', path: '/' })
  await new Promise((r) => setTimeout(r, 50))
  expect(screen.queryByRole('region', { name: 'Running now' })).toBeNull()
})

test('FitRing reads its value and clamps it', () => {
  renderWithApp(<FitRing value={128} />)
  expect(screen.getByRole('img', { name: 'Fit 100%' })).toHaveTextContent('100%')
})

test('ProgressBar exposes a known value, or none when indeterminate', () => {
  renderWithApp(
    <>
      <ProgressBar label="Known" value={60} />
      <ProgressBar label="Working" />
    </>,
  )
  expect(screen.getByRole('progressbar', { name: 'Known' })).toHaveAttribute('aria-valuenow', '60')
  expect(screen.getByRole('progressbar', { name: 'Working' })).not.toHaveAttribute('aria-valuenow')
})

test('FlowChain renders the steps in order', () => {
  renderWithApp(
    <FlowChain
      steps={[
        { label: 'Search', tone: 'info' },
        { label: 'Check', tone: 'warning' },
        { label: 'Save' },
      ]}
    />,
  )
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Search',
    'Check',
    'Save',
  ])
})
