import { getAppCheckHeaders } from '@/lib/app-check'
import { getAuthHeaders } from '@/lib/auth'
import { speakable, type Says } from './speakable'

const RATE = 24_000

async function ask(text: string, signal: AbortSignal) {
  const res = await fetch('/api/v1/voice/speech', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(await getAuthHeaders()),
      ...(await getAppCheckHeaders()),
    },
    body: JSON.stringify({ text }),
  })
  if (!res.ok || !res.body) throw await res.json().catch(() => ({}))
  return res.body.getReader()
}

/** Wait until the sound's own clock reaches `time`. */
async function until(ctx: AudioContext, time: number, signal: AbortSignal) {
  while (ctx.currentTime < time) {
    signal.throwIfAborted()
    await new Promise((done) => setTimeout(done, 100))
  }
  signal.throwIfAborted()
}

function toBuffer(ctx: AudioContext, bytes: Uint8Array, samples: number) {
  const buffer = ctx.createBuffer(1, samples, RATE)
  const out = buffer.getChannelData(0)
  const view = new DataView(bytes.buffer, bytes.byteOffset, samples * 2)
  for (let i = 0; i < samples; i++) out[i] = view.getInt16(i * 2, true) / 32768
  return buffer
}

/** Say an answer, piece after piece without holes. The next piece is asked for only once the one
 *  before has started to play: each piece costs money. */
export async function play(ctx: AudioContext, text: string, says: Says, signal: AbortSignal) {
  let end = 0 // when what is scheduled ends
  let began = 0 // when the piece before starts
  for (const piece of speakable(text, says)) {
    await until(ctx, began, signal)
    const reader = await ask(piece, signal)
    let odd = new Uint8Array() // half a sample, when a chunk ends in the middle of one
    let first = true
    for (;;) {
      const { value, done } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      const bytes = new Uint8Array(odd.length + value.length)
      bytes.set(odd)
      bytes.set(value, odd.length)
      const samples = bytes.length >> 1
      odd = bytes.slice(samples * 2)
      if (!samples) continue
      const source = ctx.createBufferSource()
      source.buffer = toBuffer(ctx, bytes, samples)
      source.connect(ctx.destination)
      const at = Math.max(end, ctx.currentTime)
      source.start(at)
      if (first) began = at
      first = false
      end = at + source.buffer.duration
    }
  }
  await until(ctx, end, signal)
}
