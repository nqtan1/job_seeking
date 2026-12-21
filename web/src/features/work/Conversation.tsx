import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import type { RunView } from '@/lib/useRunEvents'
import type { Claim, Source, Work } from './api'
import { Answer } from './Answer'
import { LiveSteps } from './LiveSteps'
import { MessageBox } from './MessageBox'
import { useWorkText } from './messages'

/** The work's messages (yours, then the agent's answers with their citations), the running
 *  session's live steps and review, and the message box. */
export function Conversation({
  work,
  sources,
  claims,
  live,
  onCite,
  onHow,
}: {
  work: Work
  sources: Source[]
  claims: Claim[]
  live: { id: string; view: RunView } | null
  onCite: (s: Source) => void
  onHow: (sessionId: string) => void
}) {
  const t = useWorkText()
  const { lang } = useI18n()
  const last = work.sessions[0]
  const byId = new Map(sources.map((s) => [s.id, s]))
  // like a chat app: the latest exchange (your last message and what came after) is on screen,
  // older ones are one click away
  const [older, setOlder] = useState(false)
  const from = Math.max(
    0,
    work.messages.findLastIndex((m) => m.role === 'person'),
  )
  const shown = older ? work.messages : work.messages.slice(from)
  return (
    <section aria-label={t('work.conversation')} className="min-w-0 space-y-4">
      {!work.messages.length && !live && <p className="t-note">{t('work.start')}</p>}
      {from > 0 && (
        <Button variant="outline" size="sm" aria-expanded={older} onClick={() => setOlder(!older)}>
          {older ? t('work.hide_older') : t('work.show_older', { n: from })}
        </Button>
      )}
      <ol className="divide-y divide-rule">
        {shown.map((m) => (
          <li key={m.id} className="py-4">
            {m.role === 'person' ? (
              <>
                <p className="t-caps mb-1 text-soft">{t('work.you')}</p>
                <p className="border-l-2 border-ink pl-3 font-display text-xl italic">{m.text}</p>
              </>
            ) : (
              <Answer
                text={m.text}
                claims={claims.filter((c) => c.session_id === m.session_id)}
                sources={byId}
                onCite={onCite}
                onHow={m.session_id ? () => onHow(m.session_id as string) : undefined}
              />
            )}
          </li>
        ))}
      </ol>
      {live && <LiveSteps view={live.view} />}
      {!live && last?.status === 'failed' && (
        <p role="status" className="t-ui text-vermilion">
          {t('work.live.failed')}{' '}
          {last.reason
            ? reasonText(last.reason, lang)
            : last.stopped_by && t(`work.stopped.${last.stopped_by}`)}{' '}
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => onHow(last.id)}
          >
            {t('work.how')}
          </button>
        </p>
      )}
      <MessageBox workId={work.id} />
    </section>
  )
}
