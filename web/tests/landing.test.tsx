import { fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { HeroDemo } from '@/features/landing/HeroDemo'
import { TryDemo } from '@/features/landing/TryDemo'
import { registerMessages } from '@/i18n'
import { landing } from '@/i18n/messages/landing'

vi.mock('@/lib/auth', () => ({ useAuthUser: () => null, signOut: vi.fn() }))
const api = vi.hoisted(() => ({ POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api }))
vi.mock('@/features/auth/SignIn', () => ({ SignIn: () => <h1>Sign in page</h1> }))

const open = (path: string) =>
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)

test('a visitor at / sees the public page; deep links still go to sign-in', async () => {
  const { unmount } = open('/')
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('personal assistant')
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  expect(screen.getByRole('complementary', { name: 'Example run' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Try it free' })).toHaveAttribute('href', '#try')
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/signin')
  for (const a of screen.getAllByRole('link', { name: 'Sign up free' }))
    expect(a).toHaveAttribute('href', '/signin')
  expect(screen.getByRole('region', { name: 'Try it free' })).toHaveTextContent(
    'Free try: 1 run, no account needed. Sign up free to keep the result and run it again.',
  )
  unmount()

  open('/jobs')
  expect(await screen.findByText('Sign in page')).toBeInTheDocument()
})

registerMessages(landing)
const tryIt = () => render(<TryDemo />, { wrapper: MemoryRouter })
const ran = (kind: 'plan' | 'answer', at: number) => ({ at, kind, status: 'done', ms: 900 })

test('one live try per browser: the answer, its steps, then sign up to keep it', async () => {
  localStorage.clear()
  api.POST.mockResolvedValue({
    data: { result: { risk: 'high', signs: ['Unpaid trial week'] }, events: [ran('answer', 0)] },
  })
  const first = tryIt()
  expect((screen.getByLabelText('Job ad') as HTMLTextAreaElement).value).toContain('Unpaid trial')
  fireEvent.click(screen.getByRole('button', { name: 'Run it' }))
  expect(await screen.findByText('Unpaid trial week')).toBeInTheDocument()
  expect(screen.getByText('High')).toBeInTheDocument()
  expect(screen.getByText('Wrote the answer')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Save this result: sign up' })).toHaveAttribute(
    'href',
    '/signin',
  )
  expect(api.POST).toHaveBeenCalledWith('/api/v1/demo/run', {
    body: { text: expect.stringContaining('Sales Ninja') },
  })
  expect(sessionStorage.getItem('demo-result')).toContain('Unpaid trial week')
  first.unmount()

  tryIt() // the same browser again: the recorded run, no button
  expect(screen.getByText('Recorded example')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Run it' })).toBeNull()
})

test('a full or failing try replays the recorded run instead', async () => {
  localStorage.clear()
  for (const [response, text] of [
    [{ status: 429 }, 'The free try is full for today.'],
    [{ status: 404 }, 'The free try is not available right now.'],
  ] as const) {
    api.POST.mockResolvedValueOnce({ error: { code: 'x' }, response })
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
  render(<HeroDemo />, { wrapper: MemoryRouter })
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
