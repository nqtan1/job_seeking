import { ArrowRight, ChevronRight } from 'lucide-react'
import { useI18n, useT, type Key } from '@/i18n'
import { cn } from 'cn'
import { SUMMARY } from '@/lib/ui'
import { useAiUse, useInsights, useRuns, useSearches } from './api'
import { stopText, when } from './format'

const STEPS: [keyof NonNullable<ReturnType<typeof useInsights>['data']>['funnel'], Key][] = [
  ['scored', 'radar.i.scored'],
  ['shortlisted', 'radar.i.shortlisted'],
  ['approved', 'radar.i.approved'],
  ['applied', 'radar.i.applied'],
  ['interviews', 'radar.i.interviews'],
]

/** The radar's story over 30 days, and what keeps holding the user back. */
function Insights() {
  const t = useT()
  const data = useInsights().data
  if (!data || data.funnel.scored === 0) return null
  return (
    <section aria-label={t('radar.i.title', { days: data.days })} className="space-y-3">
      <h3 className="font-semibold">{t('radar.i.title', { days: data.days })}</h3>
      <ol className="flex flex-wrap items-center gap-2 text-sm">
        {STEPS.map(([key, label], i) => (
          <li key={key} className="flex items-center gap-2">
            {i > 0 && <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />}
            <span className={data.funnel[key] === 0 ? 'text-muted-foreground' : undefined}>
              {t(label)} <strong className="tabular-nums">{data.funnel[key]}</strong>
            </span>
          </li>
        ))}
        {data.average_score != null && (
          <li className="text-muted-foreground">
            {t('radar.i.average', { score: Math.round(data.average_score) })}
          </li>
        )}
      </ol>
      {data.most_missing.length > 0 && (
        <p className="text-sm">
          <span className="font-medium">{t('radar.i.missing_title')}</span>{' '}
          {data.most_missing.map((m) => `${m.text} ×${m.count}`).join(', ')}{' '}
          <span className="text-muted-foreground">({t('radar.i.missing_hint')})</span>
        </p>
      )}
    </section>
  )
}

/** What the radar did, as sentences. */
function Timeline() {
  const { t, locale } = useI18n()
  const runs = useRuns()
  const searches = useSearches()
  if (!runs.data || runs.data.length === 0) return null
  const names = new Map((searches.data ?? []).map((s) => [s.id, s.name]))
  return (
    <section aria-labelledby="timeline-h" className="space-y-2">
      <h3 id="timeline-h" className="font-semibold">
        {t('radar.tl.title')}
      </h3>
      <ol className="text-sm">
        {runs.data.slice(0, 8).map((r) => (
          <li
            key={r.id}
            className={cn(
              'flex flex-wrap justify-between gap-2 border-b py-1.5 last:border-0',
              r.status !== 'ok' && 'text-warning',
            )}
          >
            <span>
              <span className="text-muted-foreground">{when(r.started_at, t, locale)}</span>
              {' · '}
              {names.get(r.search_id) ?? t('radar.tl.fallback_name')}
            </span>
            <span className="text-muted-foreground">
              {r.scored > 0
                ? t('radar.tl.scored', { scored: r.scored, kept: r.shortlisted })
                : r.stop_reason === 'done'
                  ? r.found === 0
                    ? t('radar.tl.no_offers')
                    : t('radar.tl.all_seen', { count: r.found })
                  : t('radar.tl.nothing')}
              {r.stop_reason && r.stop_reason !== 'done' ? ` · ${stopText(t, r.stop_reason)}` : ''}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** How the radar works, closed until asked for. */
export function HowItWorks() {
  const t = useT()
  const stops = useAiUse().data?.radar_stops_at
  return (
    <details className="group text-sm">
      <summary className={SUMMARY}>
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        {t('radar.how.title')}
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-muted-foreground">
        {([1, 2, 3, 4] as const).map((n) => (
          <li key={n}>{t(`radar.how.${n}`)}</li>
        ))}
        {stops !== undefined && <li>{t('radar.how.5', { stops })}</li>}
      </ol>
    </details>
  )
}

/** Today's AI use against the daily cap, one short line. */
function AiUse() {
  const t = useT()
  const use = useAiUse()
  if (!use.data) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t('radar.ai_use', {
        used: use.data.used,
        quota: use.data.quota,
        // rounded down: 100% only once it is really spent
        percent: Math.floor(
          Math.min(use.data.tokens_used / Math.max(use.data.tokens_quota, 1), 1) * 100,
        ),
      })}
    </p>
  )
}

/** The numbers and the history, in the side pane when the user asks for them. */
export function Activity() {
  const t = useT()
  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold tracking-tight">{t('radar.page.activity')}</h2>
      <Insights />
      <Timeline />
      <HowItWorks />
      <AiUse />
    </div>
  )
}
