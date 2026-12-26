import { Button } from '@/components/ui/button'
import { Listen } from '@/features/voice/Listen'
import { useT } from '@/i18n'
import type { useMessages } from './api'
import { Activity, Guardrail, Sources } from './Activity'
import { ActionCard, ActionCards, InboxRow } from './ActionCard'
import { stepsFromMeta, type Context } from './activity'
import { AnswerTools, Bubble } from './ChatParts'
import { MadeFiles, SentFiles } from './Files'
import { TeamNote } from './FlowTeam'
import type { PaneSet } from './lib'
import { Rating } from './Rating'
import type { Pending } from './turn'

/** The visible transcript is not live (streamed tokens and a reload of the history would be read
 *  out piecemeal); each finished answer is announced once here. */
export function Announce({ said }: { said: string }) {
  return (
    <p role="log" aria-live="polite" className="sr-only">
      {said}
    </p>
  )
}

type Message = NonNullable<ReturnType<typeof useMessages>['data']>[number]

/** What an answer read and did before it was written. */
function Did({ meta }: { meta: NonNullable<Message['meta']> }) {
  const t = useT()
  return (
    <Activity
      steps={stepsFromMeta(meta, t)}
      context={meta.context as Context}
      queries={meta.queries}
      citations={meta.citations}
      notices={meta.degraded}
      thought={meta.thought}
      usage={meta.usage}
    />
  )
}

/** The messages of a chat, then the reply being written (`/chat` and the chat on Today). */
export function Transcript({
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
            {m.role === 'assistant' && m.meta && <Did meta={m.meta} />}
            {m.role === 'user' && (
              <SentFiles files={m.files ?? []} onOpen={(id) => show({ pane: 'files', file: id })} />
            )}
            {m.meta?.degraded?.includes('blocked') ? (
              <Guardrail>
                <Bubble role="assistant">{m.content}</Bubble>
              </Guardrail>
            ) : (
              (m.content || m.role === 'assistant') && (
                <Bubble
                  role={m.role}
                  cites={m.meta?.citations}
                  onCite={(i) => show({ msg: m.id, cite: String(i) })}
                >
                  {m.content}
                </Bubble>
              )
            )}
            {m.role === 'assistant' && (
              <MadeFiles files={m.files ?? []} onOpen={(id) => show({ pane: 'files', file: id })} />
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
              >
                {m.meta?.model && <Rating conversationId={conversationId} message={m} />}
                <Listen text={m.content} />
              </AnswerTools>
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
        {pending.assistant &&
          (pending.notices.includes('blocked') ? (
            <Guardrail>
              <Bubble role="assistant">{pending.assistant}</Bubble>
            </Guardrail>
          ) : (
            <Bubble role="assistant" live>
              {pending.assistant}
            </Bubble>
          ))}
        {pending.check && <TeamNote steps={[]} check={pending.check} />}
        {pending.proposals.map((c) => (
          <ActionCard key={c.action_id} card={c} />
        ))}
        <Sources citations={pending.citations} suggestionsHtml={pending.suggestions} />
      </div>
    </>
  )
}
