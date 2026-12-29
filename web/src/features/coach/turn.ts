import { type QueryClient, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import {
  createConversation,
  fetchMessages,
  regenerateReply,
  stopTurn,
  streamMessage,
  type Citation,
  type OnEvent,
  type StreamData,
} from './api'
import { cardFromEvent, saveLiveActions, type ActionCardData } from './actions'
import type { Context, Step, Usage } from './activity'
import type { TeamCheckData } from './FlowTeam'
import { uploadFile, useDraftFiles } from './files'
import { replyTo, StreamCut } from './lib'
import { useT } from '@/i18n'
import { useModelChoice } from '@/lib/useModelChoice'

/** The reply being streamed: everything the events have said so far. */
export type Pending = {
  user: string
  files: { name: string; mime: string }[]
  assistant: string
  steps: Step[]
  thought: string
  usage?: Usage
  context?: Context
  citations: Citation[]
  suggestions?: string
  notices: string[]
  proposals: ActionCardData[]
  check?: TeamCheckData
  replacing: boolean // regenerating: the stored last reply is hidden meanwhile
}

const fresh = (user: string, files: File[], replacing: boolean): Pending => ({
  user,
  files: files.map((f) => ({ name: f.name, mime: f.type })),
  assistant: '',
  steps: [],
  thought: '',
  citations: [],
  notices: [],
  proposals: [],
  replacing,
})

function applyEvent(p: Pending, name: string, data: StreamData): Pending {
  switch (name) {
    case 'context':
      return { ...p, context: data as Context }
    case 'step': {
      const step = data as unknown as Step
      const i = p.steps.findIndex((s) => s.id === step.id)
      const steps = i < 0 ? [...p.steps, step] : p.steps.map((s, j) => (j === i ? step : s))
      return { ...p, steps }
    }
    case 'token':
      return { ...p, assistant: p.assistant + String(data.text ?? '') }
    case 'thought':
      return { ...p, thought: p.thought + String(data.text ?? '') }
    case 'usage':
      return { ...p, usage: data as unknown as Usage }
    case 'citations':
      return { ...p, citations: (data.items as Citation[]) ?? [] }
    case 'suggestions':
      return { ...p, suggestions: String(data.html ?? '') }
    case 'notice':
      return {
        ...p,
        notices: [...p.notices, String(data.code)],
        assistant: data.code === 'blocked' ? '' : p.assistant, // the guardrail's reply takes its place
      }
    case 'proposal':
      return { ...p, proposals: [...p.proposals, cardFromEvent(data)] }
    case 'check':
      return { ...p, check: data as unknown as TeamCheckData }
    default:
      return p
  }
}

/** `/chat?ask=…` (the Today ask box) sends at once. The param leaves the address bar without a
 *  router navigation (that would remount the page and abort the stream); a reload then does not
 *  resend, and the first reply navigates to `/chat/:id` anyway. */
export function useAskOnce(send: (content: string) => Promise<void>, ready: boolean) {
  const [params] = useSearchParams()
  const ask = params.get('ask')
  const sent = useRef(false)
  useEffect(() => {
    if (!ask || !ready || sent.current) return
    // next tick: StrictMode's mount-unmount-mount would otherwise abort the stream just started
    const timer = setTimeout(() => {
      sent.current = true
      const url = new URL(window.location.href)
      url.searchParams.delete('ask')
      window.history.replaceState(window.history.state, '', url)
      void send(ask)
    }, 0)
    return () => clearTimeout(timer)
  }, [ask, ready, send])
}

const LOOK_EVERY_MS = 1500
const LOOK_FOR_MS = 150_000 // after a cut: the server ends every turn within about two minutes

/** The line dropped (a refusal is a plain object with a `detail`). */
const cut = (e: unknown) => e instanceof StreamCut || e instanceof TypeError

type Stored = { id: string; role: string; content: string }

/** The stream broke: the server may have finished the turn anyway. Look once, or until it is there
 *  when the line was cut (not refused); the reply counts only if this turn wrote it (`replyTo`). */
async function storedReply(
  qc: QueryClient,
  cid: string,
  user: string,
  before: string | undefined,
  wait: boolean,
  signal: AbortSignal | undefined,
) {
  const until = Date.now() + LOOK_FOR_MS
  let last = before ?? ''
  do {
    await new Promise((r) => setTimeout(r, LOOK_EVERY_MS))
    if (signal?.aborted) return undefined
    const seen = wait ? last : undefined
    const m: Stored[] | undefined = await fetchMessages(cid, seen).catch(() => undefined)
    if (signal?.aborted) return undefined
    const found = m && replyTo(m, user, before, wait)
    if (found) {
      qc.setQueryData(['messages', cid], m)
      return found
    }
    last = m?.at(-1)?.id ?? last
  } while (wait && Date.now() < until)
  return undefined
}

/** Who hears a spoken turn (ADR 0093): its chat, its words as they come, then how it ended. */
export type Hearer = { onChat: (id: string) => void; onText: (text: string) => void }
/** `stored`: it was stopped too late, the turn is in the chat. */
export type Reply = { cards: number; error?: unknown; stored?: boolean }

type Start = (id: string, onEvent: OnEvent, signal: AbortSignal, turn: string) => Promise<void>

/** The files did not arrive, so the message was never sent: no reply to look for. */
class UploadFailed extends Error {}

/** Upload the message's files, then send it: the chat shows both as one step. */
const sendWithFiles =
  (content: string, files: File[], model: string | undefined, t: ReturnType<typeof useT>): Start =>
  async (id, onEvent, signal, turn) => {
    const send = (ids: string[]) =>
      streamMessage(id, content, onEvent, signal, ids, model, false, turn)
    if (!files.length) return send([])
    const step = { id: 'files', label: t('coach.files.sending') }
    onEvent('step', { ...step, status: 'running' })
    const ids: string[] = []
    try {
      // one after the other: the chat numbers its files in the order they arrive
      for (const f of files) ids.push(await uploadFile({ chat: id }, f, signal))
    } catch (e) {
      throw new UploadFailed('', { cause: e })
    }
    onEvent('step', { ...step, label: t('coach.files.uploaded'), status: 'done' })
    return send(ids)
  }

/** The chat a new one's first message goes to. A failed first message is tried again in the same
 *  chat (its files are already there), unless the job, agent, flow or place to search changed. */
function useOpening() {
  const opened = useRef<{ key: string; id: string }>(undefined)
  const open = async (about: Parameters<typeof createConversation>[0]) => {
    const key = JSON.stringify(about)
    if (opened.current?.key !== key)
      opened.current = { key, id: (await createConversation(about)).id }
    return opened.current.id
  }
  const forget = () => {
    opened.current = undefined
  }
  return { open, forget }
}

/** What the caller and a spoken turn take from the events, as `show` draws them. */
function follow(hearer: Hearer | undefined, show: OnEvent) {
  const got = { cards: [] as ActionCardData[], messageId: '', answer: '' }
  const on: OnEvent = (name, data) => {
    if (name === 'proposal') got.cards.push(cardFromEvent(data))
    if (name === 'step') hearer?.onText('\n\n') // say what came before it now
    if (name === 'notice' && data.code === 'blocked') {
      got.answer = '' // the guardrail's reply takes the place of what had come
      hearer?.onText('\n\n')
    }
    if (name === 'done') got.messageId = String(data.message_id ?? '')
    if (name === 'token') {
      got.answer += String(data.text ?? '')
      hearer?.onText(String(data.text ?? ''))
    }
    show(name, data)
  }
  return { got, on }
}

type Turn = { id: string; abort: AbortController; cid?: string; stored?: Promise<boolean> }

/** Stop the turn on its way: the request is let go and the server told, so nothing is stored.
 *  Leaving the page only lets go, as a dropped line does: the answer is still written. */
function useStopper() {
  const turn = useRef<Turn>(undefined)
  const before = useRef<string>(undefined)
  useEffect(() => () => turn.current?.abort.abort(), [])
  const begin = (cid: string | undefined, last: string | undefined): Turn => {
    before.current = last
    return (turn.current = { id: crypto.randomUUID(), abort: new AbortController(), cid })
  }
  const end = () => {
    turn.current = undefined
  }
  const stop = () => {
    const now = turn.current
    if (!now || now.abort.signal.aborted) return
    now.abort.abort()
    if (now.cid) now.stored = stopTurn(now.cid, now.id, before.current).catch(() => false)
  }
  return { begin, end, stop }
}

/** The last finished answer, for a screen reader: said once, not token by token. A new chat's
 *  first answer arrives through the /chat -> /chat/:id navigation (a remount) as router state. */
function useSaid() {
  const location = useLocation()
  return useState(() => (location.state as { said?: string } | null)?.said ?? '')
}

/** The end of the transcript, kept in view as it grows. */
function useEndInView(messages: unknown, pending: unknown) {
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' }) // may return a Promise: never return it
  }, [messages, pending])
  return end
}

/** One streamed turn at a time. `back`: its text and files return to the box. */
function useRun(
  conversationId: string | undefined,
  about: Parameters<typeof createConversation>[0],
  back: (user: string, files: File[]) => void,
  opened?: (id: string, said: string) => void,
) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const [pending, setPending] = useState<Pending>()
  const [error, setError] = useState<unknown>()
  const [said, setSaid] = useSaid()
  const stopper = useStopper()
  const opening = useOpening()

  const land = opened ?? ((id, said) => navigate(`/chat/${id}`, { replace: true, state: { said } }))

  /** Run one streamed turn. `start` posts to the right endpoint; nothing is stored unless the
   *  reply completes, so on a failure or a stop the user's text and files go back in the box. */
  const run = async (
    user: string,
    files: File[],
    replacing: boolean,
    start: Start,
    hearer?: Hearer,
  ): Promise<Reply> => {
    if (pending) return { cards: 0 }
    setError(undefined)
    setPending(fresh(user, files, replacing))
    const { got, on } = follow(hearer, (name, data) =>
      setPending((p) => p && applyEvent(p, name, data)),
    )
    const before = qc.getQueryData<Stored[]>(['messages', conversationId])?.at(-1)?.id
    const turn = stopper.begin(conversationId, before)
    const reload = (id: string) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['messages', id] }),
        qc.invalidateQueries({ queryKey: ['conversations'] }),
      ])
    try {
      const id = conversationId ?? (await opening.open(about))
      turn.cid = id
      hearer?.onChat(id)
      await start(id, on, turn.abort.signal, turn.id)
      if (got.cards.length && got.messageId) saveLiveActions(qc, id, got.messageId, got.cards)
      await reload(id)
      setPending(undefined)
      setSaid(got.answer)
      if (!conversationId) land(id, got.answer)
      return { cards: got.cards.length }
    } catch (e) {
      const stopped = turn.abort.signal.aborted // a stop is not an error
      // "too late" counts only if the reply is this turn's (Telegram may have stored another)
      if (
        (await turn.stored) &&
        (await storedReply(qc, turn.cid!, user, before, false, undefined))
      ) {
        await reload(turn.cid!)
        setPending(undefined)
        if (!conversationId) land(turn.cid!, '')
        return { cards: got.cards.length, stored: true }
      }
      // said while we look: a wheel that turns and says nothing looks broken
      if (!stopped && cut(e)) setPending((p) => p && { ...p, notices: [...p.notices, 'line_lost'] })
      const stored =
        !stopped && turn.cid && !(e instanceof UploadFailed)
          ? await storedReply(qc, turn.cid, user, before, cut(e), turn.abort.signal)
          : undefined
      setPending(undefined)
      if (stored) {
        setSaid(stored.content)
        hearer?.onText(stored.content.slice(got.answer.length)) // what the cut line kept back
        if (!conversationId) land(turn.cid!, stored.content)
        return { cards: got.cards.length }
      }
      // a spoken turn that is stopped goes on in the person's next words, not in the box
      if (!replacing && !(hearer && stopped)) {
        back(user, files)
      }
      const why = e instanceof UploadFailed ? e.cause : e
      if (!stopped && !hearer) setError(why)
      return { cards: 0, error: stopped ? undefined : why }
    } finally {
      stopper.end()
    }
  }

  return { run, stop: stopper.stop, pending, error, said }
}

/** A chat's turns, and what is typed in the box meanwhile. `opened`: a new chat's first
 *  reply is stored (by default the page moves to `/chat/:id`). */
export function useChatTurn(
  conversationId: string | undefined,
  draftJob: string | null,
  agentId: string | null,
  initialText: string,
  messages: unknown,
  flowId: string | null = null,
  opened?: (id: string, said: string) => void,
  scope?: string[],
) {
  const [text, setText] = useState(initialText)
  const t = useT()
  const draft = useDraftFiles()
  const choice = useModelChoice()
  const about = { job_id: draftJob, agent_id: agentId, flow_id: flowId ?? undefined, scope }
  // beside what was typed or picked meanwhile
  const back = (user: string, files: File[]) => {
    setText((now) => (now ? `${user}\n${now}` : user))
    draft.restore(files)
  }
  const { run, stop, pending, error, said } = useRun(conversationId, about, back, opened)
  const end = useEndInView(messages, pending)

  const send = async (content: string) => {
    const files = draft.files
    if ((!content.trim() && !files.length) || pending) return
    setText('')
    draft.reset()
    await run(content, files, false, sendWithFiles(content, files, choice.model, t))
  }

  /** What the person said aloud: the answer is short, and heard as it is written. */
  const say = (content: string, hearer: Hearer) => {
    setText('')
    return run(
      content,
      [],
      false,
      (id, onEvent, signal, turn) =>
        streamMessage(id, content, onEvent, signal, [], choice.model, true, turn),
      hearer,
    )
  }

  const regenerate = (userText: string) =>
    conversationId &&
    void run(userText, [], true, (id, onEvent, signal, turn) =>
      regenerateReply(id, onEvent, signal, choice.model, turn),
    )

  return { text, setText, draft, choice, pending, error, said, end, stop, send, say, regenerate }
}
