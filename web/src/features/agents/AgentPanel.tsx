import { ReviewerPicker } from './ReviewerPicker'
import { RenameAgent } from './RenameAgent'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LevelBadge } from '@/components/agent/LevelBadge'
import type { Level } from '@/components/agent/lib'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Kicker } from '@/components/type/Kicker'
import { Rule } from '@/components/type/Rule'
import { cn } from 'cn'
import { useAgent } from './api'
import { ArchiveAgent } from './ArchiveAgent'
import { LevelPicker } from './LevelPicker'
import { LookPicker } from './LookPicker'
import { useAgentsText } from './messages'
import { Permissions } from './Permissions'
import { SetupForm } from './SetupForm'
import { SkillList } from './SkillList'

const TABS = ['setup', 'level', 'skills', 'look'] as const
const TAB =
  't-caps min-h-11 border-b-2 px-1 outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion rounded-(--control-radius)'

/** One agent: its face, level and version, then Setup, Level (with permissions), Skills or Look. */
export function AgentPanel({
  id,
  tab,
  onTab,
  onArchived,
}: {
  id: string
  tab: string
  onTab: (tab: string) => void
  onArchived: () => void
}) {
  const t = useAgentsText()
  const agent = useAgent(id)
  const here = (TABS as readonly string[]).includes(tab) ? tab : 'setup'
  if (agent.error) return <ErrorMessage error={agent.error} />
  if (!agent.data) return <ListSkeleton rows={4} />
  const a = agent.data
  return (
    <article aria-labelledby="agent-title" className="space-y-4">
      <div className="flex items-center gap-3">
        <AgentAvatar spec={a.avatar} size={56} />
        <div className="min-w-0">
          <Kicker>{t('agents.version', { n: a.current_version })}</Kicker>
          <RenameAgent id={a.id} name={a.name} />
          <LevelBadge level={a.level as Level} />
        </div>
      </div>
      <div role="group" aria-label={t('agents.tabs')} className="flex gap-5">
        {TABS.map((x) => (
          <button
            key={x}
            type="button"
            aria-pressed={x === here}
            onClick={() => onTab(x === 'setup' ? '' : x)}
            className={cn(
              TAB,
              x === here ? 'border-vermilion text-ink' : 'border-transparent text-soft',
            )}
          >
            {t(`agents.tab.${x}`)}
          </button>
        ))}
      </div>
      <Rule kind="ink" />
      {here === 'setup' && (
        <>
          <SetupForm agent={a} />
          <Rule kind="ink" />
          <ArchiveAgent id={a.id} onDone={onArchived} />
        </>
      )}
      {here === 'level' && (
        <>
          <LevelPicker key={a.level} id={a.id} level={a.level as Level} />
          <Rule kind="ink" />
          <ReviewerPicker agent={a} />
          <Rule kind="ink" />
          <Permissions agentId={a.id} />
        </>
      )}
      {here === 'skills' && <SkillList agentId={a.id} />}
      {here === 'look' && <LookPicker agent={a} />}
    </article>
  )
}
