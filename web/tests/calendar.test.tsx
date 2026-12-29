import { act, fireEvent, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useLocation } from 'react-router'
import { Agenda } from '@/features/calendar/Agenda'
import { daysOf, parseDay, rangeOf } from '@/features/calendar/lib'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const at = (day: string, hm: string) => new Date(`${day}T${hm}:00`).toISOString()
const ITEMS = [
  {
    id: 'e1',
    title: 'Dentist',
    color: 'tomato',
    source: 'google',
    status: 'busy',
    starts_at: at('2026-12-21', '09:00'),
    ends_at: at('2026-12-21', '10:00'),
  },
  {
    id: 'b1',
    title: 'Write report',
    source: 'block',
    status: 'proposed',
    starts_at: at('2026-12-23', '14:00'),
    ends_at: at('2026-12-23', '15:30'),
  },
]
let connected = true
beforeEach(() => {
  vi.clearAllMocks()
  connected = true
  mocks.GET.mockImplementation(async () => ({
    data: { connected, google: connected ? 'on' : 'off', items: connected ? ITEMS : [] },
  }))
})

function Where() {
  const { search } = useLocation()
  return <p data-testid="where">{search}</p>
}
const open = (search: string, next: { title: string; at: string }[] = []) =>
  renderWithApp(
    <>
      <Agenda next={next} />
      <Where />
    </>,
    { at: `/${search}`, path: '/' },
  )
const asked = () => {
  const { start, end } = mocks.GET.mock.calls.at(-1)![1].params.query
  return (new Date(end).getTime() - new Date(start).getTime()) / 864e5
}

test('the date helpers make a day, a Monday-first week and a month of six weeks (within 45 days)', () => {
  const d = parseDay('2026-12-21')
  expect(daysOf(rangeOf('day', d))).toHaveLength(1)
  const week = daysOf(rangeOf('week', d))
  expect([week.length, week[0]!.getDay(), week[6]!.getDay()]).toEqual([7, 1, 0])
  expect(daysOf(rangeOf('month', d))).toHaveLength(42)
  expect(parseDay('2026-02-31', d).getTime()).not.toBe(parseDay('2026-02-28').getTime()) // not a real day: today
})

test('day, week and month change in place from one read; a day of the month opens the day', async () => {
  const user = userEvent.setup()
  open('?date=2026-12-21')
  expect(await screen.findByText('Dentist')).toBeInTheDocument()
  expect(screen.queryByText(/Write report/)).not.toBeInTheDocument() // the 23rd is not today's view
  expect(screen.getByText('Dentist').closest('li')).toHaveStyle({ '--event': 'var(--cal-tomato)' })
  expect(asked()).toBe(42) // the month's six weeks hold the day and the week

  await user.click(screen.getByRole('button', { name: 'Week' }))
  expect(await screen.findByText(/Write report/)).toBeInTheDocument()
  expect(screen.getByText(/·\s*planned/)).toBeInTheDocument() // a proposed block says so

  await user.click(screen.getByRole('button', { name: 'Month' }))
  const cell = await screen.findByRole('button', { name: /Open .*23/ })
  expect(within(cell).getByText(/Write report/)).toBeInTheDocument()
  await user.click(cell)
  expect(screen.getByTestId('where')).toHaveTextContent('date=2026-12-23')
  expect(screen.getByTestId('where')).not.toHaveTextContent('view=')
  expect(await screen.findByText(/Write report/)).toBeInTheDocument()
  expect(mocks.GET).toHaveBeenCalledTimes(1)
})

test('an empty today says what comes next; another day does not', async () => {
  connected = false
  const next = [{ title: 'Standup', at: new Date(Date.now() + 3 * 864e5).toISOString() }]
  const { unmount } = open('', next)
  expect(await screen.findByText(/^Next: Standup, /)).toBeInTheDocument()
  unmount()
  open('?date=2026-01-05', next)
  expect(await screen.findByText('Nothing planned.')).toBeInTheDocument()
  expect(screen.queryByText(/Standup/)).not.toBeInTheDocument()
})

test('not connected: the agenda says so and points to Tools', async () => {
  connected = false
  open('?date=2026-12-21')
  expect(await screen.findByRole('link', { name: 'Open Tools.' })).toHaveAttribute('href', '/tools')
})

test.each([
  ['expired', /no longer connected/],
  ['down', /not answering/],
])('Google %s: the agenda says so, and never that the day is free', async (google, said) => {
  mocks.GET.mockResolvedValue({ data: { connected: false, google, items: [] } })
  open('?date=2026-12-21')
  expect(await screen.findByText(said)).toBeInTheDocument()
  expect(screen.queryByText('Nothing planned.')).not.toBeInTheDocument()
  expect(screen.queryByText(/Connect Google Calendar to see/)).not.toBeInTheDocument()
  const again = screen.queryByRole('link', { name: 'Connect again.' })
  if (google === 'expired') expect(again).toHaveAttribute('href', '/tools?connect=google')
  else expect(again).toBeNull()
})

test('today shows the current time between what has started and what is to come; other days do not', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T11:20:00') })
  try {
    const early = {
      ...ITEMS[0]!,
      starts_at: at('2026-12-23', '09:00'),
      ends_at: at('2026-12-23', '10:00'),
    }
    mocks.GET.mockResolvedValue({ data: { connected: true, items: [early, ITEMS[1]] } })
    const { unmount } = open('')
    await screen.findByText('Dentist')
    const lines = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toMatch(/Dentist/)
    expect(lines[1]).toMatch(/^Now.*11:20/)
    expect(lines[2]).toMatch(/Write report/)
    unmount()

    // an event going on holds the line: it is not over (14:02 in 14:00–15:30)
    vi.setSystemTime(new Date('2026-12-23T14:02:00'))
    const during = open('')
    await screen.findByText('Dentist')
    const now = screen.getAllByRole('listitem').map((li) => li.textContent)
    expect(now).toHaveLength(2)
    expect(now[1]).toMatch(/Now.*02.*Write report/)
    during.unmount()

    // over: the line stands under it
    vi.setSystemTime(new Date('2026-12-23T15:30:00'))
    const after = open('')
    await screen.findByText('Dentist')
    expect(screen.getAllByRole('listitem').at(-1)!.textContent).toMatch(/^Now/)
    after.unmount()

    open('?view=week&date=2026-12-23') // seven days, one line
    await screen.findByText('Dentist')
    expect(screen.getAllByText('Now')).toHaveLength(1)
  } finally {
    vi.useRealTimers()
  }
})

test('the agenda follows the current time, but not while the person looks elsewhere', async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval'],
    now: new Date('2026-12-23T11:20:00'),
  })
  // no layout in jsdom: the red line stands 500 px under the top of its block
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: Element,
  ) {
    return new DOMRect(0, this.hasAttribute('data-now') ? 500 : 0)
  })
  try {
    open('')
    await screen.findByText(/Write report/)
    const box = screen.getByRole('group', { name: 'Calendar' })
    expect(box.scrollTop).toBeGreaterThan(0)
    box.scrollTop = 5
    fireEvent.wheel(box)
    act(() => void vi.advanceTimersByTime(60_000))
    expect(box.scrollTop).toBe(5)
    act(() => void vi.advanceTimersByTime(90_000))
    expect(box.scrollTop).toBeGreaterThan(5)
  } finally {
    rect.mockRestore()
    vi.useRealTimers()
  }
})
