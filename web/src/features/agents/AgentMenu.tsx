import { useNavigate } from 'react-router'
import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, only } from '@/components/contextMenu'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { type AgentItem, usePause, useTogglePause } from './api'
import { useAgentsText } from './messages'

/** Right-click on an agent: open it, its skills, chat with it, and the pause switch of the masthead. */
export function AgentMenu({
  menu,
  onOpen,
  onSkills,
}: {
  menu: ContextMenuApi<AgentItem>
  onOpen: (id: string) => void
  onSkills: (id: string) => void
}) {
  const t = useT()
  const a = useAgentsText()
  const navigate = useNavigate()
  const paused = !!usePause().data?.paused_at
  const toggle = useTogglePause()
  const agent = menu.state?.target
  return (
    <ContextMenu
      menu={menu}
      items={only([
        agent && { id: 'open', label: t('menu.open'), onSelect: () => onOpen(agent.id) },
        agent && { id: 'skills', label: t('menu.skills'), onSelect: () => onSkills(agent.id) },
        agent && {
          id: 'chat',
          label: t('menu.chat_agent'),
          onSelect: () => navigate(`/chat?agent=${agent.id}`),
        },
        agent && {
          id: 'pause',
          label: a(paused ? 'agents.resume' : 'agents.pause'),
          separator: true,
          onSelect: () =>
            toggle.mutate(!paused, {
              onSuccess: () => toast(a(paused ? 'agents.resumed' : 'agents.paused_done')),
            }),
        },
      ])}
    />
  )
}
