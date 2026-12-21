import { lazy, Suspense } from 'react'
import { Link } from 'react-router'
import { Skeleton } from '@/components/Skeleton'
import { useT } from '@/i18n'
import type { Citation } from './api'

// pdf.js loads only when a paper is opened here.
const Reader = lazy(() => import('@/components/reader/Reader').then((m) => ({ default: m.Reader })))

/** A citation of a library paper: its quote, then the paper opened at the cited page. */
export function PaperCitation({ c }: { c: Citation }) {
  const t = useT()
  return (
    <figure className="space-y-2 border-l-2 border-vermilion pl-3">
      <figcaption className="t-ui font-semibold text-ink">
        {c.title}
        {c.page ? ` · ${t('coach.pane.paper_page', { n: c.page })}` : ''}
      </figcaption>
      {c.quote && (
        <blockquote className="font-display t-body break-words italic text-ink">
          “{c.quote}”
        </blockquote>
      )}
      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <Reader
          key={`${c.document_id}-${c.page}`}
          docId={c.document_id ?? ''}
          cite={c.page ? { page: c.page, boxes: [] } : undefined}
          height={420}
        />
      </Suspense>
      <Link
        to={c.uri}
        className="t-ui font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        {t('coach.pane.open_library')}
      </Link>
    </figure>
  )
}
