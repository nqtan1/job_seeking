import { useEffect, useRef, useState, type RefObject } from 'react'
import { useMe } from '@/lib/me'
import type { VoiceKey } from './messages'
import type { Recording } from './recorder'

/** The one answer being said in the whole page, and how to stop it. */
export const playing: { stop: (() => void) | null } = { stop: null }

/** What the person was told once on this device: dictating, talking (that one sends by itself). */
type Told = 'voice' | 'talk'
const agreed = new Set<Told>() // also when storage is blocked: for this page only

export const hasAgreed = (to: Told) => {
  try {
    return agreed.has(to) || localStorage.getItem(`${to}_ok`) === '1'
  } catch {
    return agreed.has(to)
  }
}
export const agree = (to: Told) => {
  agreed.add(to)
  try {
    localStorage.setItem(`${to}_ok`, '1')
  } catch {
    /* see hasAgreed() */
  }
}

export type Dictating =
  | { step: 'idle' | 'note' | 'starting' | 'writing' }
  | { step: 'recording'; recording: Recording; done: () => void }
  // `key` is a sentence of ours, else `error` is shown; `sound` can be sent again
  | { step: 'problem'; key?: VoiceKey; error?: unknown; sound?: Blob }

export const micProblem = (error: unknown): VoiceKey => {
  const name = (error as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'voice.refused'
  return name === 'NotFoundError' ? 'voice.no_mic' : 'voice.broken'
}

/** Our own sentence for a call that failed; none: the error's own words. */
export const callProblem = (error: unknown): VoiceKey | undefined => {
  if (error instanceof TypeError) return 'voice.offline'
  const code = (error as { code?: string } | null)?.code
  if (code === 'quota_exceeded') return 'voice.limit'
  if (code === 'email_unverified') return 'voice.unverified'
  // a browser's own error has a number there
  return String(code).startsWith('voice_') ? 'voice.invalid' : undefined
}

/** A transcript refused. The recording is kept unless sending it again cannot help. */
const sendProblem = (error: unknown, sound: Blob): Dictating => {
  const key = callProblem(error)
  const again = key !== 'voice.limit' && key !== 'voice.invalid'
  return { step: 'problem', key, error, sound: again ? sound : undefined }
}

type Box = {
  text: string
  setText: (text: string) => void
  maxLength?: number
}

/** Dictation into a message box: the words are added to it, never sent. */
export function useDictation(box: Box, fieldRef: RefObject<HTMLTextAreaElement | null>) {
  const enabled = useMe().data?.voice_enabled
  const supported = !!enabled && !!navigator.mediaDevices?.getUserMedia
  const [state, setState] = useState<Dictating>({ step: 'idle' })
  const attempt = useRef(new AbortController())
  const latest = useRef(box) // the box as it is when the words arrive, not as it was
  useEffect(() => {
    latest.current = box
  })
  useEffect(() => {
    const leave = () => {
      attempt.current.abort()
      setState({ step: 'idle' })
    }
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      attempt.current.abort()
    }
  }, [])

  const fresh = () => {
    attempt.current.abort()
    attempt.current = new AbortController()
    return attempt.current.signal
  }
  const add = (words: string) => {
    const { text, setText, maxLength } = latest.current
    const now = fieldRef.current?.value ?? text
    const all = now && !/\s$/.test(now) ? `${now} ${words}` : now + words
    setText(all.slice(0, maxLength))
    const cut = all.length > (maxLength ?? all.length)
    setState(cut ? { step: 'problem', key: 'voice.full' } : { step: 'idle' })
    fieldRef.current?.focus()
  }
  const write = async (sound: Blob, signal: AbortSignal) => {
    setState({ step: 'writing' })
    try {
      const { transcribe } = await import('./recorder')
      const words = await transcribe(sound, signal)
      if (signal.aborted) return
      if (words) add(words)
      else setState({ step: 'problem', key: 'voice.nothing' })
    } catch (error) {
      if (!signal.aborted) setState(sendProblem(error, sound))
    }
  }
  const finish = async (recording: Recording, signal: AbortSignal) => {
    if (signal.aborted) return
    setState({ step: 'writing' })
    try {
      const { toWav } = await import('./recorder')
      const sound = await toWav(await recording.stop())
      if (!signal.aborted) await write(sound, signal)
    } catch {
      if (!signal.aborted) setState({ step: 'problem', key: 'voice.broken' })
    }
  }
  const start = async () => {
    const signal = fresh()
    playing.stop?.() // else the microphone hears the answer
    setState({ step: 'starting' })
    try {
      const ctx = new AudioContext() // made in the click: an iPhone allows it nowhere else
      const { record } = await import('./recorder')
      const recording: Recording = await record(ctx, signal, () => void finish(recording, signal))
      if (signal.aborted) return
      setState({ step: 'recording', recording, done: () => void finish(recording, signal) })
    } catch (error) {
      if (!signal.aborted) setState({ step: 'problem', key: micProblem(error) })
    }
  }
  const cancel = () => {
    attempt.current.abort()
    setState({ step: 'idle' })
    fieldRef.current?.form?.querySelector<HTMLElement>('[data-mic]')?.focus()
  }
  return {
    supported,
    state,
    cancel,
    escape: () => void (state.step !== 'idle' && cancel()),
    /** The mic button: the first time on this device, a note before the browser asks. */
    press() {
      if (state.step !== 'idle' && state.step !== 'problem') return
      if (hasAgreed('voice')) void start()
      else setState({ step: 'note' })
    },
    ok() {
      agree('voice')
      void start()
    },
    retry: (sound: Blob) => void write(sound, fresh()),
  }
}
export type Dictation = ReturnType<typeof useDictation>
