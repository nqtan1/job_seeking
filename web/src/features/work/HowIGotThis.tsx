import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import { useSteps } from './api'
import { useStepName, useWorkText } from './messages'

const SHOWN = { ok: 1, failed: 1, waiting: 1 }

const line = (m: Record<string, string> | null) =>
  Object.entries(m ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ')

/** What an agent did for its part, read when it is opened. */
function PartSteps({ id, title }: { id: string; title: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className="t-ui" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer break-words py-1.5 text-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-vermilion">
        {title}
      </summary>
      <div className="border-l border-rule pl-3">
        {open && <HowIGotThis sessionId={id} at="" />}
      </div>
    </details>
  )
}

/** "How I got this": every step of a session in order, its tool, what it was given, what came
 *  back, and why it ended as it did (the reason in words). */
export function HowIGotThis({ sessionId, at }: { sessionId: string; at: string }) {
  const t = useWorkText()
  const name = useStepName()
  const { lang } = useI18n()
  const q = useSteps(sessionId, at)
  if (!sessionId) return <p className="t-note">{t('work.no_steps')}</p>
  if (q.error) return <ErrorMessage error={q.error} />
  if (!q.data) return <ListSkeleton />
  if (!q.data.length) return <p className="t-note">{t('work.no_steps')}</p>
  return (
    <ol className="divide-y divide-rule">
      {q.data.map((s) => (
        <li key={s.id} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 py-3">
          <span className="font-display text-2xl text-vermilion">{s.n}</span>
          <div className="space-y-1">
            <p className="t-body font-semibold text-ink">{name(s.title, s.tool_id)}</p>
            {s.thought && (
              <p className="t-ui break-words text-soft italic">
                {t('work.thought')}: {s.thought}
              </p>
            )}
            {s.notes && (
              <p className="t-ui break-words whitespace-pre-line text-soft">
                {t('work.notes')}: {s.notes}
              </p>
            )}
            {line(s.inputs) && (
              <p className="t-ui break-words text-soft">
                {t('work.given')}: {line(s.inputs)}
              </p>
            )}
            {line(s.result) && (
              <p className="t-ui line-clamp-3 break-words text-soft">
                {t('work.result')}: {line(s.result)}
              </p>
            )}
            {(s.agents ?? []).map((a) => (
              <PartSteps key={a.id} id={a.id} title={a.title} />
            ))}
            <p className="t-ui text-ink">
              {t(`work.st.${s.state in SHOWN ? (s.state as keyof typeof SHOWN) : 'running'}`)}
              {s.reason && s.reason !== 'ok' && ` · ${reasonText(s.reason, lang)}`}
            </p>
          </div>
        </li>
      ))}
    </ol>
  )
}
