import { Check } from 'lucide-react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { safeLink } from '@/lib/links'
import { type TracePassage, type TraceStep, useTrace } from './api'
import { useStepName, useWorkText } from './messages'

const OPEN =
  'block w-full min-h-11 py-1.5 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion'

function Passage({ p, onOpen }: { p: TracePassage; onOpen: (p: TracePassage) => void }) {
  const t = useWorkText()
  const title = p.title || p.url || '—'
  const quote = <span className="font-display line-clamp-3 italic text-soft">“{p.quote}”</span>
  if (p.document_id && p.page)
    return (
      <button
        type="button"
        className={OPEN}
        aria-label={t('work.read_open', { title, n: p.page })}
        onClick={() => onOpen(p)}
      >
        <span className="t-ui block font-semibold text-ink">
          {title} · {t('work.read_page', { n: p.page })}
        </span>
        {quote}
      </button>
    )
  const link = safeLink(p.url)
  const host = (() => {
    try {
      return new URL(p.url ?? '').host
    } catch {
      return ''
    }
  })()
  return (
    <div className="py-1.5">
      <span className="t-ui block font-semibold text-ink">
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
          >
            {title}
          </a>
        ) : (
          title
        )}
        {host && <span className="font-normal text-soft"> · {host}</span>}
      </span>
      {quote}
    </div>
  )
}

function Step({ s, onOpen }: { s: TraceStep; onOpen: (p: TracePassage) => void }) {
  const t = useWorkText()
  const name = useStepName()
  return (
    <li className="grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 py-3">
      <span className="font-display text-2xl text-vermilion">{s.n}</span>
      <div className="min-w-0 space-y-2">
        <p className="t-body font-semibold text-ink">
          {name(s.tool_id ?? 'plan', s.tool_id)}
          {s.ms != null && (
            <span className="t-ui font-normal text-soft">
              {' · '}
              {t('work.read_s', { s: (s.ms / 1000).toFixed(1) })}
            </span>
          )}
        </p>
        {s.query && (
          <blockquote className="t-ui border-l-2 border-vermilion pl-3 break-words text-ink">
            <span className="sr-only">{t('work.read_asked')}: </span>“{s.query}”
          </blockquote>
        )}
        {s.plan_summary && <p className="t-note">{s.plan_summary}</p>}
        {s.passages.length > 0 && (
          <ul className="divide-y divide-rule">
            {s.passages.map((p, i) => (
              <li key={`${p.document_id ?? p.url}-${p.page}-${i}`}>
                <Passage p={p} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
        {s.claims.length > 0 && (
          <ul aria-label={t('work.read_claims')} className="space-y-1">
            {s.claims.map((c) => (
              <li key={c.id} className="t-ui flex gap-2 text-ink">
                {c.verified ? (
                  <Check
                    className="mt-0.5 size-4 shrink-0 text-vermilion"
                    aria-label={t('work.verified')}
                  />
                ) : (
                  <span
                    className="mt-0.5 size-4 shrink-0 text-soft"
                    aria-label={t('work.unchecked')}
                  >
                    ?
                  </span>
                )}
                <span className="min-w-0 break-words">
                  {c.text}
                  {basedOn(s, c.evidence_ids).length > 0 && (
                    <span className="t-note block">
                      {t('work.read_based')}: {basedOn(s, c.evidence_ids).join(' · ')}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  )
}

const basedOn = (s: TraceStep, ids: string[]) =>
  s.passages
    .filter((p) => p.evidence_id && ids.includes(p.evidence_id))
    .map((p) => `${p.title || p.url || '—'}${p.page ? ` p.${p.page}` : ''}`)

/** "What it read": a session's steps in order, each with what it asked, the passages it read
 *  (paper, page, quote) and what it concluded. A passage opens its paper at that page. */
export function ReadTrace({
  workId,
  sessionId,
  at,
  onOpen,
}: {
  workId: string
  sessionId: string
  at: string
  onOpen: (p: TracePassage) => void
}) {
  const t = useWorkText()
  const q = useTrace(workId, sessionId, at)
  if (!sessionId) return <p className="t-note">{t('work.read_empty')}</p>
  if (q.error) return <ErrorMessage error={q.error} />
  if (!q.data) return <ListSkeleton />
  if (!q.data.length) return <p className="t-note">{t('work.read_empty')}</p>
  return (
    <ol aria-label={t('work.read')} className="divide-y divide-rule">
      {q.data.map((s) => (
        <Step key={s.n} s={s} onOpen={onOpen} />
      ))}
    </ol>
  )
}
