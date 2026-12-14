import { Check } from 'lucide-react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { ApplyLink } from '@/features/pipeline/ApplyLink'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { PANEL } from '@/lib/ui'
import { cn } from 'cn'
import { NextSteps } from '@/features/pipeline/NextSteps'
import { DeleteJobButton } from './DeleteJobButton'
import { JobDetailsFix } from './JobDetailsFix'
import { isStale, postingAgeDays } from './age'
import type { useAddJob } from './api'
import { RiskBadge } from './OfferList'
import { metaLine, type Offer } from './offers'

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
      {/* only this offer's save: a failed paste/upload shows in Add an offer */}
      {add.variables &&
        'externalId' in add.variables &&
        add.variables.externalId === offer.hit?.id && <ErrorMessage error={add.error} />}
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
    <article aria-labelledby="offer-h" className={cn(PANEL, 'space-y-5')}>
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
          {/* One footer row: the quiet actions first, Delete last on the right. */}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <ApplyLink jobId={offer.job.id} />
            <JobDetailsFix job={offer.job} />
            <div className="ml-auto">
              <DeleteJobButton id={offer.job.id} title={offer.title} onDeleted={onDeleted} />
            </div>
          </div>
        </>
      ) : (
        <SaveHit offer={offer} add={add} onSaved={onSaved} />
      )}
    </article>
  )
}
