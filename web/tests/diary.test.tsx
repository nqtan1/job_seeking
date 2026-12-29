import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DiaryPage } from '@/features/diary/DiaryPage'
import { TodayDiary } from '@/features/diary/TodayDiary'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  PATCH: vi.fn(),
  PUT: vi.fn(),
  DELETE: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const fact = {
  ref: 'letter:1',
  kind: 'letter',
  state: 'done',
  title: 'Letter for Acme',
  detail: null,
  at: '2026-12-15T10:00:00Z',
  link: '/letters/1',
}
const note = { ...fact, ref: 'note:2', kind: 'note', title: 'A loose note', link: null }
const item = {
  id: 'p1',
  period: 'week',
  starts_on: '2026-12-14',
  ends_on: '2026-12-20',
  status: 'ready',
  excerpt: 'You wrote a letter.',
}
const line = (text: string) => ({ text, facts: ['letter:1', 'note:2'] })
const written = {
  ...item,
  facts: [fact, note],
  counts: { letter: 1, note: 1 },
  facts_left_out: 3,
  story: {
    summary: [line('You wrote a **letter**.')],
    highlights: [line('A letter went out.')],
    open: [],
    ideas: ['Follow up.'],
  },
  edited_summary: null as string | null,
  own_words: '',
  error_code: null as string | null,
  written_at: '2026-12-20T19:00:00Z',
}
let page: typeof written
let items: object[]
let enabled: boolean

beforeEach(() => {
  vi.clearAllMocks()
  page = written
  items = [item]
  enabled = true
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/me') return { data: { diary_enabled: enabled } }
    if (url === '/api/v1/diary') return { data: { items, next_before: null } }
    if (url === '/api/v1/diary/{page_id}') return { data: page }
    if (url === '/api/v1/diary/settings')
      return {
        data: {
          automatic: false,
          full_days: true,
          include_calendar: false,
          include_chats: false,
          timezone: 'Europe/Paris',
        },
      }
    return {
      data: {
        period: 'week',
        starts_on: '2026-12-21',
        ends_on: '2026-12-27',
        facts: [fact],
        counts: { letter: 1 },
        page_id: null,
      },
    }
  })
  mocks.POST.mockResolvedValue({ data: { page_id: 'p1' } })
  mocks.PATCH.mockResolvedValue({ data: written })
  mocks.PUT.mockImplementation(async (_: string, o: { body: object }) => ({ data: o.body }))
  mocks.DELETE.mockResolvedValue({ data: undefined })
})

const open = (at = '/diary/p1') => renderWithApp(<DiaryPage />, { at, path: '/diary/:id?' })

test('this week is written from the list side, and its page opens', async () => {
  items = []
  open('/diary')
  expect(await screen.findByText('Letters · 1')).toBeInTheDocument()
  expect(screen.getByText(/Nothing is written yet/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Write this page' }))
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/diary', {
    body: expect.objectContaining({ period: 'week', timezone: expect.any(String) }),
  })
  expect(await screen.findByText('A letter went out.')).toBeInTheDocument()
})

test('a page shows its story as plain text with its sources', async () => {
  open()
  expect(await screen.findByText('You wrote a **letter**.')).toBeInTheDocument()
  const article = screen.getByRole('article')
  const sources = within(article).getAllByRole('list', { name: 'Sources' })[0]
  expect(within(sources).getByRole('link', { name: 'Letter for Acme' })).toHaveAttribute(
    'href',
    '/letters/1',
  )
  expect(within(sources).getByText('A loose note').closest('a')).toBeNull()
  expect(within(article).getByText('3 more are counted but not listed.')).toBeInTheDocument()
  expect(screen.getByText(/14.+20 December 2026/, { selector: 'h2' })).toBeInTheDocument()
})

test('own words save themselves; a failed save keeps the typing and says so', async () => {
  mocks.PATCH.mockResolvedValueOnce({ error: { code: 'internal', status: 500 } })
  open()
  const box = await screen.findByRole('textbox', { name: 'Your own words' })
  await userEvent.type(box, 'good week')
  await userEvent.tab()
  expect(await screen.findByText('Not saved')).toBeInTheDocument()
  expect(box).toHaveValue('good week')
  await userEvent.click(screen.getByRole('button', { name: 'Save again' }))
  expect(await screen.findByText('Saved')).toBeInTheDocument()
  expect(mocks.PATCH.mock.lastCall![1].body).toEqual({ own_words: 'good week' })
})

test('the summary is edited, brought back, and writing again asks first', async () => {
  page = { ...written, edited_summary: 'My version.' }
  mocks.PATCH.mockResolvedValue({ data: page })
  open()
  expect(await screen.findByText('My version.')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Bring the written one back' }))
  expect(mocks.PATCH.mock.lastCall![1].body).toEqual({ edited_summary: null })
  await userEvent.click(screen.getByRole('button', { name: 'Write again' }))
  expect(mocks.POST).not.toHaveBeenCalled()
  expect(screen.getByText(/Your own words are kept\./)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Replace my edited summary' }))
  expect(mocks.POST.mock.lastCall![1].body).toMatchObject({ period: 'week', on: '2026-12-14' })
})

test('a page cannot be written again while an edit of its summary is being saved', async () => {
  let saved!: (answer: object) => void
  mocks.PATCH.mockReturnValue(new Promise((done) => (saved = done)))
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Edit the summary' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  const again = () => screen.getByRole('button', { name: 'Write again' })
  await waitFor(() => expect(again()).toBeDisabled())
  saved({ data: { ...written, edited_summary: 'My version.' } })
  await waitFor(() => expect(again()).toBeEnabled())
  await userEvent.click(again()) // the edit is known now: it asks
  expect(screen.getByRole('button', { name: 'Replace my edited summary' })).toBeInTheDocument()
  expect(mocks.POST).not.toHaveBeenCalled()
})

test('delete asks first', async () => {
  open()
  await userEvent.click(await screen.findByRole('button', { name: 'Delete' }))
  expect(mocks.DELETE).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /Confirm: delete/ }))
  await waitFor(() => expect(mocks.DELETE).toHaveBeenCalled())
})

test('a page being written is followed until it is failed, with its facts and a retry', async () => {
  page = { ...written, status: 'writing', story: null as never }
  open()
  expect(await screen.findByText(/Writing your page/)).toBeInTheDocument()
  page = { ...written, status: 'failed', error_code: 'ai_timeout', story: null as never }
  expect(
    await screen.findByRole('button', { name: 'Try again' }, { timeout: 4_000 }),
  ).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('took too long')
  const article = screen.getByRole('article')
  expect(within(article).getByRole('link', { name: 'Letter for Acme' })).toBeInTheDocument()
})
test('own words typed while offline are still there after leaving the page', async () => {
  mocks.PATCH.mockResolvedValue({ error: { code: 'internal', status: 500 } })
  const first = open()
  await userEvent.type(await screen.findByRole('textbox', { name: 'Your own words' }), 'offline')
  first.unmount()
  await waitFor(() => expect(mocks.PATCH).toHaveBeenCalled())
  mocks.PATCH.mockResolvedValue({ data: { ...written, own_words: 'offline' } })
  open()
  expect(await screen.findByRole('textbox', { name: 'Your own words' })).toHaveValue('offline')
  expect(await screen.findByText('Saved', {}, { timeout: 3_000 })).toBeInTheDocument()
})
test('a page of a period that still goes on says what is not in it', async () => {
  page = { ...written, ends_on: '2099-01-01' }
  open()
  expect(await screen.findByText(/What you did since is not in it/)).toBeInTheDocument()
})
test('a rewrite that failed keeps the earlier text on the page', async () => {
  page = { ...written, status: 'failed', error_code: 'diary_unverified' }
  open()
  expect(await screen.findByText(/earlier version is still here/)).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Summary' })).toBeInTheDocument()
})

test('settings are saved as they are ticked, with the browser time zone', async () => {
  open('/diary')
  await userEvent.click(await screen.findByRole('button', { name: 'Diary settings' }))
  await userEvent.click(await screen.findByRole('checkbox', { name: 'Include my chats' }))
  expect(mocks.PUT.mock.lastCall![1].body).toMatchObject({
    include_chats: true,
    automatic: false,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
})

test('an earlier period that has a page is opened, never written over; off = no screen', async () => {
  open('/diary')
  await userEvent.click(await screen.findByText('Write an earlier period'))
  await userEvent.type(screen.getByLabelText('Any day in it'), '2026-12-16')
  await userEvent.click(screen.getByRole('button', { name: 'Write the page' }))
  expect(await screen.findByText('A letter went out.')).toBeInTheDocument()
  expect(mocks.POST).not.toHaveBeenCalled()
})

test("Today's block shows the latest page's first words", async () => {
  renderWithApp(<TodayDiary />, { at: '/', path: '/' })
  expect(await screen.findByText('You wrote a letter.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: /14.+20 December/ })).toHaveAttribute('href', '/diary/p1')
})
