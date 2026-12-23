import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { loadLang, setLang } from '@/i18n'
import { regionsOf, sceneOn, yearFrom } from '@/features/seasons/calendar'
import { Season } from '@/features/seasons/Season'
import { SeasonChoice } from '@/features/seasons/SeasonChoice'

const show = vi.hoisted(() => ({ start: vi.fn(), fade: vi.fn() }))
vi.mock('@/features/seasons/shower', () => ({
  shower: (_: unknown, scene: string, done: () => void) => {
    show.start(scene)
    return { fade: () => (show.fade(), done()), stop: () => {} }
  },
}))

const iso = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
const plan = (from: Date, regions: ('asia' | 'europe')[]) =>
  yearFrom(from, regions).map((s) => `${iso(s.from)} ${iso(s.to)} ${s.scene}`)

test('2027 with both traditions: every day has one scene, festivals on their real dates', () => {
  expect(plan(new Date(2027, 0, 1), ['asia', 'europe'])).toEqual([
    '2027-01-01 2027-01-02 newyear',
    '2027-01-03 2027-01-29 winter',
    '2027-01-30 2027-02-12 tet', // Tết is 6 February 2027
    '2027-02-13 2027-02-28 winter',
    '2027-03-01 2027-03-20 spring',
    '2027-03-21 2027-03-29 easter', // Easter Sunday is 28 March 2027
    '2027-03-30 2027-05-31 spring',
    '2027-06-01 2027-08-31 summer',
    '2027-09-01 2027-09-07 autumn',
    '2027-09-08 2027-09-16 midautumn', // the full moon is on 15 September 2027
    '2027-09-17 2027-11-30 autumn',
    '2027-12-01 2027-12-26 christmas',
    '2027-12-27 2027-12-30 winter',
    '2027-12-31 2028-01-01 newyear',
  ])
})

test('each tradition brings only its own festivals; Tết 2030 follows Hanoi, not Beijing', () => {
  const noel = new Date(2027, 11, 24)
  const tet = new Date(2027, 1, 6)
  expect([sceneOn(noel, ['asia']), sceneOn(noel, ['europe'])]).toEqual(['winter', 'christmas'])
  expect([sceneOn(tet, ['europe']), sceneOn(tet, ['asia'])]).toEqual(['winter', 'tet'])
  // 2 February + 6 days (Beijing's date, the 3rd, would end on the 9th)
  expect(sceneOn(new Date(2030, 1, 8), ['asia'])).toBe('tet')
  expect(sceneOn(new Date(2030, 1, 9), ['asia'])).toBe('winter')
  expect(sceneOn(new Date(2040, 1, 12), ['asia'])).toBe('winter') // past the table: seasons go on
})

test('automatic follows the language and the time zone', () => {
  expect(regionsOf('auto', 'fr', 'Europe/Paris')).toEqual(['europe'])
  expect(regionsOf('auto', 'vi', 'Europe/Paris')).toEqual(['asia', 'europe'])
  expect(regionsOf('auto', 'vi', 'Asia/Ho_Chi_Minh')).toEqual(['asia'])
  expect(regionsOf('auto', 'fr', 'Asia/Ho_Chi_Minh')).toEqual(['asia', 'europe'])
  expect(regionsOf('asia', 'fr', 'Europe/Paris')).toEqual(['asia'])
})

describe('on the masthead', () => {
  const motion = (reduce: boolean) =>
    vi.stubGlobal('matchMedia', () => ({ matches: reduce, addEventListener: () => {} }))
  const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)))

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    motion(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  test('the shower opens the day once, typing ends it, and the next load stays still', async () => {
    const first = render(<Season />)
    await vi.waitFor(() => expect(show.start).toHaveBeenCalledTimes(1), 3000)
    fireEvent.keyDown(window, { key: 'a' })
    expect(show.fade).toHaveBeenCalled()
    expect(screen.queryByTestId('season-shower')).not.toBeInTheDocument()
    first.unmount()
    render(<Season />)
    await screen.findByRole('button', { name: /^Seasons:/ })
    await wait(900)
    expect(show.start).toHaveBeenCalledTimes(1)
  })

  test('on Tết morning a Vietnamese page dresses for Tết by itself', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 1, 6, 8) })
    await loadLang('vi')
    setLang('vi')
    try {
      render(<Season />)
      expect(
        await screen.findByRole('button', { name: 'Mùa và lễ hội: Tết Nguyên Đán' }),
      ).toBeInTheDocument()
      await vi.waitFor(() => expect(show.start).toHaveBeenCalledWith('tet'), 3000)
    } finally {
      setLang('en')
      vi.useRealTimers()
    }
  })

  test('with reduced motion nothing falls and the panel offers no preview', async () => {
    motion(true)
    render(<Season />)
    await userEvent.click(await screen.findByRole('button', { name: /^Seasons:/ }))
    await wait(900)
    expect(show.start).not.toHaveBeenCalled()
    expect(screen.getByText(/asks for less motion/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Preview/ })).not.toBeInTheDocument()
  })

  test('the panel previews a festival, and None removes everything until chosen again', async () => {
    const user = userEvent.setup()
    render(
      <>
        <Season />
        <SeasonChoice />
      </>,
    )
    const settings = screen.getAllByRole('group', { name: 'Festivals shown' })[0]
    await user.click(await screen.findByRole('button', { name: /^Seasons:/ }))
    await user.click(screen.getAllByRole('button', { name: 'Both' })[0])
    await user.click(screen.getByRole('button', { name: 'Preview: Tết, Lunar New Year' }))
    expect(show.start).toHaveBeenLastCalledWith('tet')
    expect(screen.getByRole('button', { name: 'Seasons: Tết, Lunar New Year' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'None, no decoration' }))
    expect(screen.queryByRole('button', { name: /^Seasons:/ })).not.toBeInTheDocument()
    expect(localStorage.getItem('seasons')).toBe('off')
    expect(settings).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Automatic' }))
    expect(await screen.findByRole('button', { name: /^Seasons:/ })).toBeInTheDocument()
  })
})
