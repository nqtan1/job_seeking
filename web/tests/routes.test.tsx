import { render, renderHook, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { useVoiceText } from '@/features/voice/messages'
import { preloadRoutes } from './utils'

const state = vi.hoisted(() => ({
  user: undefined as unknown,
  me: { is_admin: false, user: {} } as object,
}))
vi.mock('@/lib/auth', () => ({ useAuthUser: () => state.user, signOut: vi.fn() }))
vi.mock('@/features/auth/SessionGuard', () => ({ SessionGuard: () => null }))
vi.mock('@/features/coach/ChatPage', () => ({ ChatPage: () => <h1>Coach</h1> }))
vi.mock('@/features/today/Daybook', () => ({ DaybookToday: () => <h1>Next step</h1> }))
vi.mock('@/lib/inbox', () => ({ useToday: () => ({ data: 0 }) }))
vi.mock('@/features/tracker/api', () => ({
  useApplications: () => ({
    data: [
      { status: 'applied', applied_at: '2020-01-01T00:00:00Z' },
      { status: 'applied', applied_at: new Date().toISOString() },
    ],
  }),
}))
vi.mock('@/features/job-search/api', () => ({
  useJobs: () => ({ data: [{ id: 'j1', data: { company: { name: 'Café Acme' } } }] }),
}))
vi.mock('@/features/auth/SignIn', () => ({ SignIn: () => <h1>Sign in page</h1> }))
vi.mock('@/features/candidate/ProfilePage', () => ({ ProfilePage: () => <h1>Profile</h1> }))
vi.mock('@/features/job-search/JobsPage', () => ({ JobsPage: () => <h1>Jobs</h1> }))
vi.mock('@/features/radar/api', () => ({ useRadarStatus: () => ({ data: { new_matches: 0 } }) }))
vi.mock('@/lib/me', () => ({ useMe: () => ({ data: state.me }) }))
vi.mock('@/features/settings/api', () => ({ useSetLanguage: () => ({ mutate: vi.fn() }) }))
vi.mock('@/features/admin/AdminUsersPage', () => ({ AdminUsersPage: () => <h1>Users</h1> }))
vi.mock('@/features/settings/SettingsPage', () => ({ SettingsPage: () => <h1>Settings</h1> }))
vi.mock('@/features/tracker/TrackerPage', () => ({ TrackerPage: () => <h1>Tracker</h1> }))
vi.mock('@/features/letters/LettersPage', () => ({ LettersPage: () => <h1>Letters</h1> }))
vi.mock('@/features/letters/LetterPage', () => ({ LetterPage: () => <h1>Letter</h1> }))
vi.mock('@/features/agents/AgentsPage', () => ({ AgentsPage: () => <h1>Agents</h1> }))
vi.mock('@/features/automate/AutomatePage', () => ({ AutomatePage: () => <h1>Automate</h1> }))
vi.mock('@/features/library/LibraryPage', () => ({ LibraryPage: () => <h1>Library</h1> }))
vi.mock('@/features/tools/ToolsPage', () => ({ ToolsPage: () => <h1>Tools</h1> }))
vi.mock('@/features/fit/FitPage', () => ({ FitPage: () => <h1>Fit</h1> }))

beforeAll(() => preloadRoutes(routes), 60_000)

const open = (path: string) =>
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [path] })} />)

test('protected routes: loading while unresolved, redirect when signed out', async () => {
  state.user = undefined
  const { unmount } = open('/jobs')
  await waitFor(() => expect(screen.getByText('Loading…')).toBeInTheDocument())
  unmount()

  state.user = null
  open('/jobs')
  expect(await screen.findByText('Sign in page')).toBeInTheDocument()
})

const links = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('link')
    .map((a) => a.textContent)

test('signed in: index is Today, the masthead lists the places, /signin bounces home', async () => {
  state.user = { email: 'a@b.co' }
  const { unmount } = open('/')
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
  const main = screen.getByRole('navigation', { name: 'Main' })
  expect(links(main)).toEqual([
    'Today',
    'Work',
    'Job search',
    'Library',
    'Agents',
    'Automate',
    'Tools',
  ])
  expect(within(main).getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page')
  await userEvent.click(within(main).getByRole('link', { name: 'Job search' }))
  expect(await screen.findByRole('heading', { name: 'Jobs' })).toBeInTheDocument()
  unmount()

  open('/signin')
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
})

test('phone bar: Today, Work, Ask, Inbox and Menu; the Menu holds every place, a link closes it, focus back on Menu', async () => {
  state.user = { email: 'a@b.co' }
  state.me = { is_admin: true, user: {} }
  open('/')
  const bar = await screen.findByRole('navigation', { name: 'Places' })
  expect(links(bar)).toEqual(['Today', 'Work', 'Ask', 'Inbox'])
  expect(within(bar).getByRole('link', { name: 'Ask' })).toHaveAttribute('href', '/chat')
  const menu = within(bar).getByRole('button', { name: 'Menu' })
  await userEvent.click(menu)
  const sheet = screen.getByRole('dialog', { name: 'Menu' })
  expect(links(sheet)).toEqual([
    'Today',
    'Work',
    'Job search',
    'Library',
    'Agents',
    'Automate',
    'Tools',
    'Inbox',
    'Assistant',
    'Settings',
    'Admin',
  ])
  expect(within(sheet).getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  await userEvent.click(within(sheet).getByRole('link', { name: 'Settings' }))
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog', { name: 'Menu' })).toBeNull()
  expect(menu).toHaveFocus()
  state.me = { is_admin: false, user: {} }
})

test('an unknown address shows Page not found inside the shell, with a way Home', async () => {
  state.user = { email: 'a@b.co' }
  open('/no-such-page')
  expect(await screen.findByText('Page not found')).toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument() // the menu stays
  await userEvent.click(screen.getByRole('link', { name: 'Go to Home' }))
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
})

test('old addresses lead to their Daybook place', async () => {
  state.user = { email: 'a@b.co' }
  const table: [string, string, string][] = [
    ['/today', '/', 'Next step'],
    ['/studio', '/agents', 'Agents'],
    ['/helpers/a 1', '/agents?agent=a%201', 'Agents'],
    ['/agent-tools', '/tools', 'Tools'],
    ['/tools/web_search', '/tools?tool=web_search', 'Tools'],
    ['/automations', '/automate', 'Automate'],
    ['/activity', '/automate', 'Automate'],
    ['/results', '/library', 'Library'],
  ]
  for (const [from, to, heading] of table) {
    const router = createMemoryRouter(routes, { initialEntries: [from] })
    const { unmount } = render(<RouterProvider router={router} />)
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    const { pathname, search } = router.state.location
    expect([from, pathname + search]).toEqual([from, to])
    unmount()
  }
})

test('after sign-in the user returns to the page they asked for', async () => {
  state.user = null
  const router = createMemoryRouter(routes, { initialEntries: ['/tracker'] })
  render(<RouterProvider router={router} />)
  expect(await screen.findByText('Sign in page')).toBeInTheDocument()
  state.user = { email: 'a@b.co' }
  await router.navigate('/signin', { state: { from: { pathname: '/tracker' } } })
  expect(await screen.findByRole('heading', { name: 'Tracker' })).toBeInTheDocument()
})

test('legal notice is public: host shown, empty publisher lines hidden', async () => {
  state.user = null
  vi.stubEnv('VITE_LEGAL_PUBLISHER', '')
  vi.stubEnv('VITE_LEGAL_CONTACT', 'contact@example.com')
  open('/legal')
  expect(await screen.findByText(/Google Ireland Limited/)).toBeInTheDocument()
  expect(screen.queryByText(/Name:|Director of publication/)).toBeNull()
  expect(screen.getByRole('link', { name: 'contact@example.com' })).toHaveAttribute(
    'href',
    'mailto:contact@example.com',
  )
  const nav = screen.getByRole('navigation', { name: 'Legal' })
  expect(links(nav)).toEqual(['Terms of use', 'Legal notice', 'Privacy policy'])
  vi.unstubAllEnvs()
})

test('legal pages name the host and the AI vendor of the build, else the built-in texts', async () => {
  state.user = null
  const text = async (path: string, heading: string) => {
    const { unmount } = open(path)
    await screen.findByRole('heading', { name: heading })
    const out = screen.getByRole('main').textContent ?? ''
    unmount()
    return out
  }
  const all = async () =>
    [
      await text('/legal', 'Legal notice'),
      await text('/terms', 'Terms of use'),
      await text('/privacy', 'Privacy policy'),
    ].join(' ')

  vi.stubEnv('VITE_LEGAL_HOST', '')
  vi.stubEnv('VITE_LEGAL_AI', '')
  const builtIn = await all()
  expect(builtIn).toContain('Google Cloud and Firebase Hosting, operated by Google Ireland')
  expect(builtIn).toContain('(Google Gemini via Vertex AI)')
  expect(builtIn).toContain('data processing terms. AI features use Google Vertex AI in the EU.')
  expect(builtIn).toContain('sent to Google (Vertex AI, in the EU)')

  vi.stubEnv('VITE_LEGAL_HOST', 'Example Host, 1 Test Street')
  vi.stubEnv('VITE_LEGAL_AI', 'Example AI, in Testland')
  const named = await all()
  expect(named).toContain('hosting company: Example Host, 1 Test Street. Sign-in is run by Google')
  expect(named).toContain('AI features use: Example AI, in Testland.')
  expect(named).toContain('generated by AI (Example AI, in Testland)')
  expect(named).toContain('our AI provider (Example AI, in Testland)')
  expect(named).not.toMatch(/Vertex|Gemini|Google Cloud|Google Ireland|in the EU/)
  const { result } = renderHook(() => useVoiceText())
  for (const key of ['voice.note', 'talk.note'] as const) {
    expect(result.current(key)).toContain('our AI provider (Example AI, in Testland)')
  }
  vi.unstubAllEnvs()
})
