import { useState } from 'react'
import { AiNote } from '@/components/AiNote'
import { Link, useParams, useSearchParams } from 'react-router'
import { useSearchState } from '@/lib/useSearchState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useProfile } from '@/features/candidate/api'
import { Modal } from '@/components/Modal'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { useConversation, useMessages, useSetFocus } from './api'
import { Activity, Sources } from './Activity'
import { ActionCard, ActionCards, InboxRow } from './ActionCard'
import { stepsFromMeta, type Context } from './activity'
import { ChatList } from './ChatList'
import { ChatBar } from './ChatBar'
import { SentFiles } from './Files'
import { FlowHome, TeamNote } from './FlowTeam'
import { AnswerTools, Bubble, ChatHome, Composer } from './ChatParts'
import { PANE_KEYS, useWide, type PaneSet, type PaneState } from './lib'
import { ChatPane } from './Pane'
import { useAskOnce, useChatTurn, type Pending } from './turn'

/** The assistant chat: the chats list | the open chat (top bar, transcript, message box). `/chat` starts a chat; `/chat/:conversationId`
 *  reopens one. */
export function ChatPage() {
  const t = useT()
  const { conversationId } = useParams()
  const history = useMessages(conversationId)
  const conversation = useConversation(conversationId)
  const setFocus = useSetFocus(conversationId)
  const [params] = useSearchParams()
  // `/chat?job=<id>` ("Discuss this job"): the job to focus a new chat on.
  const [draftJob, setDraftJob] = useState<string | null>(params.get('job'))
  // `/chat?agent=<id>` (Agents page): chat with that helper; a stored chat keeps its own.
  const agentId = conversationId ? (conversation.data?.agent_id ?? null) : params.get('agent')
  // `/chat?flow=<id>` (Automate): chat with that flow, whose agents answer as a team
  const flowId = conversationId ? (conversation.data?.flow_id ?? null) : params.get('flow')
  const focusJob = conversationId ? (conversation.data?.job_id ?? null) : draftJob
  // `/chat?draft=…` (askCoachUrl, from the tracker) prefills the box; the user reviews it and sends.
  const { text, setText, draft, pending, error, said, end, stop, send, regenerate } = useChatTurn(
    conversationId,
    draftJob,
    agentId,
    params.get('draft') ?? '',
    history.data,
    flowId,
  )
  useAskOnce(send, !conversationId)

  const { wide, pane, setPane, paneOpen, show } = usePane()
  // the chats list sits beside the chat only when the pane is not open; else it is the drawer
  const [listOpen, setListOpen] = useState(wide && !paneOpen)

  const all = history.data ?? []
  const shown = pending?.replacing ? all.slice(0, -2) : all
  const lastUser = [...all].reverse().find((m) => m.role === 'user')?.content
  const empty = shown.length === 0 && !pending && !history.isLoading

  return (
    <div className="flex gap-8 pane:h-full pane:min-h-0">
      {wide && listOpen && !paneOpen && <ChatsColumn />}
      {(!wide || paneOpen) && <ChatsDrawer open={listOpen} onClose={() => setListOpen(false)} />}
      <div className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-[72ch] flex-1 flex-col">
          <ChatBar
            agentId={agentId}
            flowId={flowId}
            conversationId={conversationId}
            listOpen={listOpen}
            onToggleList={() => setListOpen((o) => !o)}
            paneOpen={paneOpen}
            onTogglePane={() => setPane({ pane: paneOpen ? 'closed' : 'sources' })}
          />
          <section
            aria-label={t('coach.conversation')}
            className="min-h-0 flex-1 space-y-5 pb-4 pane:overflow-y-auto lg:pr-2"
          >
            {history.isError && <ErrorMessage error={history.error} />}
            {empty && <NewChat flowId={flowId} send={send} />}
            <Transcript
              conversationId={conversationId}
              shown={shown}
              pending={pending}
              lastUser={lastUser}
              regenerate={regenerate}
              send={send}
              show={show}
            />
            {all.at(-1)?.role === 'assistant' && !pending && <AiNote />}
            {error != null && <ErrorMessage error={error} />}
            <Announce said={said} />
            <div ref={end} />
          </section>
          <Composer
            text={text}
            setText={setText}
            draft={draft}
            pending={!!pending}
            send={send}
            onStop={stop}
            focus={{
              jobId: focusJob,
              focus: conversationId ? conversation.data?.focus : undefined,
              disabled: setFocus.isPending,
              onChange: (id) => (conversationId ? setFocus.mutate(id) : setDraftJob(id)),
            }}
          />
        </div>
      </div>
      <PaneColumn
        chat={conversationId}
        wide={wide}
        open={paneOpen}
        messages={all}
        state={pane}
        set={setPane}
      />
    </div>
  )
}

/** The pane (what the answer points to) is in the URL; from xl it is open unless closed, below it
 *  opens as a side panel on a click. */
function usePane() {
  const wide = useWide()
  const [pane, setPane] = useSearchState(PANE_KEYS)
  const paneOpen = wide ? pane.pane !== 'closed' : !!pane.pane && pane.pane !== 'closed'
  const show: PaneSet = (patch) => setPane({ pane: 'sources', ...patch })
  return { wide, pane, setPane, paneOpen, show }
}

/** The visible transcript is not live (streamed tokens and a reload of the history would be read
 *  out piecemeal); each finished answer is announced once here. */
function Announce({ said }: { said: string }) {
  return (
    <p role="log" aria-live="polite" className="sr-only">
      {said}
    </p>
  )
}

/** What a chat with no message yet shows. */
function NewChat(p: { flowId: string | null; send: (content: string) => Promise<void> }) {
  const profile = useProfile()
  const noCv = !profile.data && !profile.isPending && !profile.isError
  if (p.flowId) return <FlowHome flowId={p.flowId} send={p.send} />
  return (
    <>
      <ChatHome send={p.send} />
      {noCv && <CvHint />}
    </>
  )
}

/** The chat works without a CV; adding one makes career advice personal. */
function CvHint() {
  const t = useT()
  return (
    <p className="t-note">
      {t('coach.cv.hint')}{' '}
      <Link to="/profile" className="text-vermilion underline underline-offset-2">
        {t('coach.cv.upload')}
      </Link>
    </p>
  )
}

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

function Transcript({
  conversationId,
  shown,
  pending,
  lastUser,
  regenerate,
  send,
  show,
}: {
  conversationId: string | undefined
  shown: Message[]
  pending: Pending | undefined
  lastUser: string | undefined
  regenerate: (userText: string) => void
  send: (content: string) => Promise<void>
  show: PaneSet
}) {
  const t = useT()
  return (
    <>
      {shown.map((m, i) =>
        m.meta?.inbox ? (
          <InboxRow key={m.id} inbox={m.meta.inbox} text={m.content} />
        ) : (
          <div key={m.id} className="space-y-2">
            {m.role === 'assistant' && m.meta && (
              <Activity
                steps={stepsFromMeta(m.meta, t)}
                context={m.meta.context as Context}
                queries={m.meta.queries}
                citations={m.meta.citations}
                notices={m.meta.degraded}
                thought={m.meta.thought}
                usage={m.meta.usage}
              />
            )}
            <SentFiles files={m.files ?? []} onOpen={(id) => show({ pane: 'files', file: id })} />
            {(m.content || m.role === 'assistant') && (
              <Bubble
                role={m.role}
                cites={m.meta?.citations}
                onCite={(i) => show({ msg: m.id, cite: String(i) })}
              >
                {m.content}
              </Bubble>
            )}
            {m.role === 'assistant' && m.meta && (
              <TeamNote
                steps={m.meta.steps ?? []}
                check={m.meta.check}
                onFix={i === shown.length - 1 && !pending ? (text) => void send(text) : undefined}
              />
            )}
            {m.role === 'assistant' && (
              <ActionCards
                conversationId={conversationId}
                message={m}
                onShow={(w) => show({ msg: m.id, pane: w.run ? 'run' : 'job', ...w })}
              />
            )}
            {m.role === 'assistant' && m.meta && (
              <Sources
                citations={m.meta.citations ?? []}
                suggestionsHtml={m.meta.search_suggestions_html}
                onOpen={(i) => show({ msg: m.id, cite: String(i) })}
              />
            )}
            {m.role === 'assistant' && m.meta?.job_ref && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => show({ msg: m.id, pane: 'job', job: m.meta!.job_ref!.job_id })}
              >
                {t('coach.pane.show_job')}
              </Button>
            )}
            {m.role === 'assistant' && (
              <AnswerTools
                text={m.content}
                onRegenerate={
                  i === shown.length - 1 && !pending && lastUser !== undefined
                    ? () => regenerate(lastUser)
                    : undefined
                }
              />
            )}
          </div>
        ),
      )}
      {pending && <Streaming pending={pending} />}
    </>
  )
}

/** The turn being written: what the user said and everything streamed so far. */
function Streaming({ pending }: { pending: Pending }) {
  return (
    <>
      {!pending.replacing && <SentFiles files={pending.files} />}
      {!pending.replacing && pending.user && <Bubble role="user">{pending.user}</Bubble>}
      <div className="space-y-2">
        <Activity
          running={!pending.assistant || pending.steps.some((s) => s.status === 'running')}
          thought={pending.thought}
          usage={pending.usage}
          steps={pending.steps}
          context={pending.context}
          citations={pending.citations}
          notices={pending.notices}
        />
        {pending.assistant && <Bubble role="assistant">{pending.assistant}</Bubble>}
        {pending.check && <TeamNote steps={[]} check={pending.check} />}
        {pending.proposals.map((c) => (
          <ActionCard key={c.action_id} card={c} />
        ))}
        <Sources citations={pending.citations} suggestionsHtml={pending.suggestions} />
      </div>
    </>
  )
}

function ChatsColumn() {
  return (
    <aside
      aria-label={useT()('coach.chats')}
      className="hidden h-full w-64 shrink-0 overflow-y-auto xl:block"
    >
      <ChatList />
    </aside>
  )
}

function ChatsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  return (
    <Modal side open={open} label={t('coach.chats')} onClose={onClose}>
      <div className="p-5">
        <button
          type="button"
          className="t-ui mb-3 ml-auto block hover:text-vermilion"
          onClick={onClose}
        >
          {t('coach.chats_close')}
        </button>
        <ChatList onPick={onClose} />
      </div>
    </Modal>
  )
}

/** The pane: a sticky half beside the chat from xl, a side panel below it. */
function PaneColumn({
  chat,
  wide,
  open,
  messages,
  state,
  set,
}: {
  chat: string | undefined
  wide: boolean
  open: boolean
  messages: Message[]
  state: PaneState
  set: PaneSet
}) {
  const t = useT()
  if (!open) return null
  const pane = (close: string) => (
    <ChatPane
      chat={chat}
      messages={messages}
      state={state}
      set={set}
      onClose={() => set({ pane: close })}
    />
  )
  return wide ? (
    <div className="hidden h-full min-w-0 flex-1 basis-0 overflow-y-auto border-l border-rule pl-8 xl:block">
      {pane('closed')}
    </div>
  ) : (
    <Modal side open label={t('coach.pane.aria')} onClose={() => set({ pane: '' })}>
      <div className="p-5">{pane('')}</div>
    </Modal>
  )
}
