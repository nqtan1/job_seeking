import { useI18n } from '@/i18n'
import { reasonText } from '@/lib/reasons'
import { useAgentText } from './messages'

const BTN =
  'rounded-sm border border-rule px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-vermilion disabled:opacity-50'

/** One thing waiting for the person: what, why it waits, and the three answers. */
export function ReviewCard({
  title,
  summary,
  reason = 'needs_review',
  pending = false,
  onApprove,
  onEdit,
  onReject,
}: {
  title: string
  /** What will happen if approved. */
  summary: string
  reason?: string
  /** A decision is on its way: the answers wait. */
  pending?: boolean
  onApprove: () => void
  onEdit: () => void
  onReject: () => void
}) {
  const { lang } = useI18n()
  const t = useAgentText()
  return (
    <section aria-label={title} className="rounded-md border border-rule bg-sheet p-4">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-2 text-sm text-ink">
        <span className="text-soft">{t('agent.review.what')}: </span>
        {summary}
      </p>
      <p className="mt-1 text-sm text-soft">{reasonText(reason, lang)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className={`${BTN} bg-ink text-paper`}
          onClick={onApprove}
        >
          {t('agent.review.approve')}
        </button>
        <button type="button" disabled={pending} className={`${BTN} text-ink`} onClick={onEdit}>
          {t('agent.review.edit')}
        </button>
        <button type="button" disabled={pending} className={`${BTN} text-ink`} onClick={onReject}>
          {t('agent.review.reject')}
        </button>
      </div>
    </section>
  )
}
