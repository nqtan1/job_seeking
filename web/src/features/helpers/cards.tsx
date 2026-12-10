import { Clock, Play, Search } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { cn } from 'cn'
import { useI18n, useT } from '@/i18n'
import { type ChainStep, FlowChain } from '@/components/FlowChain'
import { Skeleton } from '@/components/Skeleton'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toolText } from '@/features/tools/api'
import { relTime } from '@/lib/time'
import {
  type Agent,
  type Flow,
  type RunListItem,
  useFlow,
  useSchedules,
  useSpecs,
  useToolTable,
  useToolsStatus,
} from './api'
import { Avatar } from './Avatar'
import type { AvatarSpec } from './avatar'
import { type Graph, isBlank, orderOf } from './graph'
import { LIFT } from './lib'
import { RunDialog } from './RunDialog'
import { RunStatusBadge } from './ui'

/** The shared cards of Studio (ADR 0048): Overview, Agents and Flows show the same ones. */

export function SectionHead({
  id,
  title,
  children,
}: {
  id: string
  title: string
  children?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id={id} className="text-lg font-semibold tracking-tight">
        {title}
      </h2>
      {children}
    </div>
  )
}

/** A filter box for a list that can grow long; filtering is on the page (lists are small). */
export function SearchBox({
  id,
  label,
  value,
  onChange,
}: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div className="relative w-full sm:max-w-xs">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id={id}
        type="search"
        value={value}
        placeholder={label}
        onChange={(e) => onChange(e.target.value)}
        className="pl-9"
      />
    </div>
  )
}

type Tone = ChainStep['tone']
const HEALTH_TONE = { working: 'success', unavailable: 'danger', untried: 'neutral' } as const

/** The working steps of a flow in run order (Start and Result left out), named as people know them. */
function useChain(graph: Graph | undefined, agents: Agent[] | undefined): ChainStep[] {
  const t = useT()
  const health = useToolsStatus().data?.tools
  if (!graph) return []
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  return orderOf(graph).flatMap((id) => {
    const n = byId.get(id)!
    if (n.type === 'input' || n.type === 'output') return []
    if (n.type === 'tool') {
      const h = health?.[n.tool]?.state
      return [
        { label: toolText(t, n.tool, 'name'), tone: (h ? HEALTH_TONE[h] : 'neutral') as Tone },
      ]
    }
    if (n.type === 'agent')
      return [
        {
          label: agents?.find((a) => a.id === n.agent_id)?.name ?? t('helpers.unavailable'),
          tone: 'info' as Tone,
        },
      ]
    return [{ label: t(`helpers.node.${n.type}`) }]
  })
}

/** "next run in 3 h" from the soonest active schedule, else "Not scheduled". */
function ScheduleLine({ flowId }: { flowId: string }) {
  const { t, locale } = useI18n()
  const next = (useSchedules(flowId).data ?? [])
    .filter((s) => s.enabled)
    .map((s) => s.next_run_at)
    .sort()[0]
  return (
    <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <Clock aria-hidden className="size-3.5" />
      {next
        ? t('helpers.pages.sched.next', { when: relTime(next, locale) })
        : t('helpers.pages.sched.none')}
    </span>
  )
}

// ponytail: one flow + one schedules request per card; an overview endpoint if lists grow long
/** A flow: schedule, last run, its steps as a chain, Open and Run now; `menu` adds more actions. */
export function FlowCard({
  flow,
  run,
  agents,
  menu,
}: {
  flow: Flow
  run: RunListItem | undefined
  agents: Agent[] | undefined
  menu?: ReactNode
}) {
  const { t, locale } = useI18n()
  const detail = useFlow(flow.id)
  const steps = useChain(detail.data?.graph, agents)
  const [running, setRunning] = useState(0) // a fresh dialog (and idempotency key) per opening
  return (
    <li className={cn('flex flex-col gap-3.5 rounded-2xl border bg-card p-4 shadow-xs', LIFT)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="truncate font-semibold">{flow.name}</h3>
          <ScheduleLine flowId={flow.id} />
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {run && <RunStatusBadge status={run.status} />}
          {menu}
        </div>
      </div>
      {detail.isPending ? <Skeleton className="h-7 w-2/3" /> : <FlowChain steps={steps} />}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <span className="text-sm text-muted-foreground">
          {run
            ? t('helpers.studio.last_run', { when: relTime(run.created_at, locale) })
            : t('helpers.studio.never_run')}
        </span>
        <div className="flex gap-2">
          <Link
            to={`/automations/${flow.id}`}
            aria-label={t('helpers.studio.open_label', { name: flow.name })}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            {t('helpers.studio.open')}
          </Link>
          <Button
            size="sm"
            aria-label={t('helpers.studio.run_label', { name: flow.name })}
            disabled={!detail.data || isBlank(detail.data.graph)}
            onClick={() => setRunning((k) => k + 1)}
          >
            <Play data-icon="inline-start" />
            {t('helpers.studio.run_now')}
          </Button>
        </div>
      </div>
      {running > 0 && detail.data && (
        <RunNow key={running} flow={detail.data} onClose={() => setRunning(0)} />
      )}
    </li>
  )
}

/** The flow's own run dialog (inputs, job, price); a started run opens its Live view. */
function RunNow({
  flow,
  onClose,
}: {
  flow: NonNullable<ReturnType<typeof useFlow>['data']>
  onClose: () => void
}) {
  const navigate = useNavigate()
  useToolTable() // the graph rules (needs a job? AI calls) read the tool table
  const { specs } = useSpecs(flow.graph)
  return (
    <RunDialog
      open
      flow={flow}
      graph={flow.graph}
      specs={specs}
      onClose={onClose}
      onStarted={(id) => navigate(`/automations/runs/${id}`)}
    />
  )
}

/** An agent: who it is, what it does, the tools it may use. With `to` the whole card opens it;
 *  `footer` holds its actions instead. */
export function AgentCard({
  name,
  avatar,
  description,
  tools,
  to,
  footer,
}: {
  name: string
  avatar: AvatarSpec
  description?: string | null
  tools: string[]
  to?: string
  footer?: ReactNode
}) {
  const t = useT()
  return (
    <li
      className={cn(
        'relative flex flex-col gap-3 rounded-2xl border bg-card p-4 shadow-xs',
        to && LIFT,
      )}
    >
      <div className="flex items-start gap-3">
        <Avatar spec={avatar} size={40} />
        <div className="min-w-0 space-y-1">
          <h3 className="truncate font-semibold">
            {to ? (
              <Link
                to={to}
                className="outline-none after:absolute after:inset-0 after:rounded-2xl hover:underline focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
              >
                {name}
              </Link>
            ) : (
              name
            )}
          </h3>
          {description && (
            <p className="line-clamp-2 text-sm text-muted-foreground">{description}</p>
          )}
          {tools.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {t('helpers.studio.uses', {
                tools: tools.map((id) => toolText(t, id, 'name')).join(', '),
              })}
            </p>
          )}
        </div>
      </div>
      {footer && (
        <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
          {footer}
        </div>
      )}
    </li>
  )
}
