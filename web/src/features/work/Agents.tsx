import type { StepAgent } from '@/lib/useRunEvents'
import { cn } from 'cn'
import { useStepName, useWorkText } from './messages'

const TONE = {
  running: 'text-vermilion motion-safe:animate-pulse',
  waiting: 'text-group-personal',
  done: 'text-group-job',
  failed: 'text-vermilion',
} as const

/** The agents that share a step, each with its part and what it is doing now. */
export function Agents({ agents }: { agents: StepAgent[] }) {
  const t = useWorkText()
  const name = useStepName()
  if (!agents.length) return null
  return (
    <ul aria-label={t('work.agents')} className="t-ui space-y-2 border-l border-rule pl-3">
      {agents.map((a) => (
        <li key={a.id} className="break-words">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <span className="min-w-0 flex-1 text-ink">{a.title}</span>
            <span className={cn(TONE[a.state])}>
              {t(`work.st.${a.state === 'done' ? 'ok' : a.state}`)}
            </span>
          </div>
          {a.state === 'running' && (
            <p className="text-soft">{name(a.tool_id ?? 'plan', a.tool_id)}</p>
          )}
        </li>
      ))}
    </ul>
  )
}
