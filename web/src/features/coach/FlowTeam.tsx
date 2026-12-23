import { Workflow } from 'lucide-react'
import { useId } from 'react'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { Kicker } from '@/components/type/Kicker'
import { Button } from '@/components/ui/button'
import type { components } from '@/lib/api/schema'
import { useAgents, useFlow } from '@/features/helpers/api'
import { useI18n, useT, type Key } from '@/i18n'

export type TeamCheckData = components['schemas']['TeamCheck']
type Point = components['schemas']['TeamPoint']
type StepMeta = components['schemas']['StepMeta']

const STARTERS = ['what', 'last', 'run'] as const

/** A new chat with a flow (ADR 0070): its agents, how it answers, and three things to say first. */
export function FlowHome({
  flowId,
  send,
}: {
  flowId: string
  send: (content: string) => Promise<void>
}) {
  const t = useT()
  const flow = useFlow(flowId).data
  const agents = useAgents().data ?? []
  if (!flow) return null
  const inFlow = new Set(
    flow.graph.nodes.flatMap((n) => (n.type === 'agent' ? [n.agent_id, n.reviewer_id] : [])),
  )
  const team = agents.filter((a) => inFlow.has(a.id))
  return (
    <section className="space-y-4 pt-4 sm:pt-10">
      <div className="space-y-1">
        <Kicker>{t('coach.team.kicker')}</Kicker>
        <h2 className="font-display text-3xl leading-tight">
          {t('coach.team.home', { name: flow.name })}
        </h2>
        {flow.description && <p className="t-note">{flow.description}</p>}
      </div>
      {team.length > 0 && (
        <ul aria-label={t('coach.team.members')} className="flex flex-wrap gap-x-5 gap-y-2">
          {team.map((a) => (
            <li key={a.id} className="t-ui inline-flex items-center gap-2">
              <AgentAvatar spec={a.avatar} size={24} />
              {a.name}
            </li>
          ))}
        </ul>
      )}
      <p className="t-note">{t(agents.length ? 'coach.team.how' : 'coach.team.nobody')}</p>
      <div className="divide-y divide-rule border-y border-rule">
        {STARTERS.map((key) => (
          <button
            key={key}
            type="button"
            className="flex w-full items-center gap-3 px-1 py-3 text-left text-base transition-colors hover:text-vermilion focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => void send(t(`coach.team.start.${key}` as Key))}
          >
            <Workflow className="size-4 shrink-0 text-vermilion" aria-hidden />
            {t(`coach.team.start.${key}` as Key)}
          </button>
        ))}
      </div>
    </section>
  )
}

/** Under a flow's answer: who was asked and why, then what the check found. Never a percentage: it
 *  says where each statement comes from, so the reader knows what to look at again. */
export function TeamNote({
  steps,
  check,
  onFix,
}: {
  steps: StepMeta[]
  check?: TeamCheckData | null
  onFix?: (text: string) => void
}) {
  const t = useT()
  const asked = steps.filter((s) => s.agent)
  if (asked.length === 0 && !check)
    return steps.some((s) => s.tool === 'answer_directly' && s.status === 'done') ? (
      <p className="t-ui text-soft">{t('coach.team.direct')}</p>
    ) : null
  return (
    <div className="space-y-2 border-l border-rule pl-3">
      {asked.length > 0 && (
        <ul aria-label={t('coach.team.asked_title')} className="t-ui space-y-0.5 text-soft">
          {asked.map((s, i) => (
            <li key={i}>
              <strong className="text-ink">{s.agent}</strong>
              {s.why && `: ${s.why}`}
              {s.status === 'error' && ` ${t('coach.activity.failed')}`}
            </li>
          ))}
        </ul>
      )}
      {check && <Check check={check} onFix={onFix} />}
    </div>
  )
}

const MARK = { source: '✓', agent: '~', none: '?' } as const

function Check({ check, onFix }: { check: TeamCheckData; onFix?: (text: string) => void }) {
  const { t } = useI18n()
  const id = useId()
  const points = check.points ?? []
  const backed = points.filter((p) => p.backed === 'source').length
  const doubtful = points.filter((p) => p.backed === 'none')
  if (points.length === 0 && !check.missing) return null
  const from = (p: Point) =>
    p.backed === 'source' && !p.who
      ? t('coach.team.from.yours')
      : t(`coach.team.from.${p.backed}`, { who: p.who ?? '' })
  const fix = [...doubtful.map((p) => p.text), check.missing].filter(Boolean)
  return (
    <details className="t-ui" open={fix.length > 0} aria-labelledby={id}>
      <summary id={id} className="w-fit cursor-pointer py-1 hover:text-vermilion">
        {points.length > 0
          ? t('coach.team.check', { n: backed, total: points.length })
          : t('coach.team.check_missing')}
      </summary>
      <ul className="mt-1 space-y-2">
        {points.map((p, i) => (
          <li key={i} className="flex gap-2">
            <span
              aria-hidden
              className={`w-3 shrink-0 text-center ${p.backed === 'none' ? 'text-warning' : 'text-soft'}`}
            >
              {MARK[p.backed]}
            </span>
            <div className="min-w-0 break-words">
              <p>{p.text}</p>
              <p className={p.backed === 'none' ? 'text-warning' : 'text-soft'}>{from(p)}</p>
              {p.quote && <q className="text-soft italic">{p.quote}</q>}
            </div>
          </li>
        ))}
      </ul>
      {check.missing && (
        <p className="mt-2">
          {t('coach.team.missing')} {check.missing}
        </p>
      )}
      <p className="mt-2 text-soft">{t('coach.team.check_note')}</p>
      {onFix && fix.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          className="mt-2"
          onClick={() => onFix(`${t('coach.team.fix_send')}\n- ${fix.join('\n- ')}`)}
        >
          {t('coach.team.fix')}
        </Button>
      )}
    </details>
  )
}
