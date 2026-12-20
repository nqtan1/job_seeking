import { PanelLeft, PanelRight, Plus } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useAgent, useAgents } from '@/features/helpers/api'
import { useT } from '@/i18n'
import { DeleteChatButton } from './ChatParts'

/** The chat's top bar: chats toggle, who you talk to (a new chat can pick any agent), new chat,
 *  delete. The attached job lives in the message box. */
export function ChatBar({
  agentId,
  conversationId,
  listOpen,
  onToggleList,
  paneOpen,
  onTogglePane,
}: {
  agentId: string | null
  conversationId: string | undefined
  listOpen: boolean
  onToggleList: () => void
  paneOpen: boolean
  onTogglePane: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const agent = useAgent(agentId ?? undefined)
  const agents = useAgents().data ?? []
  return (
    <header className="shrink-0 space-y-2 pb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="ghost" size="sm" aria-expanded={listOpen} onClick={onToggleList}>
          <PanelLeft /> {t('coach.chats')}
        </Button>
        <h1 className="flex min-w-0 items-center gap-2 font-display text-2xl">
          {agent.data && <AgentAvatar spec={agent.data.avatar} size={26} />}
          <span className="truncate">
            {agentId ? (agent.data?.name ?? t('coach.agent')) : t('coach.title')}
          </span>
        </h1>
        {!conversationId && agents.length > 0 && (
          <NativeSelect
            size="sm"
            aria-label={t('coach.agent')}
            value={agentId ?? ''}
            onChange={(e) => navigate(e.target.value ? `/chat?agent=${e.target.value}` : '/chat')}
            className="max-w-48 min-w-0"
          >
            <NativeSelectOption value="">{t('coach.title')}</NativeSelectOption>
            {agents.map((a) => (
              <NativeSelectOption key={a.id} value={a.id}>
                {a.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button variant="ghost" size="sm" aria-expanded={paneOpen} onClick={onTogglePane}>
            <PanelRight /> {t('coach.pane.toggle')}
          </Button>
          <Link to="/chat" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
            <Plus /> {t('nav.new_chat')}
          </Link>
          {conversationId && (
            <DeleteChatButton
              id={conversationId}
              onDeleted={() => navigate('/chat', { replace: true })}
            />
          )}
        </div>
      </div>
      <Rule kind="ink" />
    </header>
  )
}
