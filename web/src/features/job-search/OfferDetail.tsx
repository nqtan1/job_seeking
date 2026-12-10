import { Check, FileText, Kanban, MessageSquare, Mic, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useNavigate } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { ApplyLink } from '@/features/pipeline/ApplyLink'
import { useApply, usePipeline } from '@/features/pipeline/api'
import { STATUS_KEY } from '@/features/tracker/constants'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { toast } from '@/lib/toast'
import { DeleteJobButton } from './DeleteJobButton'
import { JobDetailsFix } from './JobDetailsFix'
import { isStale, postingAgeDays } from './age'
import type { Job, useAddJob } from './api'
import { RiskBadge } from './OfferList'
import { metaLine, type Offer } from './offers'

const TILE =
  'flex w-full items-center gap-3 rounded-xl border p-3 text-left hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60'

/** One next-step tile: a link, or a button when it does something first. */
function Tile(p: {
  icon: LucideIcon
  title: string
  sub: string
  to?: string
  onClick?: () => void
  busy?: boolean
}) {
  const body: ReactNode = (
    <>
      <p.icon className="size-5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{p.title}</span>
        <span className="block text-xs text-muted-foreground">{p.sub}</span>
      </span>
    </>
  )
  return p.to ? (
    <Link to={p.to} className={TILE}>
      {body}
    </Link>
  ) : (
    <button type="button" className={TILE} disabled={p.busy} onClick={p.onClick}>
      {body}
    </button>
  )
}

/** The four next steps, all reusing existing pages: letter, tracker, interview prep, Assistant. */
function NextSteps({ job }: { job: Job }) {
  const t = useT()
  const navigate = useNavigate()
  const pipeline = usePipeline()
  const apply = useApply()
  const letter = pipeline.letters(job.id)[0]
  const app = pipeline.application(job.id)
  const track = (then?: (id: string) => void) =>
    apply.mutate(
      {
        jobId: job.id,
        status: 'to_apply',
        pdfDocumentId: letter?.pdf_document_id,
        source: job.source === 'france_travail' ? 'france_travail' : 'other',
      },
      {
        onSuccess: (a) => (then ? then(a.id) : toast(t('pipeline.added_toast'))),
      },
    )
  return (
    <section aria-label={t('jobs.next_steps')} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <Tile
          icon={FileText}
          title={letter ? t('jobs.act_open_letter') : t('jobs.act_letter')}
          sub={letter ? t('jobs.act_open_letter_sub') : t('jobs.act_letter_sub')}
          to={letter ? `/letters/${letter.id}` : `/letters?job=${job.id}`}
        />
        {app ? (
          <Tile
            icon={Kanban}
            title={t('pipeline.view')}
            sub={t(STATUS_KEY[app.status as keyof typeof STATUS_KEY] ?? 'pipeline.view')}
            to="/tracker"
          />
        ) : (
          <Tile
            icon={Kanban}
            title={t('jobs.act_track')}
            sub={t('jobs.act_track_sub')}
            busy={apply.isPending}
            onClick={() => track()}
          />
        )}
        <Tile
          icon={Mic}
          title={t('jobs.act_prep')}
          sub={t('jobs.act_prep_sub')}
          to={app ? `/tracker/${app.id}/prep` : undefined}
          busy={apply.isPending}
          onClick={() => track((id) => navigate(`/tracker/${id}/prep`))}
        />
        <Tile
          icon={MessageSquare}
          title={t('jobs.act_ask')}
          sub={t('jobs.act_ask_sub')}
          to={`/chat?job=${job.id}`}
        />
      </div>
      <ErrorMessage error={apply.error} />
    </section>
  )
}

function FitParts({ offer }: { offer: Offer }) {
  const t = useT()
  const d = offer.fit?.data
  if (!d) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('jobs.why_fit')}</h3>
        <ul className="space-y-1.5 text-sm">
          {d.strengths.map((s) => (
            <li key={s} className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              {s}
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t('jobs.watch_out')}</h3>
        {d.gaps.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {d.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('jobs.nothing_worrying')}</p>
        )}
        {d.constructive_feedback && (
          <>
            <h3 className="pt-1 text-sm font-semibold">{t('jobs.close_gap')}</h3>
            <p className="text-sm text-muted-foreground">{d.constructive_feedback}</p>
          </>
        )}
      </div>
    </div>
  )
}

/** A search hit not saved yet: save it to unlock the fit check and the next steps. */
function SaveHit({
  offer,
  add,
  onSaved,
}: {
  offer: Offer
  add: ReturnType<typeof useAddJob>
  onSaved: (id: string) => void
}) {
  const t = useT()
  const url = offer.hit?.url
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">{t('jobs.save_offer_hint')}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          loading={add.isPending}
          onClick={() =>
            add.mutate({ externalId: offer.hit!.id }, { onSuccess: (r) => onSaved(r.job.id) })
          }
        >
          {add.isPending ? t('jobs.analysing') : t('jobs.save_offer')}
        </Button>
        {url && /^https?:\/\//i.test(url) && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: 'outline' })}
          >
            {t('jobs.see_offer')}
          </a>
        )}
      </div>
    </div>
  )
}

/** The selected offer: what it is, how you fit, what to watch, and what to do next. */
export function OfferDetail({
  offer,
  add,
  onSaved,
  onDeleted,
}: {
  offer: Offer
  add: ReturnType<typeof useAddJob>
  onSaved: (id: string) => void
  onDeleted: () => void
}) {
  const { t, locale } = useI18n()
  const age = postingAgeDays(offer.posted)
  const posted = offer.posted ? t('jobs.posted', { when: relTime(offer.posted, locale) }) : ''
  return (
    <article aria-labelledby="offer-h" className="space-y-5 rounded-xl border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id="offer-h" className="text-xl font-semibold tracking-tight">
            {offer.title}
          </h2>
          <p className="text-sm text-muted-foreground">{metaLine(offer, posted ? [posted] : [])}</p>
          <div className="flex flex-wrap gap-1.5">
            <RiskBadge offer={offer} />
            {isStale(age) && (
              <StatusBadge tone="warning">{t('jobs.stale', { days: age ?? 0 })}</StatusBadge>
            )}
          </div>
        </div>
        {offer.fit ? (
          <Link
            to={`/jobs/${offer.job!.id}/fit`}
            aria-label={t('jobs.fit_report')}
            className="rounded-full"
          >
            <FitRing value={offer.fit.score} size={64} />
          </Link>
        ) : (
          offer.job && (
            <Link to={`/jobs/${offer.job.id}/fit`} className={buttonVariants({ size: 'sm' })}>
              {t('jobs.check_my_fit')}
            </Link>
          )
        )}
      </div>
      {offer.summary && (
        <p className="text-sm leading-relaxed whitespace-pre-line">{offer.summary}</p>
      )}
      <FitParts offer={offer} />
      {offer.job ? (
        <>
          <NextSteps job={offer.job} />
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <ApplyLink jobId={offer.job.id} />
            <DeleteJobButton id={offer.job.id} title={offer.title} onDeleted={onDeleted} />
          </div>
          <JobDetailsFix job={offer.job} />
        </>
      ) : (
        <SaveHit offer={offer} add={add} onSaved={onSaved} />
      )}
    </article>
  )
}
