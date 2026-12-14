import {
  ArrowRight,
  Bookmark,
  FileCheck,
  FileText,
  Gauge,
  Zap,
  type LucideIcon,
} from 'lucide-react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { buttonVariants } from '@/components/ui/button'
import { useLetter, usePdfPreview } from '@/features/letters/api'
import { useI18n, useT } from '@/i18n'
import { relTime, when } from '@/lib/time'
import { PANEL } from '@/lib/ui'
import { cn } from 'cn'
import { Rating } from './Rating'
import { subtitleOf } from './readable'
import { type Kind, type ResultItem, useNote } from './api'

const KIND: Record<
  Kind,
  { icon: LucideIcon; tone: 'info' | 'success' | 'warning' | 'neutral' | 'danger' }
> = {
  letters: { icon: FileText, tone: 'info' },
  flow_runs: { icon: Zap, tone: 'success' },
  fit: { icon: Gauge, tone: 'warning' },
  notes: { icon: Bookmark, tone: 'neutral' },
  cv_reviews: { icon: FileCheck, tone: 'danger' },
}

/** The type pill of a result (icon + "Letter", "Note"...). */
export function KindPill({ kind }: { kind: Kind }) {
  const t = useT()
  const k = KIND[kind]
  return (
    <StatusBadge tone={k.tone}>
      <k.icon className="mr-1 size-3" aria-hidden />
      {t(`results.kind.${kind}`)}
    </StatusBadge>
  )
}

/** The folder icon of a kind (the tree and the select share the words, not the icon). */
export function KindIcon({ kind }: { kind: Kind }) {
  const Icon = KIND[kind].icon
  return <Icon className="size-4 shrink-0" aria-hidden />
}

const BOX = 'rounded-xl bg-muted/50 p-4 text-sm leading-relaxed'

/** A kept note in full (notes have no page of their own). */
function NoteBody({ id }: { id: string }) {
  const note = useNote(id)
  if (note.error) return <ErrorMessage error={note.error} />
  if (!note.data) return <ListSkeleton rows={1} />
  return <p className={`${BOX} whitespace-pre-wrap`}>{note.data.body}</p>
}

/** The start of a letter, with its PDF (when rendered), the offer and the editor. */
function LetterBody({ id }: { id: string }) {
  const t = useT()
  const letter = useLetter(id)
  const pdf = usePdfPreview(id, letter.data?.pdf_document_id ?? null)
  if (letter.error) return <ErrorMessage error={letter.error} />
  if (!letter.data) return <ListSkeleton rows={2} />
  const c = letter.data.content
  const rest = Math.max(0, c.body.length - 1)
  return (
    <>
      <div className={BOX}>
        <p>{c.salutation}</p>
        <p className="mt-3">{c.opening}</p>
        {c.body[0] && <p className="mt-3 line-clamp-4">{c.body[0]}</p>}
        {rest > 0 && (
          <p className="mt-3 text-muted-foreground">
            {t('results.more_paragraphs', { count: rest })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {pdf.url && (
          <a href={pdf.url} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
            <FileText data-icon="inline-start" aria-hidden />
            {t('results.pdf')}
          </a>
        )}
        {letter.data.job_id && (
          <Link
            to={`/jobs/${letter.data.job_id}/fit`}
            className={buttonVariants({ variant: 'outline' })}
          >
            {t('results.open_offer')}
          </Link>
        )}
        <Link to={`/letters/${id}`} className={buttonVariants({ variant: 'outline' })}>
          {t('results.edit')}
        </Link>
      </div>
      <p className="text-xs text-muted-foreground">{t('results.ai_note')}</p>
    </>
  )
}

/** "2 hours ago", the full date on hover. */
export function Ago({ iso, locale }: { iso: string; locale: string }) {
  return (
    <time
      dateTime={iso}
      title={when(iso, locale)}
      className="shrink-0 text-xs whitespace-nowrap text-muted-foreground"
    >
      {relTime(iso, locale)}
    </time>
  )
}

/** The selected result: its type, date, title, then a preview that fits its kind. */
export function ResultPreview({ item }: { item: ResultItem }) {
  const { t, locale } = useI18n()
  const sub = subtitleOf(item, t)
  return (
    <aside aria-labelledby="pv-h" className={cn(PANEL, 'space-y-4')}>
      <div className="flex items-center justify-between gap-2">
        <KindPill kind={item.kind} />
        <Ago iso={item.created_at} locale={locale} />
      </div>
      <h2 id="pv-h" className="text-lg font-semibold">
        {item.title || '—'}
      </h2>
      {item.kind === 'letters' ? (
        <LetterBody id={item.id} />
      ) : item.kind === 'notes' ? (
        <NoteBody id={item.id} />
      ) : (
        <>
          {sub && <p className={cn(BOX, 'whitespace-pre-wrap')}>{sub}</p>}
          {item.link && (
            <Link to={item.link} className={buttonVariants({ variant: 'outline' })}>
              {t('results.open')}
              <ArrowRight data-icon="inline-end" aria-hidden />
            </Link>
          )}
          {item.kind === 'flow_runs' && (
            <Rating key={item.id} runId={item.id} rating={item.rating} note={item.feedback} />
          )}
        </>
      )}
    </aside>
  )
}
