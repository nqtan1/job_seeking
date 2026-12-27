import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'

export const MAX_SECONDS = 120
const RATE = 16_000

/** 16-bit mono WAV. */
export function wav(samples: Float32Array): Blob {
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const tag = (at: number, s: string) =>
    [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  tag(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, RATE, true)
  view.setUint32(28, RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true))
  return new Blob([view], { type: 'audio/wav' })
}

/** What the browser recorded, `from` a second on, as the API takes it: mono, 16 kHz, never over the
 *  limit. */
export async function toWav(recording: Blob, from = 0): Promise<Blob> {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(
    await recording.arrayBuffer(),
  )
  const length = Math.min(Math.ceil((sound.duration - from) * RATE), MAX_SECONDS * RATE)
  const out = new OfflineAudioContext(1, Math.max(1, length), RATE)
  const source = out.createBufferSource()
  source.buffer = sound
  source.connect(out.destination)
  source.start(0, from)
  return wav((await out.startRendering()).getChannelData(0))
}

/** The microphone, open until `close()` or until `signal` aborts, also while the browser is still
 *  asking. `ctx` (made in the click) only measures the level. */
export async function openMic(ctx: AudioContext, signal: AbortSignal) {
  let tracks: MediaStreamTrack[] = []
  const close = () => {
    tracks.forEach((track) => track.stop())
    if (ctx.state !== 'closed') void ctx.close()
  }
  try {
    signal.throwIfAborted() // left while this file was loading: do not ask at all
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    })
    tracks = stream.getTracks()
    signal.throwIfAborted() // the person has already left
    const meter = ctx.createAnalyser()
    ctx.createMediaStreamSource(stream).connect(meter)
    const wave = new Uint8Array(meter.fftSize)
    signal.addEventListener('abort', close, { once: true })
    return {
      close,
      /** Loudness now, 0 to 1: the highest point, and the average (RMS). */
      level() {
        meter.getByteTimeDomainData(wave)
        return Math.min(1, wave.reduce((max, v) => Math.max(max, Math.abs(v - 128)), 0) / 64)
      },
      loudness() {
        meter.getByteTimeDomainData(wave)
        return Math.sqrt(wave.reduce((sum, v) => sum + (v - 128) ** 2, 0) / wave.length) / 128
      },
      /** Record from now on. */
      capture() {
        const media = new MediaRecorder(stream)
        const chunks: Blob[] = []
        media.ondataavailable = (e) => chunks.push(e.data)
        media.start()
        return () =>
          new Promise<Blob>((resolve) => {
            const done = () => resolve(new Blob(chunks, { type: media.mimeType }))
            if (media.state === 'inactive') return done()
            media.onstop = done
            media.stop()
          })
      },
    }
  } catch (error) {
    close()
    throw error
  }
}
export type Mic = Awaited<ReturnType<typeof openMic>>

/** One recording, until `stop()`; `onFull` when it is as long as it may be. */
export async function record(ctx: AudioContext, signal: AbortSignal, onFull: () => void) {
  const mic = await openMic(ctx, signal)
  const stop = mic.capture()
  const full = setTimeout(onFull, MAX_SECONDS * 1000)
  signal.addEventListener('abort', () => clearTimeout(full), { once: true })
  return {
    level: mic.level,
    stop: () => {
      clearTimeout(full)
      const sound = stop()
      mic.close()
      return sound
    },
  }
}
export type Recording = Awaited<ReturnType<typeof record>>

export async function transcribe(sound: Blob, signal: AbortSignal): Promise<string> {
  const form = new FormData()
  form.set('file', sound, 'speech.wav')
  return unwrap(
    await api.POST('/api/v1/voice/transcripts', {
      signal,
      // typed as `string` by the OpenAPI document (no binary format): the form is sent
      body: { file: '' },
      bodySerializer: () => form,
    }),
  ).text.trim()
}
