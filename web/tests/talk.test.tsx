import { act, render, screen } from '@testing-library/react'
import type { Hearer, Reply } from '@/features/coach/turn'
import { endTalk, isEcho, startTalk, tapTalk, useTalk } from '@/features/voice/conversation'
import { sayable, Telling } from '@/features/voice/speakable'
import { TalkBar, TalkNote } from '@/features/voice/Talk'
import { Vad } from '@/features/voice/vad'

let loud = 0 // what the microphone hears, 0 to 1
let heard: string[] = [] // what the next recordings say
let spoken: string[] = [] // what the voice was asked to say
const stopTrack = vi.fn()
const silenced = vi.fn() // a sound cut short

vi.mock('@/lib/api/client', () => ({
  api: { POST: async () => ({ data: { text: heard.shift() ?? '' } }) },
}))
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({}) }))
vi.mock('@/lib/app-check', () => ({ getAppCheckHeaders: async () => ({}) }))

/** A clock that stops while suspended, as the browser's does. */
class FakeContext {
  state = 'running'
  destination = {}
  private from = Date.now()
  private past = 0
  get currentTime() {
    return (this.past + (this.state === 'running' ? Date.now() - this.from : 0)) / 1000
  }
  resume = async () => {
    if (this.state !== 'running') this.from = Date.now()
    this.state = 'running'
  }
  suspend = async () => {
    this.past = this.currentTime * 1000
    this.state = 'suspended'
  }
  close = async () => {
    this.state = 'closed'
  }
  createAnalyser = () => ({
    fftSize: 4,
    getByteTimeDomainData: (wave: Uint8Array) => wave.fill(128 + loud * 127),
  })
  createMediaStreamSource = () => ({ connect() {} })
  createOscillator = () => ({
    frequency: {},
    connect: (next: object) => next,
    start() {},
    stop() {},
  })
  createGain = () => ({
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    connect() {},
  })
  decodeAudioData = async () => ({ duration: 1 })
  createBuffer = (_: number, length: number, rate: number) => ({
    duration: length / rate,
    getChannelData: () => new Float32Array(length),
  })
  createBufferSource = () => ({ buffer: null, connect() {}, start() {}, stop: silenced })
  startRendering = async () => ({ getChannelData: () => new Float32Array(16) })
}
class FakeRecorder {
  state = 'recording'
  mimeType = 'audio/webm'
  onstop?: () => void
  start() {}
  stop() {
    this.state = 'inactive'
    this.onstop?.()
  }
}

const say = vi.fn<(words: string, hearer: Hearer) => Promise<Reply>>()
const stop = vi.fn()
function Chat({ id, about = '' }: { id?: string; about?: string }) {
  const view = useTalk({
    id,
    about,
    busy: false,
    say,
    stop,
    says: { table: 'T.', math: 'M.', formula: 'f' },
  })
  return (
    <>
      <TalkNote view={view} />
      <TalkBar view={view} />
    </>
  )
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
/** The person says something, then is silent for more than a second. */
const speak = async (words: string, silence = 1400) => {
  heard.push(words)
  loud = 0.3
  await wait(600)
  loud = 0
  await wait(silence)
}
const answers = (text: string, cards = 0) =>
  say.mockImplementationOnce(async (_, hearer) => {
    hearer.onText(text)
    return { cards }
  })
const state = () => screen.getAllByRole('status')[0].textContent

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  say.mockReset()
  stop.mockReset()
  loud = 0
  heard = []
  spoken = []
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('OfflineAudioContext', FakeContext)
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  const getUserMedia = async () => ({ getTracks: () => [{ stop: stopTrack }] })
  vi.stubGlobal('navigator', Object.assign(navigator, { mediaDevices: { getUserMedia } }))
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    spoken.push(JSON.parse(String(init.body)).text)
    return new Response(new Uint8Array(24_000 * 2 * 4)) // four seconds of sound
  })
})
afterEach(async () => {
  endTalk()
  await wait(500)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const start = async () => {
  startTalk()
  await vi.dynamicImportSettled()
  await wait(100)
  await vi.dynamicImportSettled()
  await wait(100)
}

test('one tap, then turns follow each other: heard, sent, said, heard again', async () => {
  render(<Chat id="c1" />)
  await start()
  expect(state()).toBe('Listening')
  answers('You have two things. The first is a call.')
  await speak('What do I have today?')
  expect(say.mock.calls[0][0]).toBe('What do I have today?')
  expect(state()).toBe('Speaking')
  await wait(9000)
  expect(spoken.join(' ')).toBe('You have two things. The first is a call.')
  expect(state()).toBe('Listening')
  answers('Done.', 1)
  await speak('Add a call.')
  expect(say).toHaveBeenCalledTimes(2)
  await wait(6000)
  expect(screen.getByText(/A card waits for your tap/)).toBeInTheDocument()
  await wait(61_000)
  expect(screen.getByText(/nobody spoke for a minute/)).toBeInTheDocument()
  expect(stopTrack).toHaveBeenCalled()
})

test('a pause to think does not cut the message in two', async () => {
  render(<Chat id="c1" />)
  await start()
  answers('Fine.')
  await speak('I would like to', 1300)
  expect(say).not.toHaveBeenCalled()
  await speak('see my interviews.')
  expect(say.mock.calls.map((c) => c[0])).toEqual(['I would like to see my interviews.'])
})

test('speaking over the answer: a cough or an echo pauses it, words end it', async () => {
  render(<Chat id="c1" />)
  await start()
  answers('Here is a very long answer.')
  await speak('Tell me more.')
  await speak('') // a cough
  expect(state()).toBe('Speaking')
  await speak('a very long') // its own voice
  expect(state()).toBe('Speaking')
  expect(say).toHaveBeenCalledTimes(1)
  answers('Sure.')
  await speak('No, the other one.')
  expect(say.mock.calls[1][0]).toBe('No, the other one.')
  expect(stop).not.toHaveBeenCalled() // the answer had been heard: it stays in the chat
  silenced.mockClear()
  tapTalk()
  await wait(200)
  expect(state()).toBe('Listening')
  expect(silenced).toHaveBeenCalled() // the rest of the answer is not said later
})

test('the end of its own voice is not taken for a message', async () => {
  render(<Chat id="c1" />)
  await start()
  answers('Here is a very long answer.')
  await speak('Tell me more.')
  await wait(2200) // of four seconds
  loud = 0.3
  heard.push('very long answer.')
  await wait(400)
  loud = 0
  await wait(6000)
  expect(say).toHaveBeenCalledTimes(1)
  expect(state()).toBe('Listening')
})

test('going on before the answer starts: one message with both parts', async () => {
  render(<Chat id="c1" />)
  await start()
  let stopped!: (r: Reply) => void
  say.mockImplementationOnce(() => new Promise((r) => (stopped = r)))
  stop.mockImplementation(() => stopped({ cards: 0 }))
  await speak('Find a job.')
  expect(state()).toBe('Thinking')
  answers('OK.')
  await speak('In Paris.')
  expect(say.mock.calls[1][0]).toBe('Find a job. In Paris.')
  await wait(6000)
  // stopped too late: the first words are in the chat, only the new ones are sent
  say.mockImplementationOnce(() => new Promise((r) => (stopped = r)))
  stop.mockImplementation(() => stopped({ cards: 0, stored: true }))
  await speak('Add a call.')
  answers('OK.')
  await speak('Tomorrow.')
  expect(say.mock.calls[3][0]).toBe('Tomorrow.')
})

test('going on while the chat is busy elsewhere sends one message, not two', async () => {
  render(<Chat id="c1" />)
  await start()
  say.mockImplementation(async () => ({ cards: 0, error: { code: 'chat_busy' } }))
  await speak('Find a job.')
  loud = 0.3
  await wait(400)
  const before = say.mock.calls.length
  say.mockReset()
  answers('OK.')
  heard.push('In Paris.')
  loud = 0
  await wait(3000)
  expect(before).toBeGreaterThan(0)
  expect(say.mock.calls.map((c) => c[0])).toEqual(['Find a job. In Paris.'])
})

test('End works while the browser is still asking, and another talk can start', async () => {
  let allow!: (v: object) => void
  const asked = vi.fn(() => new Promise((r) => (allow = r)))
  vi.stubGlobal('navigator', Object.assign(navigator, { mediaDevices: { getUserMedia: asked } }))
  render(<Chat id="c1" />)
  await start()
  expect(state()).toBe('Waiting for the microphone…')
  act(() => endTalk())
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
  await act(async () => allow({ getTracks: () => [{ stop: stopTrack }] }))
  expect(stopTrack).toHaveBeenCalled()
  await start()
  expect(asked).toHaveBeenCalledTimes(2)
})

test('a new chat with someone else ends the talk', async () => {
  const view = render(<Chat about="agent-1" />)
  await start()
  view.rerender(<Chat about="agent-2" />)
  await wait(100)
  expect(stopTrack).toHaveBeenCalled()
})

test('leaving the chat lets go of the microphone; its own new address does not', async () => {
  const view = render(<Chat />)
  await start()
  say.mockImplementationOnce(async (_, hearer) => {
    hearer.onChat('new')
    hearer.onText('Hello.')
    return { cards: 0 }
  })
  await speak('Hello.')
  view.unmount()
  const again = render(<Chat id="new" />)
  await wait(8000)
  expect(state()).toBe('Listening')
  again.rerender(<Chat id="other" />)
  await wait(200)
  expect(stopTrack).toHaveBeenCalled()
  expect(screen.queryByRole('region')).not.toBeInTheDocument()
})

test('a reply is cut only where it can be said', async () => {
  const cases: [string, string][] = [
    ['One. Two', 'One.'],
    ['It costs 3.5', ''],
    ['Ask M. Dupont', ''],
    ['1. First', ''],
    ['Look:\n```js\na. b', ''],
    ['Yes.\n| a. | b |\n', 'Yes.'],
    ['$$ x. y', ''],
  ]
  for (const [text, out] of cases) expect(text.slice(0, sayable(text)), text).toBe(out)
  const telling = new Telling()
  telling.add('One. Tw')
  const pieces = telling.pieces({ table: '', math: '', formula: '' })
  expect((await pieces.next()).value).toBe('One.')
  const next = pieces.next()
  telling.add('o')
  telling.end()
  expect((await next).value).toBe('Two.')
  expect((await pieces.next()).done).toBe(true)
  expect(isEcho('a long answer', 'This is a long answer.')).toBe(true)
  expect(isEcho('no', 'Nothing yet.')).toBe(false)
})

test('speech is told from the noise of the room, and from a click', () => {
  const vad = new Vad()
  const feed = (level: number, ms: number) => {
    const out = []
    for (let i = 0; i < ms; i += 50) out.push(vad.hear(level))
    return out.filter(Boolean)
  }
  expect(feed(0, 3000)).toEqual([])
  expect(feed(0.05, 6000)).toEqual(['start', 'end']) // a fan switched on counts once, then it is the room
  expect(feed(0.3, 100)).toEqual([])
  expect(feed(0.05, 500)).toEqual([])
  expect(feed(0.3, 400)).toEqual(['start'])
  expect(feed(0.05, 900)).toEqual([])
  expect(feed(0.05, 200)).toEqual(['end'])
})

test('in a noisy room a turn still ends about a second after the last word', () => {
  // the same noise every time: a room whose loudness jumps by a few decibels, as real ones do
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const jump = (db: number) => 10 ** (((random() + random() + random() - 1.5) * 2 * db) / 20)
  const room = () => 0.01 * jump(3)
  for (let talk = 0; talk < 20; talk++) {
    const vad = new Vad()
    for (let i = 0; i < 100; i++) vad.hear(room())
    let early = 0
    for (let word = 0; word < 12; word++) {
      for (let i = 0; i < 7; i++) if (vad.hear(0.08 * jump(3)) === 'end') early++
      for (let i = 0; i < 5; i++) if (vad.hear(room()) === 'end') early++
    }
    expect(vad.speaking).toBe(true)
    expect(early).toBe(0) // the gaps between the words are not the end
    let looks = 0
    while (vad.hear(room()) !== 'end' && looks < 2000) looks++
    expect(looks * 50).toBeLessThan(2000)
  }
})
