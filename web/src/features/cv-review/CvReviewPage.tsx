import { useState } from 'react'
import { Link, useParams, useNavigate } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { History as HistoryIcon, ScanSearch } from 'lucide-react'
import { ConfirmButton } from '@/components/ConfirmButton'
import { RowMenu } from '@/components/ContextMenu'
import { useContextMenu } from '@/components/contextMenu'
import { EmptyState } from '@/components/EmptyState'
import { FileDrop } from '@/components/FileDrop'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { StepProgress } from '@/components/StepProgress'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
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
  trackLabel,
  useCvDocuments,
  useDeleteReview,
  useReview,
  useReviewRun,
  useReviews,
  type Level,
} from './api'
import { ReviewView } from './ReviewView'

type Pick = [string, string, string, (v: string) => void, string[][]]

/** The three drop-downs: which CV, which field, which level. */
function Picks({ picks }: { picks: Pick[] }) {
  return (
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
  )
}

/** The field typed by hand (when "Other" is chosen) and the name the person gives the review. */
function ReviewFields(p: {
  track: string
  other: string
  setOther: (v: string) => void
  name: string
  setName: (v: string) => void
}) {
  const { t } = useI18n()
  return (
    <>
      {p.track === 'other' && (
        <div className="space-y-1">
          <Label htmlFor="cvr-other">{t('cvr.track')}</Label>
          <Input
            id="cvr-other"
            value={p.other}
            maxLength={60}
            placeholder={t('cvr.track_ph')}
            onChange={(e) => p.setOther(e.target.value)}
          />
        </div>
      )}
      <div className="space-y-1">
        <Label htmlFor="cvr-name">{t('cvr.name')}</Label>
        <Input
          id="cvr-name"
          value={p.name}
          maxLength={80}
          placeholder={t('cvr.name_ph')}
          onChange={(e) => p.setName(e.target.value)}
        />
      </div>
    </>
  )
}

/** The name is taken: keep both by adding today's date, or choose another. */
function NameTaken({
  name,
  today,
  onDated,
}: {
  name: string
  today: string
  onDated: (named: string) => void
}) {
  const { t } = useI18n()
  return (
    <div role="alert" className="t-ui space-y-2 text-ink">
      <p>{t('cvr.name_taken', { name: name.trim() })}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => onDated(`${name.trim()} (${today})`)}>
          {t('cvr.name_add_date', { date: today })}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => document.getElementById('cvr-name')?.focus()}
        >
          {t('cvr.name_change')}
        </Button>
      </div>
    </div>
  )
}

function Start() {
  const { t, locale } = useI18n()
  const qc = useQueryClient()
  const docs = useCvDocuments()
  const [doc, setDoc] = useState('')
  const [track, setTrack] = useState('backend')
  const [other, setOther] = useState('') // the field in the person's own words
  const [name, setName] = useState('')
  const [level, setLevel] = useState<Level>('mid')
  const upload = useMutation({
    mutationFn: (f: File) => uploadDocument('cv', f),
    onSuccess: async (id) => {
      await qc.invalidateQueries({ queryKey: ['documents', 'cv'] })
      setDoc(id)
    },
  })
  const { run, running, error } = useReviewRun()
  const taken = (error as { code?: string } | null)?.code === 'cv_review_name_taken'
  const [today] = useState(() => new Date().toISOString().slice(0, 10))
  /** Start the review; with the date added the name is taken as the new one. */
  const go = (named: string, dated = false) => {
    if (dated) setName(named)
    run({
      document_id: documentId,
      track: track === 'other' ? other.trim() : track,
      level,
      name: named.trim() || null,
    })
  }
  const list = [...(docs.data ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))
  const documentId = doc || list[0]?.document_id || ''
  const picks: Pick[] = [
    [
      'cvr-doc',
      t('cvr.cv'),
      documentId,
      setDoc,
      list.map((d) => [
        d.document_id,
        // files uploaded before names were kept show their type instead
        `${d.name ?? (d.mime.includes('pdf') ? 'PDF' : d.mime.includes('word') ? 'DOCX' : t('cvr.cv'))} · ${relTime(d.created_at, locale)}`,
      ]),
    ],
    [
      'cvr-track',
      t('cvr.track'),
      track,
      setTrack,
      [...TRACKS.map((v) => [v, t(`cvr.track.${v}` as Key)]), ['other', t('cvr.track.other')]],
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
      <Picks picks={picks} />
      <ReviewFields track={track} other={other} setOther={setOther} name={name} setName={setName} />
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
        disabled={!documentId || (track === 'other' && !other.trim())}
        loading={running}
        onClick={() => go(name)}
      >
        {t('cvr.start')}
      </Button>
      {taken && <NameTaken name={name} today={today} onDated={(n) => go(n, true)} />}
      {running && (
        <StepProgress steps={[t('cvr.step_read'), t('cvr.step_check'), t('cvr.step_write')]} />
      )}
      <ErrorMessage error={docs.error ?? upload.error ?? (taken ? null : error)} />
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
  const navigate = useNavigate()
  const menu = useContextMenu<{ id: string }>()
  return (
    <Panel title={t('cvr.history')}>
      <ErrorMessage error={list.error ?? del.error} />
      <RowMenu
        menu={menu}
        onOpen={(r) => navigate(`/cv-review/${r.id}`)}
        onDelete={(r) => del.mutate(r.id)}
      />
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
            <li
              key={r.id}
              {...menu.rowProps(r)}
              className="flex flex-wrap items-center gap-3 py-2.5 text-sm"
            >
              <span
                className={cn(
                  'grid h-9 min-w-11 place-items-center rounded-full px-2 font-semibold tabular-nums',
                  tone(r.score),
                )}
              >
                {Math.round(r.score)}
              </span>
              <span className="min-w-0 flex-1 text-muted-foreground">
                {r.name && <strong className="font-semibold text-ink">{r.name} · </strong>}
                {trackLabel(r.track, t)} · {t(`cvr.level.${r.level}` as Key)} ·{' '}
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
    <Page title={t('cvr.title')} back={back}>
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
