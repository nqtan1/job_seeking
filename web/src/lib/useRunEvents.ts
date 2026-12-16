import { useEffect, useState } from 'react'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { getAppCheckHeaders } from '@/lib/app-check'
import { getAuthHeaders } from '@/lib/auth'

/** One run event (contracts §4). `step.id` is the run's own step id, not a graph node id. */
export type RunEvent = {
  seq: number
  at: string
  type: 'step' | 'review' | 'done' | 'error'
  step: {
    id: string
    node_id: string | null // the flow's graph step (null for sessions and the run's end)
    title: string
    state: 'running' | 'ok' | 'failed' | 'waiting'
    tool_id: string | null
    reason: string
  }
}
/** A step as last seen; `review` = it waits for the person's decision. While polling, `id` is the
 *  graph node id (the run read has no step ids) and `tool_id` is unknown. */
export type RunStep = RunEvent['step'] & { review: boolean }
export type RunKind = 'flow' | 'session'
export type RunState = 'connecting' | 'running' | 'waiting' | 'done' | 'failed'
export type RunView = { steps: RunStep[]; state: RunState; error: unknown }

export const POLL_MS = 3000
const MAX_FAILS = 2 // failed connects in a row before polling instead
const START: RunView = { steps: [], state: 'connecting', error: null }
const STEP_STATE = { running: 'running', waiting: 'waiting', done: 'ok', failed: 'failed' } as const
const RUN_STATE = {
  queued: 'running',
  running: 'running',
  waiting: 'waiting',
  done: 'done',
  failed: 'failed',
  cancelled: 'failed',
} as const

type Set = (v: RunView) => void

/** A run's live steps (contracts §4): the event stream read with `fetch` (EventSource cannot send
 *  the token), reconnected at once with `Last-Event-ID` when the server closes it (~50 s); after
 *  two failed connects in a row, the run is read every 3 s instead. Nothing runs without an id. */
export function useRunEvents(kind: RunKind, id: string | null | undefined): RunView {
  const [view, setView] = useState<RunView & { of?: string }>(START)
  useEffect(() => {
    if (!id) return
    const ctl = new AbortController()
    const set: Set = (v) => setView({ ...v, of: id })
    // Next tick: React StrictMode mounts, unmounts and mounts again; the first never starts.
    const timer = setTimeout(() => void follow(kind, id, ctl.signal, set), 0)
    return () => {
      clearTimeout(timer)
      ctl.abort()
    }
  }, [kind, id])
  return view.of === id ? view : START
}

async function follow(kind: RunKind, id: string, signal: AbortSignal, set: Set) {
  const steps = new Map<string, RunStep>()
  let seq = 0
  let fails = 0
  let state: RunState = 'connecting'
  const apply = (e: RunEvent) => {
    seq = e.seq
    if (e.type === 'done' || e.type === 'error') state = e.type === 'done' ? 'done' : 'failed'
    else steps.set(e.step.id, { ...e.step, review: e.type === 'review' })
    const list = [...steps.values()]
    if (e.type !== 'done' && e.type !== 'error')
      state = list.some((s) => s.state === 'waiting') ? 'waiting' : 'running'
    set({ steps: list, state, error: e.type === 'error' ? { code: e.step.reason } : null })
    return e.type === 'done' || e.type === 'error'
  }
  while (!signal.aborted) {
    try {
      if (await connect(kind, id, seq, signal, apply)) return
      fails = 0
    } catch (error) {
      if (signal.aborted) return
      if (++fails >= MAX_FAILS) return poll(kind, id, signal, set, error)
    }
  }
}

/** One connection: true once the run ended. A stream that closes without a single frame (not
 *  even a heartbeat) is a failure: the server had nothing to follow. */
async function connect(
  kind: RunKind,
  id: string,
  seq: number,
  signal: AbortSignal,
  apply: (e: RunEvent) => boolean,
) {
  const res = await fetch(`/api/v1/runs/${kind}/${id}/events`, {
    signal,
    headers: {
      Accept: 'text/event-stream',
      ...(seq ? { 'Last-Event-ID': String(seq) } : {}),
      ...(await getAuthHeaders()),
      ...(await getAppCheckHeaders()),
    },
  })
  if (!res.ok || !res.body) throw await res.json().catch(() => ({ status: res.status }))
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let frames = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    const blocks = (buffer + value).split('\n\n')
    buffer = blocks.pop() ?? ''
    for (const block of blocks) {
      frames++
      const data = /^data: (.*)$/m.exec(block)?.[1]
      if (data && apply(JSON.parse(data) as RunEvent)) return true
    }
  }
  if (!frames) throw { code: 'stream_empty' }
  return false
}

async function poll(kind: RunKind, id: string, signal: AbortSignal, set: Set, error: unknown) {
  // ponytail: only flow runs can be read today; F5 adds the session read when B9's route lands.
  if (kind !== 'flow') return set({ ...START, state: 'failed', error })
  while (!signal.aborted) {
    try {
      const run = unwrap(
        await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id } }, signal }),
      )
      set(fromRun(run))
      if (run.status === 'done' || run.status === 'failed' || run.status === 'cancelled') return
    } catch (e) {
      if (signal.aborted) return
      set({ ...START, error: e })
    }
    await new Promise((ok) => setTimeout(ok, POLL_MS))
  }
}

function fromRun(run: components['schemas']['RunOut']): RunView {
  const steps = run.steps.flatMap((s): RunStep[] =>
    s.status in STEP_STATE
      ? [
          {
            id: s.node_id,
            node_id: s.node_id,
            title: '',
            state: STEP_STATE[s.status as keyof typeof STEP_STATE],
            tool_id: null,
            reason: s.error_code ?? 'ok',
            review: false,
          },
        ]
      : [],
  )
  const failed = run.status === 'failed' || run.status === 'cancelled'
  return {
    steps,
    state: RUN_STATE[run.status],
    error: failed ? { code: run.error_code ?? run.status } : null,
  }
}
