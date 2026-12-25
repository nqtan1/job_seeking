import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RunPage } from '@/features/helpers/RunPage'
import { linkCitations, sourcesOf } from '@/features/helpers/report'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({ useMe: () => ({ data: { helpers_enabled: true } }) }))

const step = (node_id: string, position: number, status: string, output: object | null) => ({
  node_id,
  position,
  status,
  output,
  error_code: null,
  model: null,
  latency_ms: null,
  started_at: null,
  finished_at: null,
  events: [],
})
const waiting = {
  id: 'r1',
  flow_id: 'f1',
  flow_version_id: 'v1',
  trigger: 'manual',
  status: 'waiting',
  error_code: null,
  wake_at: null,
  created_at: '2026-12-14T10:00:00Z',
  started_at: '2026-12-14T10:00:00Z',
  finished_at: null,
  inputs: { question: 'q' },
  job_id: null,
  result: null,
  steps: [
    step('research', 0, 'done', {
      report: 'x',
      sources: '1. Example research: https://example.test/a',
    }),
    step('review', 1, 'waiting', {
      kind: 'review',
      value:
        'Solar grew [1]. [Click me](https://evil.example/x) <img src=x onerror=alert(1)> [2025]',
      instructions: 'Check the year.',
    }),
  ],
  handoffs: [
    {
      edge_id: 'e1',
      from_node: 'research',
      to_node: 'review',
      payload: {},
      truncated: false,
    },
  ],
}

function serve(run: () => object) {
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url === '/api/v1/flow-runs/{run_id}' ? run() : [],
  }))
}
const open = () => renderWithApp(<RunPage />, { at: '/runs/r1', path: '/runs/:runId' })

test('report text: citations link to their source; only http(s) sources are links', () => {
  expect(linkCitations('a [1] b [1, 3] c [2025]\n- [2, 1] d', 2)).toBe(
    'a[1](#source-1) b \\[[1](#source-1), 3\\] c \\[2025\\]\n- [2](#source-2) [1](#source-1) d',
  )
  expect(sourcesOf('1. A: title: https://a.test\nbad: javascript:alert(1)')).toEqual([
    { n: 1, title: 'A: title', url: 'https://a.test' },
    { n: 2, title: 'bad: javascript:alert(1)', url: null },
  ])
})

test('review: the text with sources and warnings, approve once, a 409 reloads and says so', async () => {
  let run: object = waiting
  serve(() => run)
  let answer: (v: object) => void = () => {}
  mocks.POST.mockImplementation(() => new Promise((done) => (answer = done)))
  open()

  const panel = within(await screen.findByRole('region', { name: 'Your review' }))
  expect(panel.getByText('Check the year.')).toBeInTheDocument()
  const cited = panel.getByRole('link', { name: '1' }).getAttribute('href') ?? ''
  const source = panel.getByRole('link', { name: 'Example research' })
  expect(source.closest('li')).toHaveAttribute('id', cited.slice(1)) // the mark leads to its source
  expect(source).toHaveAttribute('rel', 'noopener noreferrer')
  // a page's link shows where it leads, and its HTML is text
  expect(panel.getByRole('link', { name: 'https://evil.example/x' })).toBeInTheDocument()
  expect(document.querySelector('img')).toBeNull()

  await userEvent.click(panel.getByRole('button', { name: 'Approve' }))
  expect(panel.getByRole('button', { name: 'Approve' })).toBeDisabled()
  expect(panel.getByRole('button', { name: 'Reject' })).toBeDisabled()
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/flow-runs/{run_id}/review', {
    params: { path: { run_id: 'r1' } },
    body: { node_id: 'review', decision: 'approve' },
  })

  run = { ...waiting, status: 'done', result: { report: 'Decided elsewhere' } } // another tab
  answer({ error: { status: 409, code: 'conflict' }, response: { status: 409 } })
  expect(await screen.findByRole('alert')).toHaveTextContent('already decided')
  await waitFor(() =>
    expect(screen.queryByRole('region', { name: 'Your review' })).not.toBeInTheDocument(),
  )
})

test('review: edit then approve sends the new text; reject sends the note', async () => {
  serve(() => waiting)
  mocks.POST.mockResolvedValue({ data: waiting })
  const body = () => mocks.POST.mock.lastCall?.[1].body
  const { unmount } = open()
  let panel = within(await screen.findByRole('region', { name: 'Your review' }))
  await userEvent.click(panel.getByRole('button', { name: 'Edit' }))
  await userEvent.clear(panel.getByLabelText('Edit the text'))
  await userEvent.type(panel.getByLabelText('Edit the text'), 'Better.')
  await userEvent.click(panel.getByRole('button', { name: 'Approve this version' }))
  expect(body()).toEqual({ node_id: 'review', decision: 'approve', value: 'Better.' })
  unmount()

  open()
  panel = within(await screen.findByRole('region', { name: 'Your review' }))
  await userEvent.click(panel.getByRole('button', { name: 'Reject' }))
  await userEvent.type(panel.getByLabelText(/What is wrong/), 'Too vague')
  await userEvent.click(panel.getByRole('button', { name: 'Reject this result' }))
  expect(body()).toEqual({ node_id: 'review', decision: 'reject', note: 'Too vague' })
})
