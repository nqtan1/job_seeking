import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { loadLang, setLang } from '@/i18n'
import { regionsOf, sceneOn, yearFrom } from '@/features/seasons/calendar'
import { Season } from '@/features/seasons/Season'
import { SeasonChoice } from '@/features/seasons/SeasonChoice'
import { brush, land, type Surface } from '@/features/seasons/surfaces'
import type * as WeatherModule from '@/features/seasons/weather'

const sky = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }))
vi.mock('@/features/seasons/weather', () => ({
  Weather: class {
    constructor(_: unknown, scene: string) {
      sky.start(scene)
    }
    stop = sky.stop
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

test('snow piles up to a limit, and only what the pointer brushes comes off', () => {
  const s: Surface = {
    el: document.body,
    left: 100,
    top: 50,
    width: 200,
    seen: true,
    pile: new Float32Array(40),
    deep: 5,
  }
  for (let i = 0; i < 400; i++) land(s, 100 + (i % 200), 9)
  expect(Math.max(...s.pile)).toBe(5)
  land(s, 90, 9) // beside the card: nothing breaks
  const far = s.pile[35]
  const off = brush(s, 150, 20)
  expect(off.length).toBeGreaterThan(4)
  expect(off.every((x) => x > 125 && x < 180)).toBe(true)
  expect(s.pile[10]).toBeLessThan(2)
  expect(s.pile[35]).toBe(far)
})

describe('on the masthead', () => {
  const motion = (reduce: boolean) =>
    vi.stubGlobal('matchMedia', () => ({ matches: reduce, addEventListener: () => {} }))

  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    motion(false)
  })
  afterEach(() => vi.unstubAllGlobals())

  test('the weather lives until the person chooses Still, and Still is remembered', async () => {
    render(
      <>
        <Season />
        <SeasonChoice />
      </>,
    )
    expect(await screen.findByTestId('season-sky')).toBeInTheDocument()
    await vi.waitFor(() => expect(sky.start).toHaveBeenCalledTimes(1)) // an effect, after the canvas
    await userEvent.click(screen.getByRole('button', { name: 'Still' }))
    expect(screen.queryByTestId('season-sky')).not.toBeInTheDocument()
    expect(sky.stop).toHaveBeenCalled()
    expect(localStorage.getItem('seasons.motion')).toBe('still')
    expect(screen.getByRole('button', { name: /^Seasons:/ })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Falling and playful' }))
    expect(screen.getByTestId('season-sky')).toBeInTheDocument()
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
      await vi.waitFor(() => expect(sky.start).toHaveBeenCalledWith('tet'), 3000)
    } finally {
      setLang('en')
      vi.useRealTimers()
    }
  })

  test('with reduced motion nothing falls and the panel offers no preview', async () => {
    motion(true)
    render(<Season />)
    await userEvent.click(await screen.findByRole('button', { name: /^Seasons:/ }))
    expect(sky.start).not.toHaveBeenCalled()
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
    expect(sky.start).toHaveBeenLastCalledWith('tet')
    expect(screen.getByRole('button', { name: 'Seasons: Tết, Lunar New Year' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'None, no decoration' }))
    expect(screen.queryByRole('button', { name: /^Seasons:/ })).not.toBeInTheDocument()
    expect(localStorage.getItem('seasons')).toBe('off')
    expect(settings).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Automatic' }))
    expect(await screen.findByRole('button', { name: /^Seasons:/ })).toBeInTheDocument()
  })
})

test('while the person resizes columns or the window the weather asks nothing of the page', async () => {
  const { Weather } = await vi.importActual<typeof WeatherModule>('@/features/seasons/weather')
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f))
  const pen = new Proxy({}, { get: () => () => undefined, set: () => true })
  const canvas = document.createElement('canvas')
  canvas.getContext = (() => pen) as never
  document.body.innerHTML = '<main><input /><div role="separator"></div></main>'
  const line = document.querySelector('[role=separator]')!
  const asked = vi.spyOn(Element.prototype, 'getBoundingClientRect')
  const weather = new Weather(canvas, 'winter')
  const play = () => {
    asked.mockClear()
    frames.splice(0).forEach((f) => f(performance.now()))
    return asked.mock.calls.length
  }
  expect(play()).toBeGreaterThan(0)
  fireEvent.pointerDown(line)
  fireEvent.pointerMove(line)
  expect([play(), frames.length]).toEqual([0, 0])
  fireEvent.pointerUp(line)
  expect(frames).toHaveLength(1) // and it comes back
  fireEvent(window, new Event('resize'))
  expect([play(), frames.length]).toEqual([0, 0])
  await waitFor(() => expect(frames).toHaveLength(1))
  weather.stop()
  asked.mockRestore()
  vi.unstubAllGlobals()
})
