import { Navigate } from 'react-router'
import { MenuButton } from '@/components/ContextMenu'
import { useContextMenu } from '@/components/contextMenu'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LevelBadge } from '@/components/agent/LevelBadge'
import type { Level } from '@/components/agent/lib'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { type AgentItem, useAgents, useCreateAgent, useSkills } from './api'
import { SKILL_CAP } from './lib'
import { AgentMenu } from './AgentMenu'
import { AgentPanel } from './AgentPanel'
import { useAgentsText } from './messages'
import { SkillList } from './SkillList'

const KEYS = ['agent', 'tab'] as const
const ROW =
  'flex min-h-11 w-full items-center gap-3 rounded-(--control-radius) py-2 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion'

/** `/agents` (Daybook): every agent with its face and level; the chosen one opens on the right
 *  (`?agent=` and `?tab=` in the URL). */
export function AgentsPage() {
  const me = useMe()
  if (me.isPending) return null
  return me.data?.helpers_enabled ? <Board /> : <Navigate to="/" replace />
}

function Board() {
  const t = useAgentsText()
  const [s, set] = useSearchState(KEYS)
  const agents = useAgents()
  const menu = useContextMenu<AgentItem>()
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
        <NewAgent onMade={(id) => set({ agent: id, tab: '' })} />
      </header>
      <Rule kind="double" />
      <SkillList agentId={null} />
      <Rule kind="ink" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label={t('agents.index')} className="min-w-0">
          {agents.error ? (
            <ErrorMessage error={agents.error} />
          ) : agents.isPending ? (
            <ListSkeleton />
          ) : list.length === 0 ? (
            <p className="t-note">
              {t('agents.empty')}. {t('agents.empty_hint')}
            </p>
          ) : (
            <ul className="divide-y divide-rule border-y border-ink">
              {list.map((a) => (
                <li key={a.id} {...menu.rowProps(a)} className="group flex items-start">
                  <div className="min-w-0 flex-1">
                    <AgentRow
                      agent={a}
                      here={a.id === s.agent}
                      onOpen={() => set({ agent: a.id, tab: '' })}
                      onSkills={() => set({ agent: a.id, tab: 'skills' })}
                    />
                  </div>
                  <MenuButton menu={menu} target={a} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <AgentMenu
          menu={menu}
          onOpen={(id) => set({ agent: id, tab: '' })}
          onSkills={(id) => set({ agent: id, tab: 'skills' })}
        />
        <div className={cn('min-w-0', chosen && 'max-lg:order-first')}>
          {chosen ? (
            <AgentPanel
              key={chosen.id}
              id={chosen.id}
              tab={s.tab}
              onTab={(tab) => set({ tab })}
              onArchived={() => set({ agent: '', tab: '' })}
            />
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
  onSkills,
}: {
  agent: AgentItem
  here: boolean
  onOpen: () => void
  onSkills: () => void
}) {
  const t = useAgentsText()
  const all = useSkills().data ?? []
  const mine = all.filter((s) => s.agent_id === agent.id)
  const on = mine.filter((s) => s.enabled).length
  const shared = all.filter((s) => s.agent_id === null && s.enabled).length
  return (
    <>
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
          <span className="t-ui text-soft">
            {t('agents.version', { n: agent.current_version })}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={onSkills}
        className="t-ui mb-2 ml-13 min-h-11 rounded-(--control-radius) text-soft underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion sm:min-h-0"
      >
        {mine.length === 0
          ? shared === 0
            ? t('agents.skills_row_none')
            : t('agents.skills_row_shared', { shared })
          : t(shared === 0 ? 'agents.skills_row' : 'agents.skills_row_both', {
              n: on,
              max: SKILL_CAP.agent,
              shared,
            })}
      </button>
    </>
  )
}

/** A blank agent (one free-text input), opened at once so its Setup tab can shape it. */
function NewAgent({ onMade }: { onMade: (id: string) => void }) {
  const t = useAgentsText()
  const create = useCreateAgent()
  const spec = {
    role: 'custom' as const,
    instructions: t('agents.new_instructions'),
    model_tier: 'fast' as const,
    run_tools: false,
    inputs: [{ name: 'notes', label: t('agents.new_notes'), required: true }],
    context_sources: [],
    output: { kind: 'text' as const, fields: [] },
  }
  return (
    <div className="space-y-1">
      <Button
        variant="outline"
        loading={create.isPending}
        onClick={() =>
          create.mutate(
            { name: t('agents.new_name'), description: '', spec, note: '' },
            { onSuccess: (a) => onMade(a.id) },
          )
        }
      >
        {t('agents.new')}
      </Button>
      <ErrorMessage error={create.error} />
    </div>
  )
}
