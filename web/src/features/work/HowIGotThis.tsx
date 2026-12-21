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
