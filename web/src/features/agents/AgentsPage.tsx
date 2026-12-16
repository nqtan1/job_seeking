import { Link, Navigate } from 'react-router'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LevelBadge } from '@/components/agent/LevelBadge'
import type { Level } from '@/components/agent/lib'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { buttonVariants } from '@/components/ui/button'
import { useMe } from '@/features/settings/api'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { type AgentItem, useAgents } from './api'
import { AgentPanel } from './AgentPanel'
import { useAgentsText } from './messages'
import { PauseControl } from './PauseControl'

const KEYS = ['agent', 'tab'] as const
const ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-(--control-radius) py-2 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** `/agents` (Daybook): every agent with its face and level; the chosen one opens on the right
 *  (`?agent=` and `?tab=` in the URL). */
export function AgentsPage() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.daybook_ui && me.data.helpers_enabled ? (
    <Board />
  ) : (
    <Navigate to="/helpers" replace />
  )
}

function Board() {
  const t = useAgentsText()
  const [s, set] = useSearchState(KEYS)
  const agents = useAgents()
  const list = (agents.data ?? []).filter((a) => !a.archived)
  const chosen = list.find((a) => a.id === s.agent)
  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <Kicker>{t('agents.title')}</Kicker>
          <h1 className="t-display-m">{t('agents.title')}</h1>
          <p className="t-note">{t('agents.lead')}</p>
        </div>
        <PauseControl />
      </header>
      <Rule kind="double" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label={t('agents.index')} className="min-w-0">
          {agents.error ? (
            <ErrorMessage error={agents.error} />
          ) : agents.isPending ? (
            <ListSkeleton />
          ) : list.length === 0 ? (
            <div className="space-y-3">
              <p className="t-note">
                {t('agents.empty')}. {t('agents.empty_hint')}
              </p>
              <Link to="/helpers?new=1" className={buttonVariants({ variant: 'outline' })}>
                {t('agents.new')}
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-rule border-y border-ink">
              {list.map((a) => (
                <li key={a.id}>
                  <AgentRow
                    agent={a}
                    here={a.id === s.agent}
                    onOpen={() => set({ agent: a.id, tab: '' })}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className={cn('min-w-0', chosen && 'max-lg:order-first')}>
          {chosen ? (
            <AgentPanel key={chosen.id} id={chosen.id} tab={s.tab} onTab={(tab) => set({ tab })} />
          ) : (
            <p className="t-note">{t('agents.pick')}</p>
          )}
        </div>
      </div>
    </div>
  )
}

function AgentRow({
  agent,
  here,
  onOpen,
}: {
  agent: AgentItem
  here: boolean
  onOpen: () => void
}) {
  const t = useAgentsText()
  return (
    <button
      type="button"
      aria-current={here || undefined}
      onClick={onOpen}
      className={cn(ROW, here && 'bg-sheet')}
    >
      <AgentAvatar spec={agent.avatar} size={40} />
      <span className="min-w-0 flex-1">
        <span className="t-body block font-semibold">{agent.name}</span>
        {agent.description && (
          <span className="t-ui block truncate text-soft">{agent.description}</span>
        )}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <LevelBadge level={agent.level as Level} />
        <span className="t-ui text-soft">{t('agents.version', { n: agent.current_version })}</span>
      </span>
    </button>
  )
}
