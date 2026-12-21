import type { UseQueryResult } from '@tanstack/react-query'
import { lazy, Suspense } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton, Skeleton } from '@/components/Skeleton'
import { cn } from 'cn'
import type { Source } from './api'
import { safeLink } from '@/lib/links'
import { READER_HEIGHT, sourceName } from './lib'
import { useWorkText } from './messages'

// The viewer (and pdf.js behind it) loads only when a library source is opened.
const Reader = lazy(() => import('@/components/reader/Reader').then((m) => ({ default: m.Reader })))

const Frame = () => (
  <div style={{ height: READER_HEIGHT }}>
    <Skeleton className="size-full" />
  </div>
)

/** The quotes the work's agent kept; the chosen one opens in the reader at the quote (a library
 *  item) or is shown with a link to its page (a web page read then). */
export function Sources({
  query,
  cite,
  doc,
  page,
  onPick,
}: {
  query: UseQueryResult<Source[]>
  cite: string
  doc: string
  page: number
  onPick: (s: Source) => void
}) {
  const t = useWorkText()
  if (query.error) return <ErrorMessage error={query.error} />
  if (!query.data) return <ListSkeleton />
  if (!query.data.length && !doc) return <p className="t-note">{t('work.no_sources')}</p>
  const chosen = query.data.find((s) => s.id === cite)
  const docId = chosen?.document_id ?? doc
  return (
    <div className="space-y-4">
      <ul aria-label={t('work.sources')} className="divide-y divide-rule border-y border-rule">
        {query.data.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              aria-current={s.id === cite || undefined}
              onClick={() => onPick(s)}
              className={cn(
                'flex min-h-11 w-full flex-col items-start py-2 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
                s.id === cite && 'bg-sheet',
              )}
            >
              <span className="t-caps text-soft">{t(`work.kind.${s.kind}`)}</span>
              <span className="t-ui font-semibold text-ink">{sourceName(s)}</span>
              <span className="t-note line-clamp-2">“{s.quote}”</span>
            </button>
          </li>
        ))}
      </ul>
      {chosen?.kind === 'web' ? (
        <figure className="space-y-2">
          <blockquote className="t-body border-l-2 border-vermilion pl-3">
            {chosen.quote}
          </blockquote>
          {safeLink(chosen.url) && (
            <a
              href={safeLink(chosen.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="t-ui font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
            >
              {t('work.open_page')}: {sourceName(chosen)}
            </a>
          )}
        </figure>
      ) : docId ? (
        <Suspense fallback={<Frame />}>
          <Reader
            key={docId}
            docId={docId}
            cite={chosen?.cite ?? (page ? { page, boxes: [] } : undefined)}
            height={READER_HEIGHT}
          />
        </Suspense>
      ) : (
        <p className="t-note">{t('work.pick_source')}</p>
      )}
    </div>
  )
}
