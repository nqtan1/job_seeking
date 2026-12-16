import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { inPlace, navFor, tabsFor } from '@/app/nav'
import { routes } from '@/app/routes'
import { preloadRoutes } from './utils'

const state = vi.hoisted(() => ({ user: undefined as unknown, me: { is_admin: false } as object }))
vi.mock('@/lib/auth', () => ({ useAuthUser: () => state.user, signOut: vi.fn() }))
vi.mock('@/features/auth/SessionGuard', () => ({ SessionGuard: () => null }))
vi.mock('@/app/RunningNow', () => ({ RunningNow: () => null }))
vi.mock('@/features/coach/ChatPage', () => ({ ChatPage: () => <h1>Coach</h1> }))
vi.mock('@/features/today/TodayPage', () => ({ TodayPage: () => <h1>Next step</h1> }))
const recent = vi.hoisted(() => ({ chats: [] as unknown[], letters: [] as unknown[] }))
vi.mock('@/features/coach/api', () => ({ useChats: () => ({ data: recent.chats }) }))
vi.mock('@/features/letters/api', () => ({ useLetters: () => ({ data: recent.letters }) }))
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
vi.mock('@/features/fit/FitPage', () => ({ FitPage: () => <h1>Fit</h1> }))
vi.mock('@/features/helpers/AutomationsPage', () => ({ AutomationsPage: () => <h1>Flows</h1> }))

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

test('signed in: index is Home, the menu lists the Job search group, Jobs opens /jobs, CV has no tab row without review, /signin bounces home', async () => {
  state.user = { email: 'a@b.co' }
  const { unmount } = open('/')
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: 'Section' })).not.toBeInTheDocument()
  const main = screen.getByRole('navigation', { name: 'Main' })
  expect(links(main)).toEqual([
    'Ask the Assistant',
    'Home',
    'Jobs',
    'Applications1',
    'CV',
    'Letters',
  ]) // helpers off
  expect(links(within(main).getByRole('group', { name: 'Job search' }))).toHaveLength(4)
  // the follow-up badge counts the application sent more than a week ago
  expect(within(main).getByRole('img', { name: '1 to follow up' })).toBeInTheDocument()
  expect(within(main).getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
  within(main).getByRole('link', { name: 'Jobs' }).click()
  expect(await screen.findByRole('heading', { name: 'Jobs' })).toBeInTheDocument()
  expect(links(screen.getByRole('navigation', { name: 'Section' }))).toEqual(['Saved', 'Radar'])
  unmount()

  open('/profile')
  expect(await screen.findByRole('heading', { name: 'Profile' })).toBeInTheDocument()
  expect(screen.queryByRole('navigation', { name: 'Section' })).not.toBeInTheDocument() // review off
  const cv = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', {
    name: 'CV',
  })
  expect(cv).toHaveAttribute('aria-current', 'page')
  unmount()

  open('/signin')
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
})

test('an unknown address shows Page not found inside the shell, with a way Home', async () => {
  state.user = { email: 'a@b.co' }
  open('/no-such-page')
  expect(await screen.findByText('Page not found')).toBeInTheDocument()
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument() // the menu stays
  await userEvent.click(screen.getByRole('link', { name: 'Go to Home' }))
  expect(await screen.findByRole('heading', { name: 'Next step' })).toBeInTheDocument()
})

test('exactly one menu row is current on every page of the table (the chat lights the Ask row)', () => {
  expect(tabsFor({}, '/jobs')?.map((t) => t.to)).toEqual(['/jobs', '/radar'])
  expect(tabsFor({}, '/automations/runs/r1')).toBeUndefined()
  const rows = navFor({ helpers_enabled: true, results_enabled: true })
  const table: [string, string | undefined][] = [
    ['/', 'nav.today'],
    ['/jobs/j1/fit', 'nav.jobs'],
    ['/radar', 'nav.jobs'],
    ['/tracker/proof', 'nav.applications'],
    ['/cv-review/r1', 'nav.cv'],
    ['/letters/l1', 'nav.letters'],
    ['/results', 'nav.results'],
    ['/studio', 'nav.agents'],
    ['/agent-tools', 'nav.agents'],
    ['/accounts', 'nav.agents'],
    ['/tools/fit', 'nav.agents'],
    ['/helpers/a1', 'nav.agents'],
    ['/automations/f1', 'nav.flows'],
    ['/automations/runs/r1', 'nav.activity'],
    ['/activity', 'nav.activity'],
    ['/chat/c1', undefined],
  ]
  for (const [path, label] of table)
    expect([path, rows.filter((r) => inPlace(r, path)).map((r) => r.label)]).toEqual([
      path,
      label ? [label] : [],
    ])
})

test('with helpers on: Results and the Automate group join the menu, the chat marks the Ask row, Flows keeps the Studio tabs', async () => {
  state.user = { email: 'a@b.co' }
  state.me = { is_admin: false, helpers_enabled: true, results_enabled: true }
  const { unmount } = open('/chat')
  expect(await screen.findByRole('heading', { name: 'Coach' })).toBeInTheDocument()
  const main = screen.getByRole('navigation', { name: 'Main' })
  expect(links(main).slice(2, 6)).toEqual(['Agents', 'Flows', 'Activity', 'Jobs'])
  expect(links(main).at(-1)).toBe('Results')
  expect(links(within(main).getByRole('group', { name: 'Automate' }))).toHaveLength(3)
  expect(main.querySelectorAll('[aria-current="page"]')).toHaveLength(1)
  expect(within(main).getByRole('link', { name: 'Ask the Assistant' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  unmount()

  open('/automations')
  const tabs = await screen.findByRole('navigation', { name: 'Section' })
  expect(links(tabs)).toEqual(['Overview', 'Agents', 'Flows', 'Tools', 'Accounts'])
  expect(
    within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Flows' }),
  ).toHaveAttribute('aria-current', 'page')
  state.me = { is_admin: false }
})

test('phone bar: four places and Menu, which opens the drawer; Escape and a link close it, focus back on Menu', async () => {
  state.user = { email: 'a@b.co' }
  open('/')
  const bar = await screen.findByRole('navigation', { name: 'Places' })
  expect(links(bar)).toEqual(['Home', 'Jobs', 'Chat', 'Applications'])
  const menu = within(bar).getByRole('button', { name: 'Menu' })
  await userEvent.click(menu)
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(2) // desktop + drawer
  await userEvent.keyboard('{Escape}')
  expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
  expect(menu).toHaveFocus()
  await userEvent.click(menu)
  const drawer = screen.getAllByRole('navigation', { name: 'Main' })[1]
  await userEvent.click(within(drawer).getByRole('link', { name: 'Letters' }))
  expect(await screen.findByRole('heading', { name: 'Letters' })).toBeInTheDocument()
  expect(screen.getAllByRole('navigation', { name: 'Main' })).toHaveLength(1)
  expect(menu).toHaveFocus()
})

test('account menu: shows the email, opens settings, signs out', async () => {
  state.user = { email: 'a@b.co' }
  open('/')
  await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
  expect(screen.getByText('a@b.co', { selector: 'p' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Dark' }))
  expect(document.documentElement).toHaveClass('dark')
  expect(localStorage.getItem('theme')).toBe('dark')
  await userEvent.click(screen.getByRole('menuitem', { name: 'Settings' }))
  expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument()
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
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

test('sidebar chats: grouped by day, employer when known, letters stay out', async () => {
  state.user = { email: 'a@b.co' }
  const ago = (d: number) => new Date(Date.now() - d * 864e5).toISOString()
  recent.chats = [
    { id: 'c1', title: 'Prep', job_id: 'j1', updated_at: ago(0) },
    { id: 'c2', title: 'Old chat', job_id: null, updated_at: ago(30) },
  ]
  recent.letters = [
    { id: 'l1', job_id: null, content: { subject: 'Old letter' }, updated_at: ago(30) },
  ]
  open('/')
  const nav = await screen.findByRole('navigation', { name: 'Chats' })
  const heads = Array.from(nav.querySelectorAll('p')).map((p) => p.textContent)
  expect(heads).toEqual(['Today', 'Earlier'])
  expect(within(nav).getByRole('link', { name: /Prep/ })).toHaveTextContent('Café Acme')
  expect(within(nav).getByRole('link', { name: 'Old chat' })).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Old letter' })).not.toBeInTheDocument()
  recent.chats = []
  recent.letters = []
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
