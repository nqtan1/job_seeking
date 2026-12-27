import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Listen } from '@/features/voice/Listen'
import { MessageBox } from '@/features/work/MessageBox'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }))
vi.mock('@/lib/app-check', () => ({ getAppCheckHeaders: async () => ({}) }))
const me = vi.hoisted(() => ({ data: {} as object }))
vi.mock('@/lib/me', () => ({ useMe: () => me }))

const stopTrack = vi.fn()
const getUserMedia = vi.fn()
const played: number[][] = [] // the samples of each sound scheduled
const closed = vi.fn()

class FakeContext {
  currentTime = 0
  state = 'running'
  destination = {}
  resume = async () => {}
  close = async () => {
    closed()
    this.state = 'closed'
  }
  createAnalyser = () => ({ fftSize: 4, getByteTimeDomainData() {} })
  createMediaStreamSource = () => ({ connect() {} })
  decodeAudioData = async () => ({ duration: 0.001 })
  createBuffer = (_: number, length: number, rate: number) => {
    const data = new Float32Array(length)
    return { duration: length / rate, getChannelData: () => data }
  }
  createBufferSource = () => {
    const source = {
      buffer: null as null | { getChannelData: () => Float32Array },
      connect() {},
      stop() {},
      start: () => {
        if (source.buffer?.getChannelData)
          played.push([...source.buffer.getChannelData()].map((v) => v * 32768))
      },
    }
    return source
  }
  startRendering = async () => ({ getChannelData: () => new Float32Array(16) })
}
class FakeRecorder {
  state = 'inactive'
  mimeType = 'audio/webm'
  onstop?: () => void
  ondataavailable?: (e: { data: Blob }) => void
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['x']) })
    this.onstop?.()
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  played.length = 0
  me.data = { voice_enabled: true }
  vi.stubGlobal('AudioContext', FakeContext)
  vi.stubGlobal('OfflineAudioContext', FakeContext)
  vi.stubGlobal('MediaRecorder', FakeRecorder)
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] })
  vi.stubGlobal('navigator', Object.assign(navigator, { mediaDevices: { getUserMedia } }))
})
afterEach(() => vi.unstubAllGlobals())

const button = (name: string) => screen.getByRole('button', { name })
const press = (name: string) => userEvent.click(button(name))
const done = () => userEvent.click(screen.getByRole('button', { name: 'Done' }))

test('dictation: a note first, then the words join what was typed meanwhile, not sent', async () => {
  let answer!: (v: object) => void
  mocks.POST.mockReturnValue(new Promise((r) => (answer = r)))
  renderWithApp(<MessageBox workId="w1" />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await press('Dictate')
  expect(screen.getByText(/Google’s servers in the EU/)).toBeInTheDocument()
  expect(getUserMedia).not.toHaveBeenCalled()
  await press('OK')
  expect(await screen.findByRole('button', { name: 'Done' })).toHaveFocus()
  await done()
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(1))
  expect(stopTrack).toHaveBeenCalled()
  await userEvent.type(box, 'Hello')
  await act(async () => answer({ data: { text: 'what is new?' } }))
  expect(box).toHaveValue('Hello what is new?')
  expect(box).toHaveFocus()
  expect(mocks.POST).toHaveBeenCalledTimes(1) // nothing sent
  const [url, sent] = mocks.POST.mock.calls[0]
  expect(url).toBe('/api/v1/voice/transcripts')
  expect(sent.bodySerializer().get('file').type).toBe('audio/wav')
  await press('Dictate') // agreed once: straight to the microphone
  expect(await screen.findByRole('button', { name: 'Done' })).toHaveFocus()
})

test('cancel, Escape, leaving and a late microphone all let it go', async () => {
  localStorage.setItem('voice_ok', '1')
  const first = renderWithApp(<MessageBox workId="w1" />)
  await press('Dictate')
  await screen.findByRole('button', { name: 'Done' })
  await press('Cancel')
  expect(stopTrack).toHaveBeenCalledTimes(1)
  await press('Dictate')
  await screen.findByRole('button', { name: 'Done' })
  await userEvent.keyboard('{Escape}')
  expect(stopTrack).toHaveBeenCalledTimes(2)
  await press('Dictate')
  await screen.findByRole('button', { name: 'Done' })
  first.unmount()
  expect(stopTrack).toHaveBeenCalledTimes(3)

  let allow!: (v: object) => void
  getUserMedia.mockReturnValue(new Promise((r) => (allow = r)))
  const second = renderWithApp(<MessageBox workId="w1" />)
  await press('Dictate')
  await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(4))
  second.unmount()
  await act(async () => allow({ getTracks: () => [{ stop: stopTrack }] }))
  expect(stopTrack).toHaveBeenCalledTimes(4)
  expect(mocks.POST).not.toHaveBeenCalled()
})

test('a refusal says what to do; after a failure the same recording is sent again', async () => {
  localStorage.setItem('voice_ok', '1')
  getUserMedia.mockRejectedValueOnce(new DOMException('no', 'NotAllowedError'))
  renderWithApp(<MessageBox workId="w1" />)
  await press('Dictate')
  expect(await screen.findByRole('alert')).toHaveTextContent('Allow it for this site')
  mocks.POST.mockRejectedValueOnce(new TypeError('offline')).mockResolvedValue({
    data: { text: '' },
  })
  await press('Dictate')
  await screen.findByRole('button', { name: 'Done' })
  await done()
  expect(await screen.findByRole('alert')).toHaveTextContent('connection failed')
  expect(button('Close')).toHaveFocus() // so Escape and Tab still work
  await press('Try again')
  expect(await screen.findByText(/Nothing was heard/)).toBeInTheDocument()
  const file = (i: number) => mocks.POST.mock.calls[i][1].bodySerializer().get('file')
  expect(file(1).size).toBe(file(0).size)
  expect(getUserMedia).toHaveBeenCalledTimes(2)
})

test('words said while a message is on its way stay for the next one', async () => {
  localStorage.setItem('voice_ok', '1')
  let posted!: (v: object) => void
  let heard!: (v: object) => void
  mocks.POST.mockImplementation(
    (url: string) => new Promise((r) => (url.includes('/voice/') ? (heard = r) : (posted = r))),
  )
  renderWithApp(<MessageBox workId="w1" />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await userEvent.type(box, 'First')
  await press('Dictate')
  await screen.findByRole('button', { name: 'Done' })
  await press('Send')
  await done()
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(2))
  await act(async () => heard({ data: { text: 'second' } }))
  await act(async () => posted({ data: {} }))
  await waitFor(() => expect(box).toHaveValue('second'))
})

test('voice off: no microphone and no Listen', () => {
  me.data = {}
  renderWithApp(
    <>
      <MessageBox workId="w1" />
      <Listen text="Hi." />
    </>,
  )
  expect(screen.queryByRole('button', { name: /Dictate|Listen/ })).not.toBeInTheDocument()
})

test('one answer plays at a time; a chunk may end inside a sample', async () => {
  const signals: AbortSignal[] = []
  const chunks = [[1, 0, 2], [0, 3, 0]] // prettier-ignore
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      signals.push(init.signal!)
      return new Response(
        new ReadableStream({
          start(c) {
            chunks.forEach((b) => c.enqueue(new Uint8Array(b)))
            // never closed: still playing until stopped
          },
        }),
      )
    }),
  )
  const view = renderWithApp(
    <>
      <MessageBox workId="w1" />
      <Listen text="One." />
      <Listen text="Two." />
    </>,
  )
  const [one, two] = screen.getAllByRole('button', { name: 'Listen' })
  await userEvent.click(one)
  await waitFor(() => expect(played).toEqual([[1], [2, 3]]))
  await userEvent.click(two)
  await waitFor(() => expect(signals).toHaveLength(2))
  expect(signals[0].aborted).toBe(true)
  expect(screen.getAllByRole('button', { name: 'Stop listening' })).toHaveLength(1)
  await press('Stop listening')
  expect(signals[1].aborted).toBe(true)
  await userEvent.click(screen.getAllByRole('button', { name: 'Listen' })[0])
  await waitFor(() => expect(signals).toHaveLength(3))
  localStorage.setItem('voice_ok', '1')
  await press('Dictate') // the microphone must not hear the answer
  expect(signals[2].aborted).toBe(true)
  await userEvent.click(screen.getAllByRole('button', { name: 'Listen' })[0])
  await waitFor(() => expect(signals).toHaveLength(4))
  view.unmount()
  expect(signals[3].aborted).toBe(true)
  expect(closed).toHaveBeenCalledTimes(5) // four answers and the microphone's
})
