import { Split, SCROLL, Workspace } from '@/components/Workspace'
import { Navigate } from 'react-router'
import { useContextMenu } from '@/components/contextMenu'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { Button } from '@/components/ui/button'
import { useMe } from '@/lib/me'
import { useSearchState } from '@/lib/useSearchState'
import { cn } from 'cn'
import { type AgentItem, useAgents, useCreateAgent } from './api'
import { AgentStrip } from './AgentStrip'
import { AgentMenu } from './AgentMenu'
import { AgentPanel } from './AgentPanel'
import { useAgentsText } from './messages'
import { SkillList } from './SkillList'

const KEYS = ['agent', 'tab'] as const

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
    <Workspace className="gap-6">
      <header className="flex shrink-0 flex-wrap items-end gap-4">
        <div className="min-w-0 flex-[1_1_20rem]">
          <Kicker>{t('agents.title')}</Kicker>
          <h1 className="t-display-m">{t('agents.title')}</h1>
          <p className="t-note">{t('agents.lead')}</p>
        </div>
        <NewAgent onMade={(id) => set({ agent: id, tab: '' })} />
      </header>
      <Rule kind="double" className="shrink-0" />
      <Split cols="lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section
          aria-label={t('agents.index')}
          className="flex min-h-0 min-w-0 flex-col gap-4 self-start pane:h-full"
        >
          <div className="max-h-[40%] shrink-0 overflow-y-auto">
            <SkillList agentId={null} />
          </div>
          <Rule kind="ink" className="shrink-0" />
          {agents.error ? (
            <ErrorMessage error={agents.error} />
          ) : agents.isPending ? (
            <ListSkeleton />
          ) : list.length === 0 ? (
            <p className="t-note">
              {t('agents.empty')}. {t('agents.empty_hint')}
            </p>
          ) : (
            <AgentStrip
              agents={list}
              chosen={s.agent}
              menu={menu}
              onOpen={(id, tab = '') => set({ agent: id, tab })}
            />
          )}
        </section>
        <AgentMenu
          menu={menu}
          onOpen={(id) => set({ agent: id, tab: '' })}
          onSkills={(id) => set({ agent: id, tab: 'skills' })}
          onArchived={(id) => id === s.agent && set({ agent: '', tab: '' })}
        />
        <div className={cn(SCROLL, 'lg:pr-2', chosen && 'max-lg:order-first')}>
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
      </Split>
    </Workspace>
  )
}

/** A blank agent (one free-text input) or the ready-made solver, opened at once so its Setup tab can
 *  shape it: the ready-made one is a normal agent the person owns and edits. */
function NewAgent({ onMade }: { onMade: (id: string) => void }) {
  const t = useAgentsText()
  const create = useCreateAgent()
  const make = (kind: 'new' | 'solver') =>
    create.mutate(
      {
        name: t(`agents.${kind}_name`),
        description: kind === 'solver' ? t('agents.solver_description') : '',
        note: '',
        spec: {
          role: 'custom',
          instructions: t(`agents.${kind}_instructions`),
          model_tier: kind === 'solver' ? 'smart' : 'fast',
          run_tools: false,
          ...(kind === 'solver' && { tools: [] }), // it reasons: nothing to look up
          inputs: [{ name: 'notes', label: t(`agents.${kind}_notes`), required: true }],
          context_sources: [],
          output: { kind: 'text', fields: [] },
        },
      },
      { onSuccess: (a) => onMade(a.id) },
    )
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="ghost"
          disabled={create.isPending}
          title={t('agents.solver_description')}
          onClick={() => make('solver')}
        >
          + {t('agents.solver_name')}
        </Button>
        <Button variant="outline" loading={create.isPending} onClick={() => make('new')}>
          {t('agents.new')}
        </Button>
      </div>
      <ErrorMessage error={create.error} />
    </div>
  )
}
