import type { UseQueryResult } from '@tanstack/react-query'
import { lazy, Suspense, useMemo } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton, Skeleton } from '@/components/Skeleton'
import { cn } from 'cn'
import { type ScopeItem, type Source, useTrace } from './api'
import { safeLink } from '@/lib/links'
import { readerHeight, sourceName, withPassages } from './lib'
import { useWorkText } from './messages'

// The viewer (and pdf.js behind it) loads only when a library source is opened.
const Reader = lazy(() => import('@/components/reader/Reader').then((m) => ({ default: m.Reader })))

const Frame = () => (
  <div style={{ height: readerHeight() }}>
    <Skeleton className="size-full" />
  </div>
)

/** The quotes the work's agent kept and the library pages the shown session read; the chosen one
 *  opens in the reader at the quote (a library item) or is shown with a link to its page (a web
 *  page read then). None yet: the work's first chosen paper is open. */
export function Sources({
  query,
  trace,
  scope,
  cite,
  doc,
  page,
  onPick,
}: {
  query: UseQueryResult<Source[]>
  /** The shown session, as `useTrace` reads it. */
  trace: { workId: string; session: string; at: string }
  scope: ScopeItem[]
  cite: string
  doc: string
  page: number
  onPick: (s: Pick<Source, 'id' | 'document_id'>) => void
}) {
  const t = useWorkText()
  const read = useTrace(trace.workId, trace.session, trace.at)
  // kept between renders: a new `cite` object would scroll the reader back to its page
  const list = useMemo(() => withPassages(query.data ?? [], read.data), [query.data, read.data])
  if (query.error) return <ErrorMessage error={query.error} />
  if (!query.data || read.isLoading) return <ListSkeleton />
  const first =
    doc ||
    (list.length ? '' : (scope.find((p) => p.kind === 'paper' || p.kind === 'web')?.id ?? ''))
  if (!list.length && !first) return <p className="t-note">{t('work.no_sources')}</p>
  // nothing chosen yet: the first source is open, so the paper is always on screen
  const chosen = list.find((s) => s.id === cite) ?? (first ? undefined : list[0])
  const docId = chosen?.document_id ?? first
  return (
    <div className="space-y-4">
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
        <>
          {chosen && <p className="t-note line-clamp-3">“{chosen.quote}”</p>}
          <Suspense fallback={<Frame />}>
            <Reader
              key={docId}
              docId={docId}
              cite={chosen?.cite ?? (page ? { page, boxes: [] } : undefined)}
              mode="preview"
              height={readerHeight()}
            />
          </Suspense>
        </>
      ) : (
        <p className="t-note">{t('work.pick_source')}</p>
      )}
      {list.length > 0 && (
        <ul aria-label={t('work.sources')} className="divide-y divide-rule border-y border-rule">
          {list.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                aria-current={s.id === chosen?.id || undefined}
                onClick={() => onPick(s)}
                className={cn(
                  'flex min-h-11 w-full flex-col items-start py-2 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion',
                  s.id === chosen?.id && 'bg-sheet',
                )}
              >
                <span className="t-caps text-soft">{t(`work.kind.${s.kind}`)}</span>
                <span className="t-ui font-semibold text-ink">{sourceName(s)}</span>
                <span className="t-note line-clamp-2">“{s.quote}”</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
