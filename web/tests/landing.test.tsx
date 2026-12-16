import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { APP_NAME } from '@/lib/brand'
import html from '../index.html?raw'
import manifest from '../public/manifest.webmanifest?raw'
import { HeroDemo } from '@/features/landing/HeroDemo'
import { TryDemo } from '@/features/landing/TryDemo'
import { registerMessages } from '@/i18n'
import { preloadRoutes } from './utils'
import { landing } from '@/i18n/messages/landing'

vi.mock('@/lib/auth', () => ({ useAuthUser: () => null, signOut: vi.fn() }))
const api = vi.hoisted(() => ({ POST: vi.fn(), GET: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api }))
vi.mock('@/features/auth/SignIn', () => ({ SignIn: () => <h1>Sign in page</h1> }))

// pages are lazy chunks: compile them once, so a cold transform never eats a test's 1 s wait
beforeAll(
  () => Promise.all([preloadRoutes(routes), import('@/features/landing/LandingPage')]),
  60_000,
)

const open = (path: string, status = { enabled: true, results: true }) => {
  api.GET.mockResolvedValue({ data: status })
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />
    </QueryClientProvider>,
  )
}

test('a visitor at / sees the public page; deep links still go to sign-in', async () => {
  const off = open('/', { enabled: false, results: false })
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(
    'You review and decide',
  )
  // the free try and the Results pitch are off: neither is promised
  expect(screen.queryByRole('link', { name: 'Try it free' })).not.toBeInTheDocument()
  expect(screen.queryByRole('region', { name: 'Try it free' })).not.toBeInTheDocument()
  expect(screen.queryByText('See every step, keep every result')).not.toBeInTheDocument()
  off.unmount()

  const { unmount } = open('/')
  expect(await screen.findByRole('link', { name: 'Try it free' })).toHaveAttribute('href', '#try')
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('complementary', { name: 'Example run' })).toBeInTheDocument()
  expect(screen.getByText('See every step, keep every result')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/signin')
  for (const a of screen.getAllByRole('link', { name: 'Sign up free' }))
    expect(a).toHaveAttribute('href', '/signin?mode=signup')
  // the free try comes right after the hero
  const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-labelledby'))
  expect(regions.slice(0, 2)).toEqual(['landing-title', 'landing-try'])
  expect(screen.getByRole('region', { name: 'Try it free' })).toHaveTextContent(
    'Free try: 1 run, no account needed. Sign up free to keep the result and run it again.',
  )
  unmount()

  open('/jobs')
  expect(await screen.findByText('Sign in page')).toBeInTheDocument()
})

test('the files that cannot import the app name repeat it', () => {
  expect(html).toContain(`<title>${APP_NAME}</title>`)
  expect(JSON.parse(manifest)).toMatchObject({ name: APP_NAME, short_name: APP_NAME })
})

registerMessages(landing)
const tryIt = () => render(<TryDemo />, { wrapper: MemoryRouter })
const ran = (kind: 'plan' | 'answer', at: number) => ({ at, kind, status: 'done', ms: 900 })

test('one live try per browser: the answer, its steps, then sign up to keep it', async () => {
  localStorage.clear()
  api.POST.mockResolvedValue({
    data: {
      result: { risk: 'high', signs: ['Unpaid trial week'] },
      events: [
        {
          ...ran('plan', 0),
          kind: 'tool',
          tool: 'web_search',
          search_suggestions_html: '<p>G</p>',
        },
        ran('answer', 1),
      ],
    },
  })
  const first = tryIt()
  expect((screen.getByLabelText('Job ad') as HTMLTextAreaElement).value).toContain('Unpaid trial')
  fireEvent.click(screen.getByRole('button', { name: 'Run it' }))
  expect(await screen.findByText('Unpaid trial week', {}, { timeout: 2000 })).toBeInTheDocument()
  expect(screen.getByText('High')).toBeInTheDocument()
  expect(screen.getByText('Wrote the answer')).toBeInTheDocument()
  // Google's Search Suggestions, required with a grounded answer, in a sandboxed frame
  const chip = screen.getByTitle('Google Search suggestions')
  expect(chip).toHaveAttribute('srcdoc', '<p>G</p>')
  expect(chip).toHaveAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox')
  expect(screen.getByRole('link', { name: 'Save this result: sign up' })).toHaveAttribute(
    'href',
    '/signin?mode=signup',
  )
  expect(screen.getAllByText('Answer written by AI. It can be wrong.')).toHaveLength(2)
  expect(screen.getByLabelText('Job ad')).toHaveAccessibleDescription(/not stored on our servers/)
  expect(api.POST).toHaveBeenCalledWith('/api/v1/demo/run', {
    body: { text: expect.stringContaining('Sales Ninja') },
  })
  expect(sessionStorage.getItem('demo-result')).toContain('Unpaid trial week')
  first.unmount()

  tryIt() // the same browser again: the recorded run, no button
  expect(screen.getByText('Recorded example')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Run it' })).toBeNull()
})

test('the answer plays its steps one by one, then the verdict', async () => {
  localStorage.clear()
  vi.useFakeTimers()
  api.POST.mockResolvedValue({
    data: { result: { risk: 'low', signs: [] }, events: [ran('plan', 0), ran('answer', 1)] },
  })
  tryIt()
  fireEvent.click(screen.getByRole('button', { name: 'Run it' }))
  await act(async () => {}) // the answer arrives
  expect(screen.queryByText('Low')).toBeNull()
  act(() => vi.advanceTimersByTime(500))
  expect(screen.queryByText('Wrote the answer')).toBeNull() // still writing it
  expect(screen.queryByText('Low')).toBeNull()
  act(() => vi.advanceTimersByTime(500))
  expect(screen.getByText('Wrote the answer')).toBeInTheDocument()
  expect(screen.getByText('Low')).toBeInTheDocument()
  vi.useRealTimers()
})

test('busy: try again shortly; a full or failing try replays the recorded run instead', async () => {
  localStorage.clear()
  api.POST.mockResolvedValueOnce({ error: { code: 'rate_limited' }, response: { status: 429 } })
  const busy = tryIt()
  fireEvent.click(screen.getByRole('button', { name: 'Run it' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Busy right now')
  expect(screen.getByRole('button', { name: 'Run it' })).toBeEnabled() // not spent
  busy.unmount()
  for (const [error, response, text] of [
    [{ code: 'quota_exceeded' }, { status: 429 }, 'The free try is full for today.'],
    [{ code: 'not_found' }, { status: 404 }, 'The free try is not available right now.'],
  ] as const) {
    api.POST.mockResolvedValueOnce({ error, response })
    const view = tryIt()
    fireEvent.click(screen.getByRole('button', { name: 'Run it' }))
    expect(await screen.findByText(text, { exact: false })).toBeInTheDocument()
    expect(screen.getByText('Recorded example')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(3) // steps + signs
    view.unmount()
  }
  expect(localStorage.getItem('demo-used')).toBeNull() // a refused try is not spent
})

test('the hero plays an example run; with reduced motion it shows the finished run', () => {
  const still = vi.fn(() => ({ matches: true }))
  vi.stubGlobal('matchMedia', still)
  render(<HeroDemo tryable />, { wrapper: MemoryRouter })
  const card = screen.getByRole('complementary', { name: 'Example run' })
  // nothing hidden from screen readers: the 3 steps and the 2 signs
  expect(within(card).getAllByRole('listitem')).toHaveLength(5)
  expect(card).toHaveTextContent('Wrote the answer')
  expect(card).toHaveTextContent('High')
  expect(card).toHaveTextContent('Unpaid trial week, then commission only')
  expect(card).toHaveTextContent('Asks for your ID and bank details')
  expect(screen.getByRole('link', { name: 'Try it yourself' })).toHaveAttribute('href', '#try')
  expect(still).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)')
  vi.unstubAllGlobals()
})
