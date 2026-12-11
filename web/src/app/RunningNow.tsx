import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { ProgressBar } from '@/components/ProgressBar'
import { useMe } from '@/features/settings/api'
import { useT } from '@/i18n'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'
import { cn } from 'cn'

const Dot = () => (
  <span aria-hidden className="relative flex size-2 shrink-0">
    <span className="absolute inset-0 rounded-full bg-primary opacity-60 motion-safe:animate-ping" />
    <span className="relative size-2 rounded-full bg-primary" />
  </span>
)

/** Live runs from anywhere in the app, each a link to its Live view. Polled every 10 s, and only
 *  while the tab is visible (TanStack pauses interval refetches in the background). Hidden when none. */
export function RunningNow({ collapsed }: { collapsed: boolean }) {
  const t = useT()
  const on = !!useMe().data?.helpers_enabled
  // Under 'helper-runs' so starting or stopping a run (which invalidates that key) refreshes it too.
  const runs = useQuery({
    queryKey: ['helper-runs', 'running-now'],
    enabled: on,
    refetchInterval: 10_000,
    queryFn: async () =>
      unwrap(
        await api.GET('/api/v1/flow-runs', { params: { query: { status: 'running', limit: 3 } } }),
      ),
  }).data
  if (!on || !runs?.length) return null
  return (
    <section
      aria-label={t('nav.running_now')}
      className={cn(
        'mt-3 flex flex-col gap-2.5 rounded-xl border bg-background',
        collapsed ? 'items-center p-2' : 'p-3.5',
      )}
    >
      {!collapsed && (
        <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {t('nav.running_now')}
        </h2>
      )}
      {runs.map((r) => (
        <Link
          key={r.id}
          to={`/automations/runs/${r.id}`}
          title={r.flow_name}
          className="flex min-w-0 flex-col gap-1.5 rounded-md text-foreground hover:text-primary"
        >
          <span className="flex items-center gap-2 text-[13px] font-semibold">
            <Dot />
            <span className={cn('truncate', collapsed && 'sr-only')}>{r.flow_name}</span>
          </span>
          {!collapsed && (
            <>
              <ProgressBar
                label={t('nav.run_progress', { name: r.flow_name })}
                value={r.total_steps ? Math.round((100 * r.done_steps) / r.total_steps) : undefined}
              />
              {r.current_step && (
                <span className="truncate text-xs text-muted-foreground">{r.current_step}</span>
              )}
            </>
          )}
        </Link>
      ))}
    </section>
  )
}
