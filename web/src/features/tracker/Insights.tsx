import { ChevronRight } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router'
import { useT } from '@/i18n'
import { askCoachUrl } from '@/features/coach/link'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StatusBadge } from '@/components/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { PANEL, SUMMARY } from '@/lib/ui'
import { useChangeStatus, useFunnel, type Application } from './api'
import { needsAttention, type Attention } from './attention'
import { sourceLabel } from './constants'
import { cn } from 'cn'

/** What works: replies and interviews by source, from the user's own tracker. */
export function Funnel() {
  const t = useT()
  const rows = useFunnel().data?.rows ?? []
  if (rows.length === 0) return null
  return (
    <details className={cn(PANEL, 'group py-3')}>
      <summary className={cn(SUMMARY, 'text-sm')}>
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        {t('tracker.funnel.title')}
      </summary>
      <ul aria-label={t('tracker.funnel.aria')} className="mt-2 space-y-1 text-sm">
        {rows.map((r) => (
          <li key={r.source} className="flex flex-wrap justify-between gap-2">
            <span className="first-letter:uppercase">{sourceLabel(t, r.source)}</span>
            <span className="text-muted-foreground">
              {t('tracker.funnel.sent', { count: r.sent })} ·{' '}
              {t('tracker.funnel.replied', { count: r.replied })} ·{' '}
              {t('tracker.funnel.interviews', { count: r.interviews })}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** "Needs attention": a follow-up to send, or an interview coming up. */
export function AttentionPanel({ apps }: { apps: Application[] }) {
  const t = useT()
  const items = needsAttention(apps)
  if (items.length === 0) return null
  return (
    <section
      aria-label={t('tracker.attn.title')}
      className="min-w-0 space-y-2 rounded-2xl border border-warning/40 bg-warning/10 p-4 lg:max-h-[calc(100dvh-12rem)] lg:overflow-y-auto"
    >
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        {t('tracker.attn.title')} <StatusBadge tone="warning">{items.length}</StatusBadge>
      </h2>
      <AttentionList items={items} />
    </section>
  )
}

/** Each thing to do with its next step: prepare, draft a follow-up, close. Also on Today and in
 *  an opened Inbox reminder. */
export function AttentionList({
  items,
  compact,
  rowProps,
  extra,
}: {
  items: Attention[]
  compact?: boolean
  /** What the page adds to a row (drag), and after its buttons. */
  rowProps?: (item: Attention) => HTMLAttributes<HTMLLIElement>
  extra?: (item: Attention) => ReactNode
}) {
  const t = useT()
  const change = useChangeStatus()
  return (
    <>
      <ul className="space-y-2 text-sm lg:space-y-0 lg:divide-y lg:divide-warning/30">
        {items.map((item) => {
          const { app, kind, days } = item
          return (
            <li
              key={`${kind}-${app.id}`}
              {...rowProps?.(item)}
              className={cn(
                'flex flex-wrap items-center justify-between gap-2',
                compact ? 'lg:py-1.5' : 'lg:flex-col lg:items-start lg:py-3',
              )}
            >
              <span className="min-w-0">
                {kind === 'interview'
                  ? days === 0
                    ? t('tracker.attn.interview_today', { company: app.company_name })
                    : t('tracker.attn.interview_in', { company: app.company_name, count: days })
                  : t('tracker.attn.no_reply', { company: app.company_name, days })}
              </span>
              <span className="flex flex-wrap gap-2">
                {kind === 'interview' ? (
                  <Link to={`/tracker/${app.id}/prep`} className={buttonVariants({ size: 'sm' })}>
                    {t('tracker.attn.prepare')}
                  </Link>
                ) : (
                  <Link
                    to={askCoachUrl(
                      app.job_id,
                      app.job_title
                        ? t('tracker.attn.ask_role', {
                            company: app.company_name,
                            title: app.job_title,
                            days,
                          })
                        : t('tracker.attn.ask', { company: app.company_name, days }),
                    )}
                    className={buttonVariants({ size: 'sm', variant: 'outline' })}
                  >
                    {t('tracker.attn.draft')}
                  </Link>
                )}
                {kind === 'ghost' && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ id: app.id, status: 'ghosted' })}
                  >
                    {t('tracker.attn.ghost')}
                  </Button>
                )}
                {extra?.(item)}
              </span>
            </li>
          )
        })}
      </ul>
      <ErrorMessage error={change.error} />
    </>
  )
}
