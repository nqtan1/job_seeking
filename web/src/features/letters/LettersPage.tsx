import { FileText, Plus } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { cn } from 'cn'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useJobs } from '@/features/job-search/api'
import { jobLabel } from '@/features/job-search/label'
import { LANG_NAMES, useI18n } from '@/i18n'
import { when } from '@/lib/time'
import { useLetters, type Letter } from './api'
import { editorBlocks } from './blocks'
import { DeleteLetterButton } from './DeleteLetterButton'
import { NewLetter } from './NewLetter'

/** One letter as a card: subject, the job, language, tone, last edit. */
function LetterCard(p: { letter: Letter; job?: string; on: boolean; onPick: () => void }) {
  const { t, locale } = useI18n()
  const l = p.letter
  return (
    <li>
      <button
        type="button"
        aria-pressed={p.on}
        onClick={p.onPick}
        className={cn(
          'flex h-full w-full flex-col gap-2 rounded-xl border bg-card p-4 text-left hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none',
          p.on && 'border-primary ring-1 ring-primary',
        )}
      >
        <span className="flex items-center justify-between gap-2">
          <span className="flex flex-wrap gap-1.5">
            <StatusBadge tone="info">{LANG_NAMES[l.language]}</StatusBadge>
            <StatusBadge>{t(`letters.tone.${l.tone}`)}</StatusBadge>
            {l.pdf_document_id && <StatusBadge tone="success">PDF</StatusBadge>}
          </span>
          <span className="text-xs text-muted-foreground">{when(l.updated_at, locale)}</span>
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
    <article
      aria-labelledby="letter-pv-h"
      className="space-y-4 rounded-2xl border bg-card p-5 shadow-xs"
    >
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
      <div className="flex flex-wrap items-center gap-2 border-t pt-3">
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
      wide
      actions={
        <Button size="sm" aria-expanded={showForm} onClick={() => setAdding(!showForm)}>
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
        <div className="flex flex-wrap items-start gap-5">
          <section aria-labelledby="letters-h" className="min-w-0 flex-[3_1_26rem] space-y-3">
            <h2 id="letters-h" className="text-base font-semibold">
              {t('letters.your_letters')}{' '}
              <span className="font-normal text-muted-foreground">· {list.length}</span>
            </h2>
            <ul className="grid gap-3 sm:grid-cols-2">
              {list.map((l) => (
                <LetterCard
                  key={l.id}
                  letter={l}
                  job={jobOf(l.job_id)}
                  on={l === picked}
                  onPick={() => {
                    setSel(l.id)
                    document
                      .getElementById('letter-pv-h')
                      ?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
                  }}
                />
              ))}
            </ul>
          </section>
          <div className="min-w-0 flex-[2_1_20rem] lg:sticky lg:top-20">
            <Preview letter={picked} />
          </div>
        </div>
      )}
    </Page>
  )
}
