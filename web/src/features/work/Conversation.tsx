import type { RunView } from '@/lib/useRunEvents'
import type { Source, Work } from './api'
import { Answer } from './Answer'
import { LiveSteps } from './LiveSteps'
import { MessageBox } from './MessageBox'
import { useWorkText } from './messages'

/** The work's messages (yours, then the agent's answers with their citations), the running
 *  session's live steps and review, and the message box. */
export function Conversation({
  work,
  sources,
  live,
  onCite,
  onHow,
}: {
  work: Work
  sources: Source[]
  live: { id: string; view: RunView } | null
  onCite: (s: Source) => void
  onHow: (sessionId: string) => void
}) {
  const t = useWorkText()
  return (
    <section aria-label={t('work.conversation')} className="min-w-0 space-y-4">
      {!work.messages.length && !live && <p className="t-note">{t('work.start')}</p>}
      <ol className="divide-y divide-rule">
        {work.messages.map((m) => (
          <li key={m.id} className="py-4">
            {m.role === 'person' ? (
              <>
                <p className="t-caps mb-1 text-soft">{t('work.you')}</p>
                <p className="border-l-2 border-ink pl-3 font-display text-xl italic">{m.text}</p>
              </>
            ) : (
              <Answer
                text={m.text}
                sources={sources.filter((s) => s.session_id === m.session_id)}
                onCite={onCite}
                onHow={m.session_id ? () => onHow(m.session_id as string) : undefined}
              />
            )}
          </li>
        ))}
      </ol>
      {live && <LiveSteps sessionId={live.id} view={live.view} />}
      <MessageBox workId={work.id} />
    </section>
  )
}
