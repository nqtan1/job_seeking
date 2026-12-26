import { useFlow } from '@/features/helpers/api'
import { useI18n, useT } from '@/i18n'
import { toolText } from '@/lib/tools'
import { useChiefText } from './chiefText'
import type { Plan } from './plan'

/** "Every Monday at 07:00 (Europe/Paris)", in the interface language. */
function useSchedule(args: Record<string, string>) {
  const { locale } = useI18n()
  const text = useChiefText()
  const cadence = args.cadence
  if (cadence === 'keep') return text('plan.keep')
  if (cadence === 'hourly') return text('plan.hourly')
  if (cadence !== 'daily' && cadence !== 'weekly') return text('plan.none')
  const [h, m] = (args.at_time ?? '').split(':').map(Number)
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    new Date(2024, 0, 1, h || 0, m || 0),
  )
  // 2024-01-01 is a Monday, the server's weekday 0
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(
    new Date(2024, 0, 1 + (Number(args.weekday) || 0)),
  )
  return text(`plan.${cadence}`, { time, day, zone: args.timezone ?? '' })
}

/** What the Assistant will set up: its goal, who does each step, when, and what it costs. */
export function PlanBody({
  args,
  plan,
  summary,
}: {
  args: Record<string, string>
  plan: Plan
  summary: string
}) {
  const t = useT()
  const text = useChiefText()
  const changed = useFlow(args.flow_id || undefined).data?.name ?? args.name
  const when = useSchedule(args)
  return (
    <div className="space-y-2 break-words">
      {args.flow_id && <p className="font-medium">{text('plan.changes', { name: changed })}</p>}
      {!summary.includes(args.goal ?? '') && <p>{args.goal}</p>}
      <ol aria-label={text('plan.steps')} className="list-decimal space-y-1 pl-5">
        {args.kind === 'job_search' &&
          (['find', 'check', 'prepare'] as const).map((k) => (
            <li key={k}>{text(`plan.job.${k}`, { fit: args.min_fit ?? '60' })}</li>
          ))}
        {plan.steps.map((s, i) => (
          <li key={i}>
            {s.title}
            <span className="text-muted-foreground"> · {toolText(t, s.who, 'name')}</span>
            {s.with && <span className="block text-muted-foreground">{s.with}</span>}
          </li>
        ))}
      </ol>
      <div className="text-muted-foreground">
        {args.query && <p>{text('plan.search', { query: args.query })}</p>}
        {(args.query ? [] : plan.inputs).map(([k, v]) => (
          <p key={k}>
            {k.replace(/_/g, ' ')}: {v}
          </p>
        ))}
        <p>{when}</p>
        <p>{text('plan.ai', { run: args.ai_per_run ?? '?', day: args.ai_per_day ?? '?' })}</p>
      </div>
    </div>
  )
}
