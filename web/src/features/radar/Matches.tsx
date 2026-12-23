import { Check, ChevronRight } from 'lucide-react'
import { useEffect } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { useI18n, useT } from '@/i18n'
import { ApplyActions } from '@/features/pipeline/ApplyActions'
import { STATUS_KEY } from '@/features/tracker/constants'
import { useMarkSeen, useSearches, type Result } from './api'
import { cn } from 'cn'
import { foundOn } from './format'
import type { useOfferActions } from './offers'
import { SUMMARY } from '@/lib/ui'

type ListProps = { selected: string | undefined; onSelect: (id: string) => void }

function Rows({ results, selected, onSelect }: ListProps & { results: Result[] }) {
  const { t, locale } = useI18n()
  return (
    <ul className="border-t">
      {results.map((r) => {
        const on = r.id === selected
        const status = r.application_status
        return (
          <li
            key={r.id}
            className={cn(
              'flex items-center gap-2 border-b border-l-2 px-2 py-1.5',
              on ? 'border-l-primary bg-accent/60' : 'border-l-transparent hover:bg-muted/40',
            )}
          >
            <FitRing value={r.score ?? 0} size={34} />
            <button
              type="button"
              aria-pressed={on}
              onClick={() => onSelect(r.id)}
              className="min-w-0 flex-1 rounded-md text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="block truncate text-sm font-medium">
                {r.title ?? t('radar.m.job')}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {[r.company, foundOn(r.found_at, t, locale)].filter(Boolean).join(' · ')}
              </span>
            </button>
            {status && (
              <StatusBadge tone="success">
                {t(STATUS_KEY[status as keyof typeof STATUS_KEY])}
              </StatusBadge>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Every offer the radar found, in one list: new, then the ones being followed, then (folded) the
 *  ones it did not shortlist. */
export function OfferList({
  fresh,
  kept,
  skipped,
  ...item
}: ListProps & { fresh: Result[]; kept: Result[]; skipped: Result[] }) {
  const t = useT()
  const { mutate: markSeen } = useMarkSeen()
  const shown = fresh.length
  useEffect(() => {
    if (shown > 0) markSeen()
  }, [shown, markSeen])
  return (
    <div className="space-y-5">
      <section aria-labelledby="matches-h" className="space-y-2">
        <h2 id="matches-h" className="text-sm font-semibold">
          {t('radar.page.new_matches')}
        </h2>
        {shown > 0 ? (
          <Rows results={fresh} {...item} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('radar.m.empty_desc')}</p>
        )}
      </section>
      {kept.length > 0 && (
        <section aria-labelledby="following-h" className="space-y-2">
          <h2 id="following-h" className="text-sm font-semibold">
            {t('radar.m.following')}
          </h2>
          <Rows results={kept} {...item} />
        </section>
      )}
      {skipped.length > 0 && (
        <details className="group space-y-2">
          <summary className={cn(SUMMARY, 'text-sm text-muted-foreground')}>
            <ChevronRight
              className="size-4 transition-transform group-open:rotate-90"
              aria-hidden
            />
            {t('radar.m.rejected', { count: skipped.length })}
          </summary>
          <Rows results={skipped} {...item} />
        </details>
      )}
    </div>
  )
}

/** Why it matched and what to watch, in the user's words. */
function Why({ r }: { r: Result }) {
  const t = useT()
  const { strengths, gaps, missing } = r.highlights
  const watch = [...new Set([...missing, ...gaps])]
  return (
    <div className="grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
      {strengths.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-semibold">{t('radar.m.why_fits')}</h3>
          <ul className="space-y-1.5">
            {strengths.map((s) => (
              <li key={s} className="flex gap-2">
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                {s}
              </li>
            ))}
          </ul>
        </div>
      )}
      {watch.length > 0 && (
        <div className="space-y-1.5">
          <h3 className="font-semibold">{t('radar.m.to_watch')}</h3>
          <ul className="list-disc space-y-1.5 pl-5 text-muted-foreground">
            {watch.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** The selected offer: the fit, the reasons, and what can be done with it now. */
export function OfferDetail({
  r,
  actions,
}: {
  r: Result
  actions: ReturnType<typeof useOfferActions>
}) {
  const { t, locale } = useI18n()
  const searches = useSearches().data ?? []
  const min = searches.find((s) => s.id === r.search_id)?.min_score
  const from = searches.length > 1 && r.search_name && t('radar.m.from', { name: r.search_name })
  return (
    <article aria-labelledby="radar-offer-h" className="space-y-5">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <h2 id="radar-offer-h" className="text-lg font-semibold tracking-tight">
            {r.title ?? t('radar.m.job')}
          </h2>
          <p className="text-sm text-muted-foreground">
            {[r.company, foundOn(r.found_at, t, locale), from].filter(Boolean).join(' · ')}
          </p>
        </div>
        <FitRing value={r.score ?? 0} size={52} />
      </header>
      <div className="flex flex-wrap items-center gap-2">
        {r.status === 'new' && (
          <Button size="sm" disabled={actions.pending} onClick={() => actions.keep(r)}>
            {t('radar.m.keep')}
          </Button>
        )}
        {r.status === 'approved' && r.job_id && (
          <ApplyActions jobId={r.job_id} jobSource="france_travail" />
        )}
        {r.status === 'skipped' && (
          <Button
            size="sm"
            aria-label={t('radar.m.review_aria', { title: r.title ?? t('radar.m.job_lc') })}
            disabled={actions.pending}
            onClick={() => actions.review(r)}
          >
            {t('radar.m.review')}
          </Button>
        )}
        {r.job_id && (
          <Link
            to={`/jobs/${r.job_id}/fit`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('radar.m.analysis')}
          </Link>
        )}
        {r.status === 'new' && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={t('radar.m.dismiss_aria', { title: r.title ?? t('radar.m.job_lc') })}
            disabled={actions.pending}
            onClick={() => actions.dismiss(r)}
          >
            {t('radar.m.dismiss')}
          </Button>
        )}
      </div>
      <ErrorMessage error={actions.errorFor(r.id)} />
      {r.status === 'skipped' && min !== undefined && (
        <p className="text-sm text-muted-foreground">{t('radar.m.rejected_hint_min', { min })}</p>
      )}
      <Why r={r} />
    </article>
  )
}
