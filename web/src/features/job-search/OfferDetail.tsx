import { Check, ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useI18n, useT } from '@/i18n'
import { relTime } from '@/lib/time'
import { PANEL, SUMMARY } from '@/lib/ui'
import { cn } from 'cn'
import { AdText } from './AdText'
import { JobDetailsFix } from './JobDetailsFix'
import { isStale, postingAgeDays } from './age'
import type { useAddJob } from './api'
import { OfferActions } from './OfferActions'
import { RiskBadge } from './OfferList'
import { metaLine, type Offer } from './offers'

/** A titled section that folds away; the first one (why it fits) starts open. */
function Fold({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) {
  return (
    <details open={open} className="group border-t py-2">
      <summary className={cn(SUMMARY, 'text-sm font-semibold')}>
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        {title}
      </summary>
      <div className="mt-2 space-y-2 pl-6">{children}</div>
    </details>
  )
}

function FitParts({ offer }: { offer: Offer }) {
  const t = useT()
  const d = offer.fit?.data
  if (!d) return null
  return (
    <div>
      <Fold title={t('jobs.why_fit')} open>
        <ul className="space-y-1.5 text-sm">
          {d.strengths.map((s) => (
            <li key={s} className="flex gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
              {s}
            </li>
          ))}
        </ul>
      </Fold>
      <Fold title={t('jobs.watch_out')}>
        {d.gaps.length ? (
          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {d.gaps.map((g) => (
              <li key={g}>{g}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('jobs.nothing_worrying')}</p>
        )}
      </Fold>
      {d.constructive_feedback && (
        <Fold title={t('jobs.close_gap')}>
          <p className="text-sm text-muted-foreground">{d.constructive_feedback}</p>
        </Fold>
      )}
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
    <article aria-labelledby="offer-h" className={cn(PANEL, 'space-y-3')}>
      {/* Title, score and actions stay at the top of the detail: no scrolling to act. */}
      <header className="-mx-5 -mt-5 space-y-3 rounded-t-2xl border-b bg-card px-5 py-3 md:sticky md:top-0 md:z-10">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <h2 id="offer-h" className="text-lg font-semibold tracking-tight">
              {offer.title}
            </h2>
            <p className="text-sm text-muted-foreground">
              {metaLine(offer, posted ? [posted] : [])}
            </p>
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
              <FitRing value={offer.fit.score} size={52} />
            </Link>
          ) : (
            offer.job && (
              <Link to={`/jobs/${offer.job.id}/fit`} className={buttonVariants({ size: 'sm' })}>
                {t('jobs.check_my_fit')}
              </Link>
            )
          )}
        </div>
        {offer.job ? (
          <OfferActions job={offer.job} onDeleted={onDeleted} />
        ) : (
          <SaveHit offer={offer} add={add} onSaved={onSaved} />
        )}
      </header>
      {offer.job && <JobDetailsFix job={offer.job} />}
      <FitParts offer={offer} />
      {offer.adText && (
        <Fold title={t('jobs.ad_text')} open={!offer.fit}>
          {/* the key puts the next offer back at its top */}
          <AdText key={offer.key} text={offer.adText} />
        </Fold>
      )}
    </article>
  )
}
