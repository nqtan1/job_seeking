import { Link } from 'react-router'
import { Kicker } from '@/components/type/Kicker'
import { useI18n } from '@/i18n'
import { appPath } from '@/lib/inbox'
import { relTime, when } from '@/lib/time'
import { cn } from 'cn'
import { FOCUS, type Item, KIND_COLOUR } from './lib'
import { useInboxText } from './messages'
import { FlowReviewDetail, SessionReviewDetail } from './ReviewDetail'

function Ago({ iso }: { iso: string }) {
  const { locale } = useI18n()
  return (
    <time dateTime={iso} title={when(iso, locale)} className="t-ui shrink-0 text-soft tabular-nums">
      {relTime(iso, locale, undefined, true)}
    </time>
  )
}

export function Row({ item, here, onOpen }: { item: Item; here: boolean; onOpen: () => void }) {
  const t = useInboxText()
  return (
    <button
      type="button"
      aria-current={here || undefined}
      onClick={onOpen}
      className={cn(
        'flex min-h-11 w-full items-start gap-3 rounded-(--control-radius) py-2 text-left',
        FOCUS,
        here && 'bg-sheet',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className={cn('t-caps', KIND_COLOUR[item.kind])}>{t(`inbox.kind.${item.kind}`)}</span>
        <span className="t-ui text-soft"> · {t(`inbox.from.${item.source}`)}</span>
        <span
          className={cn(
            't-body line-clamp-2 block break-words',
            item.kind === 'review' && 'font-semibold',
          )}
        >
          {item.title}
        </span>
      </span>
      <Ago iso={item.at} />
    </button>
  )
}

/** The chosen message: a review to decide, or a line to read with the page it points to. */
export function Detail({ item, onDone }: { item: Item; onDone: () => void }) {
  const t = useInboxText()
  const link = item.source === 'line' ? appPath(item.link) : null
  return (
    <article
      aria-labelledby="inbox-item"
      className="space-y-3 border-t-[3px] border-double border-ink pt-3"
    >
      <Kicker className={KIND_COLOUR[item.kind]}>
        {t(`inbox.kind.${item.kind}`)} · {t(`inbox.from.${item.source}`)} · <Ago iso={item.at} />
      </Kicker>
      <h2 id="inbox-item" className="t-display-m break-words">
        {item.title}
      </h2>
      {item.source === 'flow' && <FlowReviewDetail runId={item.runId} onDone={onDone} />}
      {item.source === 'session' && (
        <SessionReviewDetail sessionId={item.sessionId} onDone={onDone} />
      )}
      {link && (
        <Link to={link} className={cn('t-ui font-semibold text-vermilion hover:underline', FOCUS)}>
          {t('inbox.open')}
        </Link>
      )}
    </article>
  )
}
