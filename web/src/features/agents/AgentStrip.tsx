import { useEffect, useRef } from 'react'
import { MenuButton } from '@/components/ContextMenu'
import type { useContextMenu } from '@/components/contextMenu'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { LevelBadge } from '@/components/agent/LevelBadge'
import type { Level } from '@/components/agent/lib'
import { cn } from 'cn'
import { type AgentItem, useSkills } from './api'
import { SKILL_CAP } from './lib'
import { useAgentsText } from './messages'

/** Turn the mouse wheel into sideways scrolling while the strip can still move that way: a
 *  slider under the cards needs no shift key. A listener of its own: React's is passive. */
function useWheelSideways(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const room = e.deltaY > 0 ? el.scrollWidth - el.clientWidth - el.scrollLeft : el.scrollLeft
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || room < 1) return
      e.preventDefault()
      el.scrollLeft += e.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [ref])
}

/** The agents as cards, two across and two high, in a strip that slides sideways (wheel, bar or
 *  swipe): the same on a laptop and a phone, and the block is as tall as the agent's setup beside it. */
export function AgentStrip({
  agents,
  chosen,
  menu,
  onOpen,
}: {
  agents: AgentItem[]
  chosen: string
  menu: ReturnType<typeof useContextMenu<AgentItem>>
  onOpen: (id: string, tab?: string) => void
}) {
  const t = useAgentsText()
  const ref = useRef<HTMLDivElement>(null)
  useWheelSideways(ref)
  return (
    <div
      ref={ref}
      role="list"
      aria-label={t('agents.index')}
      className="grid min-h-0 flex-1 snap-x snap-mandatory auto-cols-[calc(50%-0.375rem)] grid-flow-col grid-rows-2 gap-3 overflow-x-auto overflow-y-hidden pb-3 max-lg:min-h-80"
    >
      {agents.map((a) => (
        <div
          key={a.id}
          role="listitem"
          {...menu.rowProps(a)}
          className="group relative min-h-0 min-w-0 snap-start"
        >
          <AgentCard agent={a} here={a.id === chosen} onOpen={onOpen} />
          <span className="absolute top-1 right-1">
            <MenuButton menu={menu} target={a} />
          </span>
        </div>
      ))}
    </div>
  )
}

function AgentCard({
  agent,
  here,
  onOpen,
}: {
  agent: AgentItem
  here: boolean
  onOpen: (id: string, tab?: string) => void
}) {
  const t = useAgentsText()
  const all = useSkills().data ?? []
  const mine = all.filter((s) => s.agent_id === agent.id)
  const on = mine.filter((s) => s.enabled).length
  const shared = all.filter((s) => s.agent_id === null && s.enabled).length
  return (
    <div
      className={cn(
        'flex h-full flex-col gap-2 rounded-(--control-radius) border border-rule p-3',
        here && 'border-ink bg-sheet',
      )}
    >
      <button
        type="button"
        aria-current={here || undefined}
        onClick={() => onOpen(agent.id)}
        className="flex min-h-0 flex-1 flex-col items-start gap-2 text-left outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        <AgentAvatar spec={agent.avatar} size={44} />
        <span className="t-body block w-full font-semibold break-words">{agent.name}</span>
        {agent.description && (
          <span className="t-ui line-clamp-2 text-soft">{agent.description}</span>
        )}
        <span className="mt-auto flex w-full flex-wrap items-center gap-x-2 gap-y-1">
          <LevelBadge level={agent.level as Level} />
          <span className="t-ui text-soft">
            {t('agents.version', { n: agent.current_version })}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={() => onOpen(agent.id, 'skills')}
        className="t-ui min-h-9 rounded-(--control-radius) text-left text-soft underline outline-offset-2 focus-visible:outline-2 focus-visible:outline-vermilion"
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
    </div>
  )
}
