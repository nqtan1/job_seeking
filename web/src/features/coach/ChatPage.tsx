import { useState } from 'react'
import { AiNote } from '@/components/AiNote'
import { Link, useLocation, useParams, useSearchParams } from 'react-router'
import { useSearchState } from '@/lib/useSearchState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { useProfile } from '@/features/candidate/api'
import { Modal } from '@/components/Modal'
import { useT } from '@/i18n'
import { useConversation, useMessages } from './api'
import { ChatList } from './ChatList'
import { ChatBar } from './ChatBar'
import { FlowHome } from './FlowTeam'
import { ChatHome, Composer } from './ChatParts'
import { useFollowShared } from './shared'
import { TelegramHint } from './TelegramHint'
import { PANE_KEYS, useWide, type PaneSet, type PaneState } from './lib'
import { ChatPane } from './Pane'
import { useChatScope, useJobFocus } from './about'
import { Announce, Transcript } from './Transcript'
import { useAskOnce, useChatTurn } from './turn'

/** The assistant chat: the chats list | the open chat (top bar, transcript, message box). `/chat` starts a chat; `/chat/:conversationId`
 *  reopens one. */
export function ChatPage() {
  const { conversationId } = useParams()
  const history = useMessages(conversationId)
  const conversation = useConversation(conversationId)
  const [params] = useSearchParams()
  // `/chat?job=<id>` ("Discuss this job"): the job to focus a new chat on.
  const job = useJobFocus(conversationId, params.get('job'))
  // `/chat?agent=<id>` (Agents page): chat with that helper; a stored chat keeps its own.
  const agentId = conversationId ? (conversation.data?.agent_id ?? null) : params.get('agent')
  // `/chat?flow=<id>` (Automate): chat with that flow, whose agents answer as a team
  const flowId = conversationId ? (conversation.data?.flow_id ?? null) : params.get('flow')
  // `/chat?scope=<ids>` (askLibraryUrl, from the Library): the papers a new chat searches
  const first = params.get('scope')?.split(',')
  const scope = useChatScope(conversationId, { agentId, flowId, first })
  // a long draft (a work to repeat) comes as router state, not in the address
  const handed = (useLocation().state as { draft?: string } | null)?.draft
  // `/chat?draft=…` (askCoachUrl, from the tracker) prefills the box; the user reviews it and sends.
  const { text, setText, draft, choice, pending, error, said, end, stop, send, say, regenerate } =
    useChatTurn(
      conversationId,
      job.draft,
      agentId,
      params.get('draft') ?? handed ?? '',
      history.data,
      flowId,
      undefined,
      scope.draft,
    )
  useAskOnce(send, !conversationId)
  const shared = useFollowShared(conversationId, conversation.data?.kind, !!pending)
  // the chief's chat (ADR 0090): no job, agent or flow
  const chief = !agentId && !flowId && !job.focus.jobId

  const { wide, pane, setPane, paneOpen, show } = usePane()
  // the chats list sits beside the chat when there is room and the pane does not take it; else it is
  // the drawer, with a state of its own: folding the phone must not throw it over the chat
  const beside = useWide(640) && !(wide && paneOpen)
  const [column, setColumn] = useState(!(wide && paneOpen))
  const [drawer, setDrawer] = useState(false)

  const all = history.data ?? []

  return (
    <div className="flex h-full min-h-0 gap-5 lg:gap-8">
      {beside && column && <ChatsColumn />}
      {!beside && <ChatsDrawer open={drawer} onClose={() => setDrawer(false)} />}
      <div className="flex min-h-0 min-w-0 flex-1 basis-0 flex-col">
        <div className="mx-auto flex min-h-0 w-full max-w-[72ch] flex-1 flex-col">
          <ChatBar
            agentId={agentId}
            flowId={flowId}
            conversationId={conversationId}
            shared={shared}
            listOpen={beside ? column : drawer}
            onToggleList={() => (beside ? setColumn : setDrawer)((o) => !o)}
            paneOpen={paneOpen}
            onTogglePane={() => setPane({ pane: paneOpen ? 'closed' : 'sources' })}
          />
          <ChatLog
            {...{ conversationId, history, pending, error, said, end, flowId, chief }}
            {...{ regenerate, send, show }}
          />
          {chief && <TelegramHint />}
          <Composer
            text={text}
            setText={setText}
            draft={draft}
            choice={choice}
            scope={scope.bar}
            pending={!!pending}
            send={send}
            chat={conversationId}
            who={agentId ?? flowId}
            say={say}
            onStop={stop}
            focus={job.focus}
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

/** The messages of the open chat, or what a new one offers. */
function ChatLog({
  conversationId,
  history,
  pending,
  error,
  said,
  end,
  flowId,
  chief,
  regenerate,
  send,
  show,
}: Pick<ReturnType<typeof useChatTurn>, 'pending' | 'error' | 'said' | 'end' | 'send'> & {
  conversationId: string | undefined
  history: ReturnType<typeof useMessages>
  flowId: string | null
  chief: boolean
  regenerate: (userText: string) => void
  show: PaneSet
}) {
  const t = useT()
  const all = history.data ?? []
  const shown = pending?.replacing ? all.slice(0, -2) : all
  const lastUser = [...all].reverse().find((m) => m.role === 'user')?.content
  const empty = shown.length === 0 && !pending && !history.isLoading
  return (
    <section
      aria-label={t('coach.conversation')}
      className="relative min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain pb-4 lg:pr-2"
    >
      {history.isError && <ErrorMessage error={history.error} />}
      {empty && <NewChat flowId={flowId} chief={chief} send={send} />}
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
  )
}

/** The pane (what the answer points to) is in the URL; from xl it is open unless closed, below it
 *  opens as a side panel on a click. */
function usePane() {
  const wide = useWide(1280)
  const [pane, setPane] = useSearchState(PANE_KEYS)
  const paneOpen = wide ? pane.pane !== 'closed' : !!pane.pane && pane.pane !== 'closed'
  const show: PaneSet = (patch) => setPane({ pane: 'sources', ...patch })
  return { wide, pane, setPane, paneOpen, show }
}

/** What a chat with no message yet shows. */
function NewChat(p: {
  flowId: string | null
  chief: boolean
  send: (content: string) => Promise<void>
}) {
  const profile = useProfile()
  const noCv = !profile.data && !profile.isPending && !profile.isError
  if (p.flowId) return <FlowHome flowId={p.flowId} send={p.send} />
  return (
    <>
      <ChatHome chief={p.chief} send={p.send} />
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

function ChatsColumn() {
  return (
    <aside
      aria-label={useT()('coach.chats')}
      className="relative h-full w-52 shrink-0 overflow-y-auto lg:w-64"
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
