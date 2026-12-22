import { FileText, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { RowMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, useContextMenu } from '@/components/contextMenu'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useJobs } from '@/features/job-search/api'
import { jobLabel } from '@/features/job-search/label'
import { LANG_NAMES, useI18n } from '@/i18n'
import { relTime, when } from '@/lib/time'
import { PANEL } from '@/lib/ui'
import { useDeleteLetter, useLetters, type Letter } from './api'
import { editorBlocks } from './blocks'
import { DeleteLetterButton } from './DeleteLetterButton'
import { NewLetter } from './NewLetter'

/** One letter as a card: subject, the job, language, tone, last edit. */
function LetterCard(p: {
  letter: Letter
  job?: string
  on: boolean
  onPick: () => void
  row: ReturnType<ContextMenuApi<Letter>['rowProps']>
}) {
  const { t, locale } = useI18n()
  const l = p.letter
  const tone = t(`letters.tone.${l.tone}`)
  return (
    <li {...p.row}>
      <button
        type="button"
        aria-pressed={p.on}
        onClick={p.onPick}
        className={cn(
          'flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left shadow-panel hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          p.on && 'ring-2 ring-primary/40',
        )}
      >
        <span className="flex items-start justify-between gap-2">
          <span className="flex flex-wrap gap-1.5">
            <StatusBadge tone="outline">{LANG_NAMES[l.language]}</StatusBadge>
            <StatusBadge tone="outline">
              {tone.charAt(0).toLocaleUpperCase(locale) + tone.slice(1)}
            </StatusBadge>
            {l.pdf_document_id && <StatusBadge tone="success">PDF</StatusBadge>}
          </span>
          <time
            dateTime={l.updated_at}
            title={when(l.updated_at, locale)}
            className="shrink-0 text-xs text-muted-foreground"
          >
            {relTime(l.updated_at, locale)}
          </time>
        </span>
        <span className="font-semibold leading-snug">
          {l.content.subject || t('letters.untitled')}
        </span>
        {p.job && <span className="line-clamp-2 text-sm text-muted-foreground">{p.job}</span>}
      </button>
    </li>
  )
}

/** The picked letter, read-only, with the way into the editor. */
function Preview({ letter }: { letter: Letter }) {
  const { t } = useI18n()
  const text = editorBlocks(letter.content, t)
    .filter((b) => b.block !== 'subject' && b.text.trim())
    .map((b) => b.text)
  return (
    <article aria-labelledby="letter-pv-h" className={cn(PANEL, 'space-y-4')}>
      <h2 id="letter-pv-h" className="text-lg font-semibold tracking-tight">
        {letter.content.subject || t('letters.untitled')}
      </h2>
      <div className="max-h-[55vh] space-y-3 overflow-y-auto text-sm leading-relaxed whitespace-pre-line">
        {text.length ? (
          text.map((p, i) => <p key={i}>{p}</p>)
        ) : (
          <p className="text-muted-foreground">{t('letters.preview.empty')}</p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link to={`/letters/${letter.id}`} className={buttonVariants({ size: 'sm' })}>
          {t('letters.open')}
        </Link>
        <DeleteLetterButton id={letter.id} />
      </div>
    </article>
  )
}

export function LettersPage() {
  const { t } = useI18n()
  const navigate = useNavigate()
  const menu = useContextMenu<Letter>()
  const del = useDeleteLetter()
  const letters = useLetters()
  const jobs = useJobs()
  const [params] = useSearchParams()
  const [adding, setAdding] = useState(() => params.has('job'))
  const [sel, setSel] = useState<string>()
  const list = letters.data ?? []
  const showForm = adding || letters.data?.length === 0
  const picked = list.find((l) => l.id === sel) ?? list[0]
  const jobOf = (id: string | null) => {
    const j = id ? jobs.data?.find((x) => x.id === id) : undefined
    return j && jobLabel(j)
  }
  return (
    <Page
      title={t('letters.title')}
      description={t('letters.description')}
      actions={
        <Button aria-expanded={showForm} onClick={() => setAdding(!showForm)}>
          <Plus /> {t('letters.new.title')}
        </Button>
      }
    >
      {showForm && <NewLetter />}
      {letters.isPending && <ListSkeleton rows={2} />}
      {letters.isError && <ErrorMessage error={letters.error} />}
      {letters.data?.length === 0 && (
        <EmptyState
          icon={FileText}
          title={t('letters.empty.title')}
          description={t('letters.empty.description')}
        />
      )}
      {picked && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(18rem,24rem)_1fr]">
          <section aria-labelledby="letters-h" className="min-w-0 space-y-3">
            <h2 id="letters-h" className="text-base font-semibold">
              {t('letters.your_letters')}{' '}
              <span className="font-normal text-muted-foreground">· {list.length}</span>
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
              {list.map((l) => (
                <LetterCard
                  key={l.id}
                  letter={l}
                  job={jobOf(l.job_id)}
                  on={l === picked}
                  row={menu.rowProps(l)}
                  onPick={() => {
                    setSel(l.id)
                    document
                      .getElementById('letter-pv-h')
                      ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
                  }}
                />
              ))}
            </ul>
            <RowMenu
              menu={menu}
              onOpen={(l) => navigate(`/letters/${l.id}`)}
              onDelete={(l) => del.mutate(l.id)}
            />
            <ErrorMessage error={del.error} />
          </section>
          <div className="min-w-0 lg:sticky lg:top-6">
            <Preview letter={picked} />
          </div>
        </div>
      )}
    </Page>
  )
}
