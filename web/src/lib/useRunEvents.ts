import { useEffect, useState } from 'react'
import { api } from '@/lib/api/client'
import type { components } from '@/lib/api/schema'
import { unwrap } from '@/lib/api/unwrap'
import { getAppCheckHeaders } from '@/lib/app-check'
import { getAuthHeaders } from '@/lib/auth'

export type TodoItem = components['schemas']['TodoItem']
export type StepAgent = components['schemas']['StepAgent']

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
    thought?: string // an agent session's reasoning for this step
    todo?: TodoItem[] // its whole to-do list, when this step changed it
    agents?: StepAgent[] // those that share this step, with where each stands
  }
}
/** A step as last seen; `review` = it waits for the person's decision. While polling a flow, `id`
 *  is the graph node id (the run read has no step ids) and `tool_id` is unknown. */
export type RunStep = RunEvent['step'] & { review: boolean }
type RunKind = 'flow' | 'session'
export type RunState = 'connecting' | 'running' | 'waiting' | 'done' | 'failed'
/** `todo`: a session's to-do list as it stands (undefined: none seen). */
export type RunView = { steps: RunStep[]; state: RunState; error: unknown; todo?: TodoItem[] }

const POLL_MS = 3000
const MAX_FAILS = 2 // failed connects in a row before polling instead
const START: RunView = { steps: [], state: 'connecting', error: null }
const STEP_STATE = { running: 'running', waiting: 'waiting', done: 'ok', failed: 'failed' } as const
const SESSION_STEP = {
  queued: 'running',
  planning: 'running',
  planned: 'running',
  acting: 'running',
  ok: 'ok',
  failed: 'failed',
  waiting: 'waiting',
} as const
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
 *  two failed connects in a row, the run (a flow) or its steps (a session) are read every 3 s instead. Nothing runs without an id. */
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
  // nothing followed: forget the last view, so the same run followed again (Continue) starts clean
  if (!id && view.of) setView(START)
  return view.of === id ? view : START
}

async function follow(kind: RunKind, id: string, signal: AbortSignal, set: Set) {
  const steps = new Map<string, RunStep>()
  let seq = 0
  let fails = 0
  let state: RunState = 'connecting'
  let todo: TodoItem[] | undefined
  const apply = (e: RunEvent) => {
    seq = e.seq
    todo = e.step.todo ?? todo
    if (e.type === 'done' || e.type === 'error') state = e.type === 'done' ? 'done' : 'failed'
    else {
      // the reasoning and the agents came with an earlier event of this step: later ones do not
      // erase them
      const before = steps.get(e.step.id)
      const thought = e.step.thought ?? before?.thought
      const agents = e.step.agents ?? before?.agents
      steps.set(e.step.id, { ...e.step, thought, agents, review: e.type === 'review' })
    }
    const list = [...steps.values()]
    if (e.type !== 'done' && e.type !== 'error')
      state = list.some((s) => s.state === 'waiting') ? 'waiting' : 'running'
    set({ steps: list, state, error: e.type === 'error' ? { code: e.step.reason } : null, todo })
    return e.type === 'done' || e.type === 'error'
  }
  while (!signal.aborted) {
    try {
      if (await connect(kind, id, seq, signal, apply)) return
      fails = 0
    } catch {
      if (signal.aborted) return
      if (++fails >= MAX_FAILS) return poll(kind, id, signal, set)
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

async function poll(kind: RunKind, id: string, signal: AbortSignal, set: Set) {
  while (!signal.aborted) {
    try {
      const view = kind === 'flow' ? await readFlow(id, signal) : await readSession(id, signal)
      set(view)
      if (view.state === 'done' || view.state === 'failed') return
    } catch (e) {
      if (signal.aborted) return
      set({ ...START, error: e })
    }
    await new Promise((ok) => setTimeout(ok, POLL_MS))
  }
}

const readFlow = async (id: string, signal: AbortSignal) =>
  fromRun(
    unwrap(
      await api.GET('/api/v1/flow-runs/{run_id}', { params: { path: { run_id: id } }, signal }),
    ),
  )

const readSession = async (id: string, signal: AbortSignal) =>
  fromSession(
    unwrap(
      await api.GET('/api/v1/sessions/{session_id}/steps', {
        params: { path: { session_id: id } },
        signal,
      }),
    ),
  )

/** A session's steps as stored. Done once the answer is written. A failed row does not say the
 *  session failed (one of several reads can fail and it goes on), and there is no read of a session
 *  alone: it stays "running" with that row's code in `error`, for the caller to check the session
 *  itself and stop following once it has ended. */
function fromSession(rows: components['schemas']['SessionStepOut'][]): RunView {
  const last = rows.at(-1)
  const steps = rows.map((s): RunStep => ({
    id: s.id,
    node_id: null,
    title: s.title,
    state: SESSION_STEP[s.state],
    tool_id: s.tool_id,
    reason: s.reason ?? 'ok',
    thought: s.thought,
    agents: s.agents,
    review: s.state === 'waiting',
  }))
  const state: RunState =
    last?.title === 'answer' && last.state === 'ok'
      ? 'done'
      : steps.some((s) => s.state === 'waiting')
        ? 'waiting'
        : 'running'
  return {
    steps: steps.filter((s) => s.title !== 'answer'),
    state,
    error: last?.state === 'failed' ? { code: last.reason ?? 'failed' } : null,
    todo: rows.findLast((s) => s.todo?.length)?.todo,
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
