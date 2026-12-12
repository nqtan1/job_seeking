import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { History as HistoryIcon, ScanSearch } from 'lucide-react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { EmptyState } from '@/components/EmptyState'
import { FileDrop } from '@/components/FileDrop'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StepProgress } from '@/components/StepProgress'
import { Button, buttonVariants } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Panel } from '@/components/Panel'
import { useI18n, type Key } from '@/i18n'
import { relTime } from '@/lib/time'
import { cn } from 'cn'
import { uploadDocument } from '@/lib/api/documents'
import {
  LEVELS,
  TRACKS,
  useCvDocuments,
  useDeleteReview,
  useReview,
  useReviewRun,
  useReviews,
  type Level,
  type Track,
} from './api'
import { ReviewView } from './ReviewView'

function Start() {
  const { t, locale } = useI18n()
  const qc = useQueryClient()
  const docs = useCvDocuments()
  const [doc, setDoc] = useState('')
  const [track, setTrack] = useState<Track>('backend')
  const [level, setLevel] = useState<Level>('mid')
  const upload = useMutation({
    mutationFn: (f: File) => uploadDocument('cv', f),
    onSuccess: async (id) => {
      await qc.invalidateQueries({ queryKey: ['documents', 'cv'] })
      setDoc(id)
    },
  })
  const { run, running, error } = useReviewRun()
  const list = [...(docs.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const documentId = doc || list[0]?.document_id || ''
  const picks: [string, string, string, (v: string) => void, string[][]][] = [
    [
      'cvr-doc',
      t('cvr.cv'),
      documentId,
      setDoc,
      list.map((d) => [
        d.document_id,
        // The API keeps no file name: the type and upload date name the file instead.
        `${d.mime.includes('pdf') ? 'PDF' : d.mime.includes('word') ? 'DOCX' : t('cvr.cv')} · ${new Date(d.created_at).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })}`,
      ]),
    ],
    [
      'cvr-track',
      t('cvr.track'),
      track,
      (v) => setTrack(v as Track),
      TRACKS.map((v) => [v, t(`cvr.track.${v}` as Key)]),
    ],
    [
      'cvr-level',
      t('cvr.level'),
      level,
      (v) => setLevel(v as Level),
      LEVELS.map((v) => [v, t(`cvr.level.${v}` as Key)]),
    ],
  ]

  return (
    <Panel
      tone="soft"
      icon={ScanSearch}
      title={t('cvr.promo.title')}
      description={t('cvr.promo.desc')}
      className="shadow-panel"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {picks.map(([id, label, value, onChange, options]) => (
          <div key={id} className="space-y-1">
            <Label htmlFor={id}>{label}</Label>
            <NativeSelect
              id={id}
              className="w-full"
              value={value}
              onChange={(e) => onChange(e.target.value)}
            >
              {options.map(([v, text]) => (
                <NativeSelectOption key={v} value={v}>
                  {text}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        ))}
      </div>
      {!docs.isPending && list.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('cvr.no_cv')}</p>
      )}
      <FileDrop
        id="cvr-upload"
        label={t('cvr.upload')}
        prompt={t('cvr.drop')}
        hint={t('cvr.formats')}
        accept=".pdf,.docx"
        disabled={upload.isPending}
        onFiles={([f]) => upload.mutate(f)}
      />
      <Button
        disabled={!documentId}
        loading={running}
        onClick={() => run({ document_id: documentId, track, level })}
      >
        {t('cvr.start')}
      </Button>
      {running && (
        <StepProgress steps={[t('cvr.step_read'), t('cvr.step_check'), t('cvr.step_write')]} />
      )}
      <ErrorMessage error={docs.error ?? upload.error ?? error} />
    </Panel>
  )
}

/** Score chip: colour plus the number (the colour is never the only cue). */
const tone = (v: number) =>
  v >= 70
    ? 'bg-success/15 text-success'
    : v >= 45
      ? 'bg-warning/15 text-warning'
      : 'bg-destructive/10 text-destructive'

function History() {
  const { t, locale } = useI18n()
  const list = useReviews()
  const del = useDeleteReview()
  return (
    <Panel title={t('cvr.history')}>
      <ErrorMessage error={list.error ?? del.error} />
      {list.isPending ? (
        <ListSkeleton rows={2} />
      ) : list.data?.length === 0 ? (
        <EmptyState
          compact
          icon={HistoryIcon}
          title={t('cvr.history_empty')}
          description={t('cvr.history_desc')}
        />
      ) : (
        <ul className="divide-y">
          {list.data?.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
              <span
                className={cn(
                  'grid h-9 min-w-11 place-items-center rounded-full px-2 font-semibold tabular-nums',
                  tone(r.score),
                )}
              >
                {Math.round(r.score)}
              </span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {t(`cvr.track.${r.track}` as Key)} · {t(`cvr.level.${r.level}` as Key)} ·{' '}
                <time dateTime={r.created_at} title={new Date(r.created_at).toLocaleString(locale)}>
                  {relTime(r.created_at, locale)}
                </time>
              </span>
              <Link
                to={`/cv-review/${r.id}`}
                className={buttonVariants({ variant: 'outline', size: 'sm' })}
              >
                {t('cvr.open')}
              </Link>
              <ConfirmButton
                label={t('cvr.delete')}
                confirmLabel={t('cvr.delete_confirm')}
                variant="outline"
                pending={del.isPending}
                onConfirm={(reset) => del.mutate(r.id, { onSettled: reset })}
              />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Detail({ id }: { id: string }) {
  const { t } = useI18n()
  const review = useReview(id)
  const back = { to: '/cv-review', label: t('cvr.back') }
  return (
    <Page title={t('cvr.title')} back={back} wide>
      {review.isPending && <ListSkeleton />}
      <ErrorMessage error={review.error} />
      {/* Keyed by id: edits and undo never leak from one review to the next. */}
      {review.data && <ReviewView key={id} review={review.data} />}
    </Page>
  )
}

export function CvReviewPage() {
  const { t } = useI18n()
  const { reviewId } = useParams()
  if (reviewId) return <Detail id={reviewId} />
  return (
    <Page title={t('cvr.title')} description={t('cvr.desc')}>
      <Start />
      <History />
    </Page>
  )
}
