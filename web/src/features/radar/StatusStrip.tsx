import { ErrorMessage } from '@/components/ErrorMessage'
import { Button } from '@/components/ui/button'
import { useI18n } from '@/i18n'
import { useConsent, useRadarStatus, useRunSearch } from './api'
import { stopText, when } from './format'

/** The radar in one line: what it did last (or is doing), when it runs next. */
export function StatusStrip() {
  const { t, locale } = useI18n()
  const status = useRadarStatus(true)
  const retry = useRunSearch()
  const consent = useConsent().data?.state
  if (!status.data?.searches) return null // no radar yet: the page shows its first-run card
  const { running, last_run: last, next_run_at: next } = status.data
  const interrupted = status.data.interrupted && !running && last
  return (
    <div className="space-y-2">
      <section
        aria-label={t('radar.s.aria')}
        className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground"
      >
        {running && (
          <p className="flex items-center gap-2 font-medium text-foreground">
            <span
              className="size-2.5 animate-pulse rounded-full bg-success motion-reduce:animate-none"
              aria-hidden
            />
            {t('radar.s.working', { found: last?.found ?? 0, scored: last?.scored ?? 0 })}
          </p>
        )}
        {last && !running && (
          <p>
            {t('radar.s.last_run', {
              when: when(last.started_at, t, locale),
              count: last.scored,
              kept: last.shortlisted,
              stop:
                last.stop_reason && last.stop_reason !== 'done'
                  ? ` (${stopText(t, last.stop_reason)})`
                  : '',
            })}
          </p>
        )}
        {/* without consent nothing runs by itself: the banner says so, no next run is promised */}
        {(!consent || consent === 'granted') && (
          <p>
            {next ? t('radar.s.next', { when: when(next, t, locale) }) : t('radar.s.daily_off')}
          </p>
        )}
      </section>
      {interrupted && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <p>
            <strong>{t('radar.s.interrupted')}</strong>
            {t('radar.s.interrupted_body', {
              reason: stopText(t, status.data.interrupted_reason ?? ''),
              count: last.found,
              scored: last.scored,
            })}
          </p>
          <Button size="sm" disabled={retry.isPending} onClick={() => retry.mutate(last.search_id)}>
            {t('radar.s.retry')}
          </Button>
          {retry.isError && <ErrorMessage error={retry.error} />}
        </div>
      )}
    </div>
  )
}
