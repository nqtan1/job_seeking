import { UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Skeleton } from '@/components/Skeleton'
import { buttonVariants } from '@/components/ui/button'
import { useProfile } from '@/features/candidate/api'
import { useAgent } from '@/features/helpers/api'
import { Avatar } from '@/features/helpers/Avatar'
import { useT } from '@/i18n'
import { useConversation, useMessages, useSetFocus } from './api'
import { Activity, Sources } from './Activity'
import { ActionCard, ActionCards, InboxRow } from './ActionCard'
import { stepsFromMeta, type Context } from './activity'
import { ChatList } from './ChatList'
import { AnswerTools, Bubble, ChatHome, Composer, DeleteChatButton } from './ChatParts'
import { useAskOnce, useChatTurn, type Pending } from './turn'

/** The assistant chat: the chats | the open one. `/chat` starts a chat; `/chat/:conversationId`
 *  reopens one. */
export function ChatPage() {
  const t = useT()
  const { conversationId } = useParams()
  const profile = useProfile()
  const history = useMessages(conversationId)
  const conversation = useConversation(conversationId)
  const setFocus = useSetFocus(conversationId)
  const [params] = useSearchParams()
  // `/chat?job=<id>` ("Discuss this job"): the job to focus a new chat on.
  const [draftJob, setDraftJob] = useState<string | null>(params.get('job'))
  // `/chat?agent=<id>` (Agents page): chat with that helper; a stored chat keeps its own.
  const agentId = conversationId ? (conversation.data?.agent_id ?? null) : params.get('agent')
  const focusJob = conversationId ? (conversation.data?.job_id ?? null) : draftJob
  // `/chat?draft=…` (askCoachUrl, from the tracker) prefills the box; the user reviews it and sends.
  const { text, setText, pending, error, said, end, stop, send, regenerate } = useChatTurn(
    conversationId,
    draftJob,
    agentId,
    params.get('draft') ?? '',
    history.data,
  )
  useAskOnce(send, !conversationId && !!profile.data)

  // With no CV, the Assistant conversation (the inbox) can still be read, not written to.
  const noCv = !profile.data && !profile.isError
  if (profile.isPending || (noCv && !!conversationId && conversation.isPending))
    return <Skeleton className="m-6 h-24" />
  if (noCv && conversation.data?.kind !== 'assistant')
    return (
      <div className="mx-auto max-w-lg p-6 pt-24">
        <EmptyState
          icon={UserRound}
          title={t('coach.cv.title')}
          description={t('coach.cv.description')}
          action={
            <Link to="/profile" className={buttonVariants()}>
              {t('coach.cv.upload')}
            </Link>
          }
        />
      </div>
    )

  const all = history.data ?? []
  const shown = pending?.replacing ? all.slice(0, -2) : all
  const lastUser = [...all].reverse().find((m) => m.role === 'user')?.content
  const empty = shown.length === 0 && !pending && !history.isLoading

  return (
    <div className="flex h-full">
      <ChatList />
      <div className="flex min-w-0 flex-1 flex-col">
        <ChatHeader agentId={agentId} conversationId={conversationId} />
        <section aria-label={t('coach.conversation')} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
            {history.isError && <ErrorMessage error={history.error} />}
            {empty && <ChatHome send={send} />}
            <Transcript
              conversationId={conversationId}
              shown={shown}
              pending={pending}
              lastUser={lastUser}
              regenerate={regenerate}
            />
            {error != null && <ErrorMessage error={error} />}
            {/* The visible transcript is not live (streamed tokens and a reload of the history
                would be read out piecemeal); each finished answer is announced once here. */}
            <p role="log" aria-live="polite" className="sr-only">
              {said}
            </p>
            <div ref={end} />
          </div>
        </section>
        {noCv ? (
          <CvNotice />
        ) : (
          <Composer
            text={text}
            setText={setText}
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
        )}
      </div>
    </div>
  )
}

/** In place of the message box until there is a CV. */
function CvNotice() {
  const t = useT()
  return (
    <p className="mx-auto w-full max-w-3xl p-4 text-sm text-muted-foreground">
      {t('coach.cv.send')}{' '}
      <Link to="/profile" className="font-medium text-primary underline">
        {t('coach.cv.upload')}
      </Link>
    </p>
  )
}

function ChatHeader({
  agentId,
  conversationId,
}: {
  agentId: string | null
  conversationId: string | undefined
}) {
  const t = useT()
  const navigate = useNavigate()
  const agent = useAgent(agentId ?? undefined)
  return (
    // The `Page` header's scale (big title, no toolbar bar); the chat keeps its own full-height layout.
    <header className="flex shrink-0 items-center gap-3 px-4 pt-6 pb-2 sm:px-6 sm:pt-8">
      <h1 className="flex min-w-0 items-center gap-2 text-2xl font-semibold tracking-tight sm:text-[1.75rem]">
        {agent.data && <Avatar spec={agent.data.avatar} size={28} />}
        <span className="truncate">
          {agentId ? (agent.data?.name ?? t('coach.agent')) : t('coach.title')}
        </span>
      </h1>
      {conversationId && (
        <div className="ml-auto">
          <DeleteChatButton
            id={conversationId}
            onDeleted={() => navigate('/chat', { replace: true })}
          />
        </div>
      )}
    </header>
  )
}

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

function Transcript({
  conversationId,
  shown,
  pending,
  lastUser,
  regenerate,
}: {
  conversationId: string | undefined
  shown: Message[]
  pending: Pending | undefined
  lastUser: string | undefined
  regenerate: (userText: string) => void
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
              />
            )}
            <Bubble role={m.role}>{m.content}</Bubble>
            {m.role === 'assistant' && <ActionCards conversationId={conversationId} message={m} />}
            {m.role === 'assistant' && m.meta && (
              <Sources
                citations={m.meta.citations ?? []}
                suggestionsHtml={m.meta.search_suggestions_html}
              />
            )}
            {m.role === 'assistant' && (
              <AnswerTools
                text={m.content}
                onRegenerate={
                  i === shown.length - 1 && !pending && lastUser
                    ? () => regenerate(lastUser)
                    : undefined
                }
              />
            )}
          </div>
        ),
      )}
      {pending && !pending.replacing && <Bubble role="user">{pending.user}</Bubble>}
      {pending && (
        <div className="space-y-2">
          <Activity
            running={!pending.assistant}
            steps={pending.steps}
            context={pending.context}
            citations={pending.citations}
            notices={pending.notices}
          />
          {pending.assistant && <Bubble role="assistant">{pending.assistant}</Bubble>}
          {pending.proposals.map((c) => (
            <ActionCard key={c.action_id} card={c} />
          ))}
          <Sources citations={pending.citations} suggestionsHtml={pending.suggestions} />
        </div>
      )}
    </>
  )
}
