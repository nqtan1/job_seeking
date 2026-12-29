import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { Hearer, Reply } from '@/features/coach/turn'
import { callProblem, micProblem, playing } from './lib'
import type { VoiceKey } from './messages'
import type * as recorderFile from './recorder'
import type { Mic } from './recorder'
import { Telling, type Says } from './speakable'
import { TICK_MS, Vad } from './vad'

/** Talking with the Assistant (ADR 0093): one tap opens the microphone, then the turns follow each
 *  other by themselves. It lives outside the screen: a new chat moves to its own address after its
 *  first answer, and the talk goes on there. */

const IDLE = 60_000 // nobody speaks: the microphone is let go
const MORE = 1500 // the words do not end like a sentence: the person is thinking
const LONGEST = 110_000 // of one turn; the API takes two minutes
const BEFORE = 0.6 // seconds kept from before the voice was noticed: the first word

type Step = 'off' | 'starting' | 'listening' | 'hearing' | 'thinking' | 'speaking'
/** `card`: one waits for a tap. `key` or `error`: why the talk is over. */
type View = { step: Step; card?: boolean; key?: VoiceKey; error?: unknown }

/** The chat on the screen. */
type Page = {
  id: string | undefined
  /** Who a chat not opened yet will be with, and about what. */
  about: string
  busy: boolean
  say: (words: string, hearer: Hearer) => Promise<Reply>
  stop: () => void
  says: Says
}

let view: View = { step: 'off' }
const watchers = new Set<() => void>()
const set = (next: View) => {
  view = next
  watchers.forEach((tell) => tell())
}
/** For one talk: silent once it is over, another may have begun. */
const shower = (signal: AbortSignal) => (next: View) => void (signal.aborted || set(next))
const watch = (tell: () => void) => {
  watchers.add(tell)
  return () => void watchers.delete(tell)
}

let page: Page | undefined
type Talk = {
  abort: AbortController
  id?: string
  about: string
  screen: object | undefined // the one it began on, until the chat has its own address
  landed: boolean
  level: () => number
}
let screen: object | undefined
let talk: Talk | undefined
let tapped = false // "my turn" or "I am done"

/** What the talk is doing, for the chat `next`; leaving that chat ends it. */
export function useTalk(next: Page): View {
  const me = useRef({})
  useEffect(() => {
    page = next
    screen = me.current
    if (!talk) return
    if (next.id && next.id === talk.id) talk.landed = true
    else if (next.id || talk.landed || talk.screen !== screen || talk.about !== next.about)
      endTalk() // another chat
  })
  useEffect(
    () => () => {
      page = undefined
      setTimeout(() => !page && endTalk(), 300) // the same chat may come back at its own address
    },
    [],
  )
  return useSyncExternalStore(watch, () => view)
}
export function endTalk() {
  const over = talk
  if (!over) return
  talk = undefined
  set({ step: 'off' })
  over.abort.abort()
}
export const talkLevel = () => talk?.level() ?? 0
/** The person taps: done speaking, or let me speak. */
export const tapTalk = () => {
  tapped = true
}
export const askTalk = (key?: VoiceKey) => set({ step: 'off', key })

/** Look again and again until it is so; false after `ms`. */
async function until(so: () => boolean, signal: AbortSignal, ms = Infinity) {
  for (const from = Date.now(); !so(); await new Promise((r) => setTimeout(r, TICK_MS))) {
    signal.throwIfAborted()
    if (Date.now() - from > ms) return false
  }
  signal.throwIfAborted()
  return true
}

type Recorder = Pick<typeof recorderFile, 'toWav' | 'transcribe'>

/** The ear: always open, it keeps each thing said as a recording, also while the last one is still
 *  being written down. */
function openEar(mic: Mic, signal: AbortSignal) {
  const vad = new Vad()
  const said: { sound: Promise<Blob>; from: number }[] = []
  let stop = mic.capture()
  let since = Date.now() // when this recording began
  let began = 0
  const cut = () => {
    vad.reset()
    said.push({ sound: stop(), from: Math.max(0, (began - since) / 1000 - BEFORE) })
    stop = mic.capture()
    since = Date.now()
  }
  const ticking = setInterval(() => {
    const what = vad.hear(mic.loudness())
    if (what === 'start') began = Date.now()
    if (what === 'end' || (vad.speaking && Date.now() - began > LONGEST)) cut()
  }, TICK_MS)
  signal.addEventListener('abort', () => clearInterval(ticking), { once: true })
  return {
    vad,
    said,
    cut: () => vad.speaking && cut(),
    busy: () => vad.speaking || said.length > 0,
  }
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
/** The loudspeaker heard by the microphone: the very words being said. */
export const isEcho = (words: string, saying: string) =>
  ` ${plain(saying)} `.includes(` ${plain(words)} `)

/** A soft note: your turn (high), still working (low). */
function note(ctx: AudioContext, hertz: number) {
  const sound = ctx.createOscillator()
  const volume = ctx.createGain()
  sound.frequency.value = hertz
  volume.gain.setValueAtTime(0.05, ctx.currentTime)
  volume.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12)
  sound.connect(volume).connect(ctx.destination)
  sound.start()
  sound.stop(ctx.currentTime + 0.12)
}

/** The person's side: what they say, in words. */
function openEars(mic: Mic, { toWav, transcribe }: Recorder, signal: AbortSignal) {
  const ear = openEar(mic, signal)
  const show = shower(signal)

  const written = async () => {
    const { sound, from } = ear.said.shift()!
    const wav = await toWav(await sound, from)
    return transcribe(wav, signal).catch((error: unknown) => {
      signal.throwIfAborted()
      if (callProblem(error) && !(error instanceof TypeError)) throw error
      return transcribe(wav, signal) // the network, once more
    })
  }

  /** What the person says, until they are done. '' when nobody speaks. `over`: the
   *  words of the answer being said; a cough or its own echo is '' too. */
  const listen = async (over?: () => string) => {
    let words = ''
    const from = Date.now()
    for (;;) {
      const left = words ? MORE : from + IDLE - Date.now()
      if (!(await until(ear.busy, signal, left))) return words
      show({ ...view, step: 'hearing' })
      tapped = false
      await until(() => (tapped && ear.cut(), ear.said.length > 0), signal)
      const sent = tapped
      show({ ...view, step: 'thinking' })
      words = `${words} ${await written()}`.trim()
      if (words) window.dispatchEvent(new Event('scroll')) // talking is being there (`lib/session.ts`)
      if (over && (!words || isEcho(words, over()))) return ''
      if (!words) show({ ...view, step: 'listening' })
      const whole = sent || /[.!?。]["'”»)]*$/.test(words)
      if (words && whole && !ear.busy()) return words
    }
  }
  return { ...ear, listen }
}

async function converse(out: AudioContext, mic: Mic, signal: AbortSignal) {
  const [recorder, { play }] = await Promise.all([import('./recorder'), import('./player')])
  const ear = openEars(mic, recorder, signal)
  const show = shower(signal)
  let joined = 0 // times in a row a message grew before its answer: noise must not go on for ever

  /** One answer, said while it is written. Returns what the person said over it ('': nothing). */
  const answer = async (words: string): Promise<string> => {
    show({ step: 'thinking' })
    const telling = new Telling()
    const silence = new AbortController()
    const quiet = AbortSignal.any([signal, silence.signal])
    let saying = '' // the piece being said, and the one before
    let answered = false
    const reply = ask(words, (text) => telling.add(text), ear.busy, quiet)
      .then((r) => ((answered = true), r))
      .finally(() => telling.end())
    const spoken = play(out, telling.pieces(page!.says), quiet, (piece) => {
      if (saying === '') show({ ...view, step: 'speaking' })
      ear.vad.strict = true
      saying = `${saying.slice(-500)} ${piece}`
    })
    let over = false
    void Promise.allSettled([reply, spoken]).then(() => (over = true))
    tapped = false
    let worked = Date.now()
    const news = () => {
      if (!saying && Date.now() - worked > 3000) {
        note(out, 330)
        worked = Date.now()
      }
      return over || tapped || ear.busy()
    }
    try {
      for (;;) {
        await until(news, signal)
        if (over) break
        await out.suspend() // a pause: a cough must not cost the answer
        const more = tapped ? '' : await ear.listen(() => saying)
        if (!tapped && !more) {
          await out.resume()
          show({ ...view, step: saying ? 'speaking' : 'thinking' })
          continue
        }
        // heard, or in the chat already: it stays there
        const stays = saying || answered || (more && joined >= 3)
        if (stays) await reply
        silence.abort()
        if (stays) return more
        page?.stop()
        // the server has let go before the next words go; it may have been waiting to be sent
        const stopped = await reply.catch(() => undefined)
        if (!more || stopped?.stored) return more // too late: the first words are in the chat
        joined += 1
        return `${words} ${more}`
      }
      const { cards } = await reply
      await spoken
      joined = 0
      if (cards) show({ ...view, card: true })
      return ear.busy() ? await ear.listen(() => saying) : ''
    } finally {
      ear.vad.strict = false
      silence.abort()
      if (out.state === 'suspended') await out.resume()
    }
  }

  let words = ''
  for (;;) {
    if (!words) {
      show({ ...view, step: 'listening' })
      if (!ear.busy()) note(out, 660)
      words = await ear.listen()
      if (!words) return
    }
    words = await answer(words.slice(-4000))
  }
}

/** Send what was said to the chat on the screen. The Assistant may still be answering elsewhere (on
 *  Telegram, or a turn just stopped), or the person still be speaking: wait for that. */
async function ask(
  words: string,
  onText: (text: string) => void,
  hearing: () => boolean,
  signal: AbortSignal,
) {
  const mine = talk
  const onChat = (id: string) => void (mine && (mine.id = id))
  for (let left = 8; ; left--) {
    await until(() => !!page && !page.busy && !hearing(), signal)
    const reply = await page!.say(words, { onText, onChat })
    if (reply.error === undefined) return reply
    const code = (reply.error as { code?: string } | null)?.code
    if (code !== 'chat_busy' || !left) throw reply.error
    await new Promise((r) => setTimeout(r, 1500))
  }
}

/** Start talking: call it in the click, a browser allows sound nowhere else. */
export function startTalk() {
  if (talk) return
  playing.stop?.()
  const out = new AudioContext()
  void out.resume()
  const meter = new AudioContext()
  const abort = new AbortController()
  const { signal } = abort
  const mine: Talk = {
    abort,
    id: page?.id,
    about: page?.about ?? '',
    screen,
    landed: !!page?.id,
    level: () => 0,
  }
  talk = mine
  playing.stop = endTalk
  window.addEventListener('pagehide', endTalk, { signal })
  set({ step: 'starting' })
  const run = async () => {
    const { openMic } = await import('./recorder')
    const mic = await openMic(meter, signal)
    mine.level = mic.level
    // a phone that locks its screen stops the talk
    const lock = await navigator.wakeLock?.request('screen').catch(() => undefined)
    signal.addEventListener('abort', () => void lock?.release(), { once: true })
    if (signal.aborted) void lock?.release()
    await converse(out, mic, signal)
  }
  run()
    .then(
      (): View => ({ step: 'off', key: 'talk.idle' }),
      (error: unknown): View => {
        if (signal.aborted) return { step: 'off' }
        const key = error instanceof DOMException ? micProblem(error) : callProblem(error)
        return { step: 'off', key, error }
      },
    )
    .then((end) => {
      const last = talk === mine // else it was ended by hand
      if (last) talk = undefined
      abort.abort() // lets go of the microphone, the timers and the voice
      if (playing.stop === endTalk) playing.stop = null
      void out.close()
      if (meter.state !== 'closed') void meter.close()
      if (last) set(end)
    })
}

/** The level, for a drawing. */
export function useLevel(draw: (level: number) => void) {
  const latest = useRef(draw)
  useEffect(() => {
    latest.current = draw
  })
  useEffect(() => {
    const ticking = setInterval(() => latest.current(talkLevel()), 80)
    return () => clearInterval(ticking)
  }, [])
}
