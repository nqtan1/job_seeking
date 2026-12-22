import { PanelLeft, PanelRight, Plus } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useAgent, useAgents, useFlow, useFlows } from '@/features/helpers/api'
import { useT } from '@/i18n'
import { DeleteChatButton } from './ChatParts'

/** The chat's top bar: chats toggle, who you talk to (a new chat can pick any agent), new chat,
 *  delete. The attached job lives in the message box. */
export function ChatBar({
  agentId,
  flowId,
  conversationId,
  listOpen,
  onToggleList,
  paneOpen,
  onTogglePane,
}: {
  agentId: string | null
  flowId: string | null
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
  const flow = useFlow(flowId ?? undefined)
  const flows = (useFlows().data ?? []).filter((f) => !f.archived)
  return (
    <header className="shrink-0 space-y-2 pb-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button variant="ghost" size="sm" aria-expanded={listOpen} onClick={onToggleList}>
          <PanelLeft /> {t('coach.chats')}
        </Button>
        <h1 className="flex min-w-0 items-center gap-2 font-display text-2xl">
          {agent.data && <AgentAvatar spec={agent.data.avatar} size={26} />}
          <span className="truncate">
            {flowId ? (
              <Link
                to={`/automate?flow=${flowId}`}
                title={t('coach.team.open')}
                className="underline-offset-4 hover:underline"
              >
                {flow.data?.name ?? t('coach.team.open')}
              </Link>
            ) : agentId ? (
              (agent.data?.name ?? t('coach.agent'))
            ) : (
              t('coach.title')
            )}
          </span>
        </h1>
        {!conversationId && agents.length + flows.length > 0 && (
          <NativeSelect
            size="sm"
            aria-label={t('coach.agent')}
            value={flowId ? `flow=${flowId}` : (agentId ?? '')}
            onChange={(e) => {
              const v = e.target.value
              navigate(!v ? '/chat' : v.startsWith('flow=') ? `/chat?${v}` : `/chat?agent=${v}`)
            }}
            className="max-w-48 min-w-0"
          >
            <NativeSelectOption value="">{t('coach.title')}</NativeSelectOption>
            {agents.length > 0 && (
              <optgroup label={t('coach.team.agents')}>
                {agents.map((a) => (
                  <NativeSelectOption key={a.id} value={a.id}>
                    {a.name}
                  </NativeSelectOption>
                ))}
              </optgroup>
            )}
            {flows.length > 0 && (
              <optgroup label={t('coach.team.flows')}>
                {flows.map((f) => (
                  <NativeSelectOption key={f.id} value={`flow=${f.id}`}>
                    {f.name}
                  </NativeSelectOption>
                ))}
              </optgroup>
            )}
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
